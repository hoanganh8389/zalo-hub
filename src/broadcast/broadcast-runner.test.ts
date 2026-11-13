import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { DeliverBlock, DeliverResult } from "../outreach/deliver-to-thread.js";

/**
 * PHASE-0.146 T146-runner — "Gửi ngay": orchestrator thuần mã, đếm khớp, ngắt mạch, không gửi trùng khi gọi lại.
 * Zalo thật KHÔNG được gọi: `deliver` bị tiêm thẳng (test một tầng TRÊN `deliverToThread`, giống cách
 * `deliverToThread` tự test tiêm `DeliverDeps` một tầng dưới nó - hai lớp DI độc lập, không chồng chéo).
 */
// [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4

let dataDir: string;
let runner: typeof import("./broadcast-runner.js");
let jobStore: typeof import("../jobs/job-store.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ GROUP_BROADCAST: "true" });
  runner = await import("./broadcast-runner.js");
  jobStore = await import("../jobs/job-store.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const FAKE_API = {} as unknown as API;
const OWNER = "a".repeat(64);

function pack(n: number, over: Record<string, unknown> = {}) {
  return {
    contract: "group-broadcast@1" as const,
    broadcastRef: `BC-${Math.random().toString(16).slice(2, 10)}`,
    rev: 1,
    accountId: "100001",
    variants: ["Chào {ten_nhom}"],
    attachments: [] as never[],
    recipients: Array.from({ length: n }, (_, i) => ({ threadId: `9${i}`.padStart(18, "0"), kind: "group" as const, display: `Nhóm ${i}` })),
    ...over,
  };
}

/** "ok" hoặc tên một `DeliverBlock` theo vị trí - chỉ đếm số lần GỌI THẬT (không tính bước đã quyết từ trước) */
function sequencedDeliver(blocks: ("ok" | DeliverBlock)[]) {
  const calls: string[] = [];
  let i = 0;
  const deliver = async (p: { threadId: string }): Promise<DeliverResult> => {
    calls.push(p.threadId);
    const b = blocks[i++];
    if (b === "ok" || b === undefined) return { ok: true, deliveredText: "đã gửi", sentParts: 1 };
    return { ok: false, block: b, reason: "" };
  };
  return { deliver, calls };
}

describe("PHASE-0.146 runBroadcastNow", () => {
  it("tắt GROUP_BROADCAST ⇒ không tạo job, không gọi deliver nào", async () => {
    const { deliver, calls } = sequencedDeliver(["ok", "ok"]);
    const r = await runner.runBroadcastNow({ tenantId: 1, ownerUserRef: OWNER, pack: pack(2) }, { deliver, isEnabled: () => false });
    assert.equal(r.jobId, "");
    assert.equal(r.stoppedEarly, "disabled");
    assert.deepEqual(r.counts, { total: 2, ok: 0, failed: 0, skipped: 0, pending: 0 });
    assert.equal(calls.length, 0);
  });

  it("số không chạy (getApi rỗng) ⇒ không tạo job", async () => {
    const r = await runner.runBroadcastNow({ tenantId: 1, ownerUserRef: OWNER, pack: pack(1) }, { getApi: () => undefined });
    assert.equal(r.jobId, "");
    assert.equal(r.stoppedEarly, "account_not_running");
  });

  it("3 người nhận, gửi trọn OK ⇒ 1 job completed_verified, đếm khớp, đúng thứ tự người nhận", async () => {
    const { deliver, calls } = sequencedDeliver(["ok", "ok", "ok"]);
    const p = pack(3);
    const r = await runner.runBroadcastNow({ tenantId: 2, ownerUserRef: OWNER, pack: p }, { deliver, getApi: () => FAKE_API, delay: async () => undefined });
    assert.ok(r.jobId.startsWith("job_"));
    assert.deepEqual(r.counts, { total: 3, ok: 3, failed: 0, skipped: 0, pending: 0 });
    assert.equal(r.stoppedEarly, "");
    assert.deepEqual(calls, p.recipients.map((x) => x.threadId), "gửi đúng thứ tự, đúng người");
    const job = await jobStore.getJob(2, r.jobId);
    assert.equal(job?.status, "completed_verified");
    const steps = await jobStore.getSteps(r.jobId);
    assert.equal(steps.length, 3);
    assert.ok(steps.every((s) => s.status === "completed_verified"));
  });

  it("ngắt mạch: 3 lỗi 'send_failed' LIÊN TIẾP (trong 5) ⇒ dừng sớm, phần còn lại bị bỏ qua có lý do, job failed (0 người nhận thật)", async () => {
    const { deliver, calls } = sequencedDeliver(["send_failed", "send_failed", "send_failed", "ok", "ok"]);
    const r = await runner.runBroadcastNow({ tenantId: 3, ownerUserRef: OWNER, pack: pack(5) }, { deliver, getApi: () => FAKE_API, delay: async () => undefined });
    assert.equal(r.stoppedEarly, "circuit_open");
    assert.deepEqual(r.counts, { total: 5, ok: 0, failed: 3, skipped: 2, pending: 0 });
    assert.equal(calls.length, 3, "2 người cuối KHÔNG được gọi deliver - bị bỏ qua thẳng, không thử");
    const job = await jobStore.getJob(3, r.jobId);
    assert.equal(job?.status, "failed");
    assert.equal(job?.failure_code, "broadcast_rate_limited");
    const steps = await jobStore.getSteps(r.jobId);
    assert.deepEqual(steps.slice(3).map((s) => s.status), ["skipped", "skipped"]);
  });

  it("chạm mức mặc định/ngày giữa chừng ⇒ dừng NGAY, không tính vào ngắt mạch, vẫn completed_partial vì có người đã nhận", async () => {
    const { deliver, calls } = sequencedDeliver(["ok", "account_cap", "ok", "ok"]);
    const r = await runner.runBroadcastNow({ tenantId: 4, ownerUserRef: OWNER, pack: pack(4) }, { deliver, getApi: () => FAKE_API, delay: async () => undefined });
    assert.equal(r.stoppedEarly, "daily_cap");
    assert.deepEqual(r.counts, { total: 4, ok: 1, failed: 0, skipped: 3, pending: 0 });
    assert.equal(calls.length, 2, "dừng ngay sau khi chạm mức, không thử tiếp dù còn người nhận");
    const job = await jobStore.getJob(4, r.jobId);
    assert.equal(job?.status, "completed_partial");
    const steps = await jobStore.getSteps(r.jobId);
    assert.deepEqual(steps.map((s) => s.error_code), ["", "broadcast_daily_cap", "broadcast_daily_cap", "broadcast_daily_cap"]);
  });

  it("nhóm không còn là thành viên (unknown_thread) ⇒ bỏ qua, chạy tiếp, KHÔNG tính vào ngắt mạch", async () => {
    const { deliver, calls } = sequencedDeliver(["ok", "unknown_thread", "ok"]);
    const r = await runner.runBroadcastNow({ tenantId: 5, ownerUserRef: OWNER, pack: pack(3) }, { deliver, getApi: () => FAKE_API, delay: async () => undefined });
    assert.equal(r.stoppedEarly, "");
    assert.deepEqual(r.counts, { total: 3, ok: 2, failed: 0, skipped: 1, pending: 0 });
    assert.equal(calls.length, 3, "cả 3 đều được thử, không dừng vì một nhóm đã rời");
  });

  it("tải tệp đính kèm lỗi ⇒ dừng TRƯỚC khi gửi ai, không gửi chữ thiếu tệp (R-FAIL-FRIENDLY)", async () => {
    const { deliver, calls } = sequencedDeliver(["ok", "ok"]);
    const p = pack(2, { attachments: [{ url: "https://site.example/x.jpg", mime: "image/jpeg", size: 100, name: "x.jpg" }] });
    const r = await runner.runBroadcastNow(
      { tenantId: 6, ownerUserRef: OWNER, pack: p },
      { deliver, getApi: () => FAKE_API, downloadAttachment: async () => { throw new Error("mạng lỗi"); } },
    );
    assert.equal(r.stoppedEarly, "attachment_failed");
    assert.deepEqual(r.counts, { total: 2, ok: 0, failed: 2, skipped: 0, pending: 0 });
    assert.equal(calls.length, 0, "chưa gửi ai");
    const job = await jobStore.getJob(6, r.jobId);
    assert.equal(job?.status, "failed");
  });

  it("gọi LẠI cùng gói (rev không đổi) ⇒ CÙNG một job, KHÔNG gửi lại người đã nhận (idempotent qua restart)", async () => {
    const { deliver, calls } = sequencedDeliver(["ok", "ok"]);
    const p = pack(2);
    const input = { tenantId: 7, ownerUserRef: OWNER, pack: p };
    const r1 = await runner.runBroadcastNow(input, { deliver, getApi: () => FAKE_API, delay: async () => undefined });
    assert.equal(calls.length, 2);
    const r2 = await runner.runBroadcastNow(input, { deliver, getApi: () => FAKE_API, delay: async () => undefined });
    assert.equal(r2.jobId, r1.jobId, "cùng idempotency_key ⇒ cùng job");
    assert.equal(calls.length, 2, "lần gọi lại KHÔNG gửi thêm lần nào - 2 bước đã completed_verified từ lần trước");
    assert.deepEqual(r2.counts, { total: 2, ok: 2, failed: 0, skipped: 0, pending: 0 });
  });
});

// [2026-10-28 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B5/B6/B7 — sổ lần chạy broadcast_runs: tạm dừng / tiếp / huỷ giữa chừng, progressed theo mốc,
// nhóm đã rời, bước dở sau restart, gửi lại lỗi, số rớt phiên giữa chừng.
describe("PHASE-0.146 broadcast_runs - điều khiển giữa chừng", () => {
  let runStore: typeof import("./broadcast-run-store.js");
  before(async () => {
    runStore = await import("./broadcast-run-store.js");
  });
  const quiet = () => {
    const notes: string[] = [];
    return { notes, notify: async (_a: unknown, _r: unknown, k: string) => void notes.push(k) };
  };
  const base = { getApi: () => FAKE_API, delay: async () => undefined, nowMs: () => 0, membership: async () => async () => null } as const;

  it("tạm dừng ở người thứ 2 ⇒ dừng sau lần gửi đang bay, phần còn lại pending, job queued; Tiếp ⇒ gửi nốt, không gửi lại ai", async () => {
    const p = pack(5);
    const runRef = "BR-aaaaaaaaaa";
    const calls: string[] = [];
    const { notes, notify } = quiet();
    const deliver = async (x: { threadId: string }): Promise<DeliverResult> => {
      calls.push(x.threadId);
      if (calls.length === 2) await runStore.setRunControl(runRef, "pause");
      return { ok: true, deliveredText: "ok", sentParts: 1 };
    };
    const r1 = await runner.runBroadcastNow({ tenantId: 11, ownerUserRef: OWNER, pack: p, runRef, reportThreadId: "uid-owner" }, { ...base, deliver: deliver as never, notify: notify as never });
    assert.equal(r1.stoppedEarly, "paused");
    assert.deepEqual(r1.counts, { total: 5, ok: 2, failed: 0, skipped: 0, pending: 3 });
    assert.equal((await jobStore.getJob(11, r1.jobId))?.status, "queued");
    assert.equal((await runStore.getRun(runRef))?.state, "paused");
    assert.deepEqual(notes, ["start"], "tạm dừng do chủ bấm: không thêm tin Zalo");

    await runStore.setRunControl(runRef, "run");
    const r2 = await runner.runBroadcastNow({ tenantId: 11, ownerUserRef: OWNER, pack: p, runRef, reportThreadId: "uid-owner" }, { ...base, deliver: deliver as never, notify: notify as never });
    assert.equal(r2.jobId, r1.jobId);
    assert.deepEqual(r2.counts, { total: 5, ok: 5, failed: 0, skipped: 0, pending: 0 });
    assert.deepEqual(calls, p.recipients.map((x) => x.threadId), "mỗi người đúng một lần");
    assert.equal((await runStore.getRun(runRef))?.state, "completed");
    assert.deepEqual(notes, ["start", "done"], "tiếp KHÔNG báo bắt đầu lần hai");
  });

  it("huỷ giữa chừng ⇒ phần còn lại skipped broadcast_cancelled, lần chạy cancelled, job completed_partial", async () => {
    const p = pack(4);
    const runRef = "BR-bbbbbbbbbb";
    let n = 0;
    const deliver = async (): Promise<DeliverResult> => {
      if (++n === 1) await runStore.setRunControl(runRef, "cancel");
      return { ok: true, deliveredText: "ok", sentParts: 1 };
    };
    const r = await runner.runBroadcastNow({ tenantId: 12, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: deliver as never, notify: quiet().notify as never });
    assert.equal(r.stoppedEarly, "cancelled");
    assert.deepEqual(r.counts, { total: 4, ok: 1, failed: 0, skipped: 3, pending: 0 });
    assert.equal((await runStore.getRun(runRef))?.state, "cancelled");
    assert.equal((await jobStore.getJob(12, r.jobId))?.status, "completed_partial");
    assert.deepEqual((await jobStore.getSteps(r.jobId)).map((s) => s.error_code), ["", "broadcast_cancelled", "broadcast_cancelled", "broadcast_cancelled"]);
  });

  it("số rớt phiên ngay ở người đầu tiên (mọi bước vẫn pending) rồi Tiếp ⇒ KHÔNG báo 'Bắt đầu gửi' lần hai", async () => {
    const p = pack(2);
    const runRef = "BR-9999999999";
    const { notes, notify } = quiet();
    const first = sequencedDeliver(["account_not_running"]);
    const r1 = await runner.runBroadcastNow({ tenantId: 18, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: first.deliver as never, notify: notify as never });
    assert.equal(r1.stoppedEarly, "account_not_running");
    assert.deepEqual(r1.counts, { total: 2, ok: 0, failed: 0, skipped: 0, pending: 2 });
    assert.equal((await runStore.getRun(runRef))?.state, "paused");
    await runStore.setRunControl(runRef, "run");
    const second = sequencedDeliver([]);
    const r2 = await runner.runBroadcastNow({ tenantId: 18, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: second.deliver as never, notify: notify as never });
    assert.deepEqual(r2.counts, { total: 2, ok: 2, failed: 0, skipped: 0, pending: 0 });
    assert.deepEqual(notes, ["start", "done"]);
  });

  it("progressed mỗi 10 bước (25 người nhận ⇒ requested + 2 progressed + completed = seq 4); counts trong sổ luôn cộng đủ", async () => {
    const { deliver } = sequencedDeliver([]);
    const r = await runner.runBroadcastNow({ tenantId: 13, ownerUserRef: OWNER, pack: pack(25), runRef: "BR-cccccccccc" }, { ...base, deliver: deliver as never, notify: quiet().notify as never });
    assert.equal((await jobStore.getJob(13, r.jobId))?.event_seq, 4);
    const run = (await runStore.getRun("BR-cccccccccc"))!;
    assert.deepEqual(run.counts, { total: 25, ok: 25, failed: 0, skipped: 0, pending: 0 });
  });

  it("progressed theo 60 s dù chưa đủ 10 bước", async () => {
    let t = 0;
    const deliver = async (): Promise<DeliverResult> => ((t += 61_000), { ok: true, deliveredText: "ok", sentParts: 1 });
    const r = await runner.runBroadcastNow({ tenantId: 14, ownerUserRef: OWNER, pack: pack(3), runRef: "BR-dddddddddd" }, { ...base, nowMs: () => t, deliver: deliver as never, notify: quiet().notify as never });
    assert.equal((await jobStore.getJob(14, r.jobId))?.event_seq, 5, "requested + 3 progressed + completed");
  });

  it("nhóm đã rời (danh bạ nói vắng) ⇒ skipped broadcast_not_member, KHÔNG gọi Zalo; danh bạ không biết ⇒ vẫn gửi", async () => {
    const p = pack(3);
    const { deliver, calls } = sequencedDeliver([]);
    const gone = p.recipients[1]!.threadId;
    const r = await runner.runBroadcastNow(
      { tenantId: 15, ownerUserRef: OWNER, pack: p, runRef: "BR-eeeeeeeeee" },
      { ...base, deliver: deliver as never, notify: quiet().notify as never, membership: async () => async (id: string) => (id === gone ? false : null) },
    );
    assert.deepEqual(r.counts, { total: 3, ok: 2, failed: 0, skipped: 1, pending: 0 });
    assert.equal(calls.includes(gone), false);
    assert.equal((await jobStore.getSteps(r.jobId))[1]!.error_code, "broadcast_not_member");
  });

  it("restart giữa lúc gửi (bước unknown): lịch sử thread có tin bot ⇒ coi là đã gửi, KHÔNG gửi lại; không có ⇒ gửi lần 2", async () => {
    const p = pack(2);
    const runRef = "BR-ffffffffff";
    // dựng lần chạy đã có job + bước rồi tạm dừng trước khi gửi ai
    await runStore.ensureRun({ runRef, tenantId: 16, pack: p, ownerUserRef: OWNER, origin: "now" });
    await runStore.setRunControl(runRef, "pause");
    const r0 = await runner.runBroadcastNow({ tenantId: 16, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: sequencedDeliver([]).deliver as never, notify: quiet().notify as never });
    assert.equal(r0.stoppedEarly, "paused");
    // dừng ở cờ trước khi tạo job ⇒ chạy một vòng (đã bật lại) với cả hai bước đang "bay" lúc tiến trình chết: recoverLeases đổi running ⇒ unknown
    await runStore.setRunControl(runRef, "run");
    let killed = 0;
    const kill = async (): Promise<DeliverResult> => {
      killed++;
      throw new Error("tiến trình chết giữa lần gửi");
    };
    await assert.rejects(runner.runBroadcastNow({ tenantId: 16, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: kill as never, notify: quiet().notify as never }));
    assert.equal(killed, 1);
    // [2026-10-28 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 - lỗi ném giữa vòng KHÔNG để run kẹt "running": tạm dừng có mã, chủ bấm Tiếp (cờ về run) là chạy tiếp
    const run = (await runStore.getRun(runRef))!;
    assert.equal(run.state, "paused");
    assert.equal(run.stopCode, "broadcast_internal_error");
    await runStore.setRunControl(runRef, "run");
    await jobStore.setStep(run.jobId, "r0", "unknown");
    const { deliver, calls } = sequencedDeliver([]);
    const r = await runner.runBroadcastNow(
      { tenantId: 16, ownerUserRef: OWNER, pack: p, runRef },
      { ...base, deliver: deliver as never, notify: quiet().notify as never, sentSince: async (_a: string, threadId: string) => threadId === p.recipients[0]!.threadId },
    );
    assert.deepEqual(calls, [p.recipients[1]!.threadId], "người đã có tin bot KHÔNG bị gửi lại");
    assert.deepEqual(r.counts, { total: 2, ok: 2, failed: 0, skipped: 0, pending: 0 });
  });

  it("gửi lại lỗi ⇒ lần chạy MỚI chỉ gồm người nhận lỗi tạm (không thread_gone)", async () => {
    const p = pack(4);
    const runRef = "BR-1111111111";
    const { deliver } = sequencedDeliver(["ok", "send_failed", "unknown_thread", "ok"]);
    await runner.runBroadcastNow({ tenantId: 17, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: deliver as never, notify: quiet().notify as never });
    const seen: string[] = [];
    const again = sequencedDeliver([]);
    const c = await runner.controlBroadcastRun(runRef, "retry_failed", { ...base, deliver: (async (x: { threadId: string }) => (seen.push(x.threadId), again.deliver(x))) as never, notify: quiet().notify as never });
    assert.ok(c.ok && c.newRunRef && c.newRunRef !== runRef);
    const newRef = c.ok ? c.newRunRef! : "";
    for (let k = 0; k < 100 && (await runStore.getRun(newRef))?.state !== "completed"; k++) await new Promise((res) => setTimeout(res, 20));
    assert.deepEqual(seen, [p.recipients[1]!.threadId]);
    const nr = (await runStore.getRun(newRef))!;
    assert.equal(nr.origin, "retry");
    assert.equal(nr.state, "completed");
  });

  it("số rớt phiên giữa chừng ⇒ tạm dừng (broadcast_session_lost), bước đó về pending, không đốt danh sách", async () => {
    const p = pack(3);
    const runRef = "BR-2222222222";
    const { deliver } = sequencedDeliver(["ok", "account_not_running"]);
    const r = await runner.runBroadcastNow({ tenantId: 18, ownerUserRef: OWNER, pack: p, runRef }, { ...base, deliver: deliver as never, notify: quiet().notify as never });
    assert.equal(r.stoppedEarly, "account_not_running");
    assert.deepEqual(r.counts, { total: 3, ok: 1, failed: 0, skipped: 0, pending: 2 });
    const run = (await runStore.getRun(runRef))!;
    assert.deepEqual([run.state, run.stopCode, run.control], ["paused", "broadcast_session_lost", "pause"]);
  });
});
