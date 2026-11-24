/* eslint-disable @typescript-eslint/no-explicit-any */
// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-28 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B4/B6/B8 — end-to-end TRONG TIẾN TRÌNH: thư job_upsert (fixture dùng chung) ⇒ intake ⇒ dòng scheduled_jobs
// ⇒ tới giờ (bizcityProcessDueBroadcastJob) ⇒ pack ⇒ runner ⇒ broadcast_runs ⇒ route /wp/brain/broadcast. Chỉ GIẢ: Zalo (deliver), MCP site (fetchPack), tải tệp, tin báo chủ.
// DB SQLite thật, intake thật, route thật, run-store thật. Tính cả hai tenant để kiểm cô lập.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import type { API } from "zca-js";
import { groupBroadcastDir } from "../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";
import type { DeliverResult } from "../outreach/deliver-to-thread.js";
import type { RunBroadcastDeps } from "./broadcast-runner.js";

type Json = Record<string, any>;

const KEY_A = 12;
const KEY_B = 13;
const OWNER_A = "b".repeat(64);
const OWNER_B = "c".repeat(64);
const NOW = new Date("2026-10-28T01:00:00Z"); // 08:00 giờ VN, thứ Tư
const FAKE_API = {} as unknown as API;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let accA = "";
let accB = "";
let intake: typeof import("../scheduler/site-job-intake.js");
let listStore: typeof import("../scheduler/scheduled-job-list-store.js");
let store: typeof import("../scheduler/scheduled-job-store.js");
let channelTurn: typeof import("../agent/channel-turn.js");
let sched: typeof import("./broadcast-schedule.js");
let runner: typeof import("./broadcast-runner.js");
let runStore: typeof import("./broadcast-run-store.js");
let tool: typeof import("../agent/tools/broadcast-control-tool.js");
let dbm: typeof import("../db/index.js");

const notes: string[] = [];
const calls: { threadId: string; files: number }[] = [];
const downloads: string[] = [];
const pending: Promise<unknown>[] = [];

/** deliver giả: ghi lại người nhận; `onSend(n)` chạy SAU lần gửi thứ n (n tính trong cả file test này, theo `mark`) */
let onSend: ((n: number) => Promise<void>) | null = null;
let sendCount = 0;
const deliver = async (p: { threadId: string; files?: unknown[] }): Promise<DeliverResult> => {
  calls.push({ threadId: p.threadId, files: p.files?.length ?? 0 });
  sendCount++;
  if (onSend) await onSend(sendCount);
  return { ok: true, deliveredText: "đã gửi", sentParts: 1 };
};

function rd(over: Partial<RunBroadcastDeps> = {}): Partial<RunBroadcastDeps> {
  return {
    getApi: () => FAKE_API,
    delay: async () => undefined,
    membership: async () => async () => null,
    notify: async (_a, _r, kind) => void notes.push(kind),
    downloadAttachment: async (att) => (downloads.push(att.name), Buffer.from("x")),
    deliver: deliver as never,
    ...over,
  };
}

before(async () => {
  ctx = await bootWpTest({ GROUP_BROADCAST: "true" });
  app = ctx.app;
  accA = await createTenantAccount(app, KEY_A, "Số A", "acc-bc-a");
  accB = await createTenantAccount(app, KEY_B, "Số B", "acc-bc-b");
  intake = await import("../scheduler/site-job-intake.js");
  listStore = await import("../scheduler/scheduled-job-list-store.js");
  store = await import("../scheduler/scheduled-job-store.js");
  channelTurn = await import("../agent/channel-turn.js");
  sched = await import("./broadcast-schedule.js");
  runner = await import("./broadcast-runner.js");
  runStore = await import("./broadcast-run-store.js");
  tool = await import("../agent/tools/broadcast-control-tool.js");
  dbm = await import("../db/index.js");
  const accounts = await import("../config/account-store.js");
  for (const [acc, hash, uid] of [[accA, OWNER_A, "uid-owner-a"], [accB, OWNER_B, "uid-owner-b"]] as const) {
    await accounts.updateAccount(acc, {
      ownerUserId: uid,
      ownerAgent: { enabled: true, principal: { userHash: hash, modes: [], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } as never,
    });
  }
});

after(async () => {
  await ctx.close();
});

let seq = 0;
/** thư từ fixture dùng chung `job-upsert.daily.json`, đổi số / chủ / chiến dịch / người nhận */
function letter(o: { acc: string; key: number; owner: string; ref: string; n?: number; rev?: number; schedule?: Json; attachments?: boolean }): any {
  const base = JSON.parse(fs.readFileSync(path.join(groupBroadcastDir(), "job-upsert.daily.json"), "utf8")).request as Json;
  const rev = o.rev ?? 1;
  seq++;
  base.idem = `bcj_e2e_${seq}`;
  base.thread_key = `bc:${o.ref}`;
  base.tenant.key_id = o.key;
  base.contact.platform_uid = o.owner;
  base.job.rev = rev;
  base.job.number_ref = o.acc;
  const b = base.job.broadcast as Json;
  b.broadcast_ref = o.ref;
  if (o.schedule) b.schedule = o.schedule;
  b.pack.broadcast_ref = o.ref;
  b.pack.rev = rev;
  b.pack.account_ref = o.acc;
  if (o.attachments === false) b.pack.attachments = [];
  b.pack.recipients = Array.from({ length: o.n ?? 5 }, (_, i) => ({ thread_id: `77000000000${o.key}${String(i).padStart(2, "0")}`, kind: i % 2 ? "user" : "group", display: `Người ${i}`, conv_ref: String(300 + i) }));
  return channelTurn.channelJobUpsertInboundSchema.parse(base);
}

async function enable(o: Parameters<typeof letter>[0]): Promise<any> {
  const ack = await intake.bizcityIntakeSiteJob(letter(o), o.key, { now: NOW, isRunning: () => false, minIntervalMinutes: 30 });
  assert.equal(ack.status, "accepted");
  return (await listStore.listJobsForAccount(o.acc)).find((j) => j.broadcastRef === o.ref)!;
}

async function waitFor(fn: () => Promise<boolean>, ms = 4000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail("hết giờ chờ điều kiện");
}

const FINAL = ["completed", "completed_partial", "failed", "cancelled", "skipped_late"];
async function runOf(key: number, acc: string, ref: string): Promise<any> {
  return (await runStore.listRuns(key, acc, ref, 5))[0]!;
}
async function waitFinal(key: number, acc: string, ref: string): Promise<any> {
  await waitFor(async () => FINAL.includes((await runOf(key, acc, ref))?.state));
  return runOf(key, acc, ref);
}

/** một tick tới giờ: wrapper gom promise nền để test chờ được */
async function fire(job: any, at: Date, over: Partial<Parameters<typeof sched.bizcityProcessDueBroadcastJob>[2]> = {}, rdOver: Partial<RunBroadcastDeps> = {}): Promise<string> {
  const r = await sched.bizcityProcessDueBroadcastJob(job, at, {
    getApi: () => FAKE_API,
    fetchPack: async (_j, p) => ({ ok: true, pack: p.pack }),
    notify: (async (_a: unknown, _r: unknown, kind: string) => void notes.push(kind)) as never,
    start: ((input: any) => {
      const p = runner.startBroadcastInBackground(input, rd(rdOver));
      pending.push(p);
      return p;
    }) as never,
    ...over,
  });
  await Promise.all(pending.splice(0));
  return r;
}

const dueAt = (job: any) => new Date(Date.parse(job.nextRunAt) + 5_000);
function reset(): void {
  notes.length = 0;
  calls.length = 0;
  downloads.length = 0;
  onSend = null;
}

describe("PHASE-0.146 e2e (a) lịch hằng ngày từ fixture ⇒ tới giờ ⇒ gửi ⇒ sổ lần chạy ⇒ route", () => {
  it("thư daily ⇒ dòng *broadcast có broadcast_ref ⇒ tick ⇒ gửi đủ 5 đúng thứ tự, tệp tải MỘT lần, đếm khớp, route không lộ thread_id", async () => {
    reset();
    const ref = "BC-a1a1a1";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 5 });
    assert.equal(job.threadId, "*broadcast");
    assert.equal(job.nextRunAt, "2026-10-28T01:30:00.000Z");
    const r = await fire(job, dueAt(job));
    assert.equal(r, "started");

    const run = await runOf(KEY_A, accA, ref);
    assert.equal(run.state, "completed");
    assert.deepEqual(run.counts, { total: 5, ok: 5, failed: 0, skipped: 0, pending: 0 });
    assert.equal(calls.length, 5);
    assert.deepEqual(calls.map((c) => c.threadId), run.pack.recipients.map((x: any) => x.threadId), "đúng người, đúng thứ tự");
    assert.ok(calls.every((c) => c.files === 2), "mỗi người nhận 2 tệp");
    assert.deepEqual(downloads.sort(), ["bang-gia.jpg", "chinh-sach.pdf"], "tải MỘT lần cho cả lần chạy");
    assert.deepEqual(notes.filter((n) => n === "start" || n === "done"), ["start", "done"]);
    assert.equal((await store.getJobUnscoped(job.id))!.nextRunAt, "2026-10-29T01:30:00.000Z", "lần sau: thứ Năm 08:30");

    const res = await app.request(`/wp/brain/broadcast/runs/${run.runRef}?accountId=${accA}`, { headers: hdr(KEY_A) });
    assert.equal(res.status, 200);
    const b: any = await json(res);
    assert.equal(b.items.length, 5);
    assert.ok(b.items.every((x: any) => x.status === "ok" && x.sent_at));
    assert.deepEqual(b.run.counts, run.counts);
    assert.doesNotMatch(JSON.stringify(b), new RegExp(`thread_id|7700000000${KEY_A}`));
    const sc: any = await json(await app.request(`/wp/brain/broadcast/schedules?accountId=${accA}&broadcast_ref=${ref}`, { headers: hdr(KEY_A) }));
    assert.equal(sc.items[0].last_run_ref, run.runRef);
    assert.equal(sc.items[0].enabled, true);
  });
});

describe("(b) cùng giờ hẹn bắn hai lần", () => {
  it("hai tick đọc cùng một dòng (song song) ⇒ MỘT lần chạy, mỗi người nhận đúng một tin", async () => {
    reset();
    const ref = "BC-b2b2b2";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 4, attachments: false });
    const at = dueAt(job);
    await Promise.all([fire(job, at), fire(job, at)]);
    assert.equal((await runStore.listRuns(KEY_A, accA, ref, 10)).length, 1);
    assert.equal(calls.length, 4, "không gửi đôi");
    assert.equal(new Set(calls.map((c) => c.threadId)).size, 4);
  });

  it("ensureRun gọi song song cùng run_ref ⇒ không ném, đúng một dòng được tạo", async () => {
    const ref = "BC-b3b3b3";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 2, attachments: false });
    const pack = sched.parseBroadcastPayload(job.payload)!.pack;
    const input = { runRef: "BR-1234567890", tenantId: KEY_A, pack, ownerUserRef: OWNER_A, origin: "now" as const };
    const [x, y] = await Promise.all([runStore.ensureRun(input), runStore.ensureRun(input)]);
    assert.deepEqual([x.created, y.created].sort(), [false, true]);
    const n = await dbm.getDb().get<{ c: number }>("SELECT COUNT(*) AS c FROM broadcast_runs WHERE run_ref = ?", ["BR-1234567890"]);
    assert.equal(Number(n!.c), 1);
    await runStore.updateRun("BR-1234567890", { state: "cancelled", ended: true }); // dòng giả không được để 'queued' - resumeBroadcastRuns của test (d) sẽ nhặt
  });
});

describe("(c) tạm dừng · tiếp · huỷ giữa chừng", () => {
  it("dừng sau lần gửi thứ 2 ⇒ paused, 2 gửi, 4 chờ; Tiếp ⇒ gửi nốt đúng 4 còn lại, không gửi lại; 'Bắt đầu gửi' chỉ một lần", async () => {
    reset();
    const ref = "BC-c3c3c3";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 6, attachments: false });
    const base = sendCount;
    onSend = async (n) => {
      if (n === base + 2) await runner.controlBroadcastRun((await runOf(KEY_A, accA, ref)).runRef, "pause", rd());
    };
    await fire(job, dueAt(job));
    let run = await runOf(KEY_A, accA, ref);
    assert.equal(run.state, "paused");
    assert.deepEqual(run.counts, { total: 6, ok: 2, failed: 0, skipped: 0, pending: 4 });
    assert.equal(calls.length, 2, "dừng sau tối đa một lần gửi đang bay");

    onSend = null;
    const c = await runner.controlBroadcastRun(run.runRef, "resume", rd());
    assert.ok(c.ok);
    run = await waitFinal(KEY_A, accA, ref);
    assert.equal(run.state, "completed");
    assert.deepEqual(run.counts, { total: 6, ok: 6, failed: 0, skipped: 0, pending: 0 });
    assert.equal(calls.length, 6);
    assert.equal(new Set(calls.map((x) => x.threadId)).size, 6, "không ai nhận hai lần");
    assert.equal(notes.filter((n) => n === "start").length, 1);
  });

  it("dừng rồi HUỶ ⇒ phần chưa gửi skipped broadcast_cancelled, state cancelled, đếm đủ total", async () => {
    reset();
    const ref = "BC-c4c4c4";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 6, attachments: false });
    const base = sendCount;
    onSend = async (n) => {
      if (n === base + 2) await runner.controlBroadcastRun((await runOf(KEY_A, accA, ref)).runRef, "pause", rd());
    };
    await fire(job, dueAt(job));
    onSend = null;
    const run0 = await runOf(KEY_A, accA, ref);
    assert.equal(run0.state, "paused");
    const c = await runner.controlBroadcastRun(run0.runRef, "cancel", rd());
    assert.ok(c.ok);
    const run = await waitFinal(KEY_A, accA, ref);
    assert.equal(run.state, "cancelled");
    assert.deepEqual(run.counts, { total: 6, ok: 2, failed: 0, skipped: 4, pending: 0 });
    assert.equal(calls.length, 2, "huỷ không gửi thêm");
    const d: any = await json(await app.request(`/wp/brain/broadcast/runs/${run.runRef}?accountId=${accA}`, { headers: hdr(KEY_A) }));
    assert.deepEqual(d.items.map((x: any) => x.error_code), ["", "", "broadcast_cancelled", "broadcast_cancelled", "broadcast_cancelled", "broadcast_cancelled"]);
    assert.ok(!notes.includes("done"), "huỷ không báo 'xong'");
  });
});

describe("(d) restart giữa chừng", () => {
  it("run đang chạy dở khi tiến trình chết ⇒ resumeBroadcastRuns gửi nốt, người đã nhận không nhận lại", async () => {
    reset();
    const ref = "BC-d5d5d5";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 5, attachments: false });
    const base = sendCount;
    onSend = async (n) => {
      if (n === base + 2) await runner.controlBroadcastRun((await runOf(KEY_A, accA, ref)).runRef, "pause", rd());
    };
    await fire(job, dueAt(job));
    onSend = null;
    const run0 = await runOf(KEY_A, accA, ref);
    assert.equal(calls.length, 2);
    // giả lập tiến trình chết ở giữa vòng: dòng còn 'running' + cờ 'run' (không ai nhả)
    await dbm.getDb().run("UPDATE broadcast_runs SET state = 'running', control = 'run' WHERE run_ref = ?", [run0.runRef]);
    const n = await runner.resumeBroadcastRuns(rd());
    assert.ok(n >= 1);
    const run = await waitFinal(KEY_A, accA, ref);
    assert.equal(run.state, "completed");
    assert.deepEqual(run.counts, { total: 5, ok: 5, failed: 0, skipped: 0, pending: 0 });
    assert.equal(calls.length, 5);
    assert.equal(new Set(calls.map((c) => c.threadId)).size, 5, "0 trùng");
  });
});

describe("(e) trễ > 2 giờ", () => {
  it("lỡ giờ quá 2 h ⇒ skipped_late, không gửi ai, báo chủ", async () => {
    reset();
    const ref = "BC-e6e6e6";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 3, attachments: false, schedule: { mode: "once", at: "2026-10-28T09:00:00+07:00" } });
    const r = await fire(job, new Date("2026-10-28T05:30:00Z"));
    assert.equal(r, "skipped_late");
    assert.equal(calls.length, 0);
    const run = await runOf(KEY_A, accA, ref);
    assert.equal(run.state, "skipped_late");
    assert.deepEqual(run.counts, { total: 3, ok: 0, failed: 0, skipped: 3, pending: 0 });
    assert.deepEqual(notes, ["skipped_late"]);
  });
});

describe("(f) gói từ site", () => {
  it("MCP site hỏng ⇒ dùng ảnh chụp lúc bật lịch và vẫn gửi đủ", async () => {
    reset();
    const ref = "BC-f7f7f7";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 3, attachments: false });
    const r = await fire(job, dueAt(job), { fetchPack: async () => ({ ok: false, code: "timeout" }) });
    assert.equal(r, "started");
    const run = await runOf(KEY_A, accA, ref);
    assert.equal(run.state, "completed");
    assert.equal(calls.length, 3);
  });

  it("gói site rev lệch ⇒ dừng broadcast_rev_mismatch, không gửi, báo chủ", async () => {
    reset();
    const ref = "BC-f8f8f8";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 3, attachments: false });
    const r = await fire(job, dueAt(job), { fetchPack: async (_j, p) => ({ ok: true, pack: { ...p.pack, rev: 9 } }) });
    assert.equal(r, "rev_mismatch");
    assert.equal(calls.length, 0);
    const run = await runOf(KEY_A, accA, ref);
    assert.deepEqual([run.state, run.stopCode], ["failed", "broadcast_rev_mismatch"]);
    assert.deepEqual(notes, ["stopped"]);
  });
});

describe("(g) cờ GROUP_BROADCAST tắt", () => {
  it("tắt cờ ⇒ không gửi ai, run failed broadcast_disabled", async () => {
    reset();
    const ref = "BC-a9a9a9";
    const job = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref, n: 3, attachments: false });
    await fire(job, dueAt(job), {}, { isEnabled: () => false });
    assert.equal(calls.length, 0);
    const run = await runOf(KEY_A, accA, ref);
    assert.deepEqual([run.state, run.stopCode], ["failed", "broadcast_disabled"]);
  });
});

describe("(h) hai tenant không thấy / không điều khiển được lần chạy của nhau", () => {
  it("route + tool broadcast_control (list/pause/cancel) cô lập theo tenant và số", async () => {
    reset();
    const refA = "BC-b0b0b0";
    const jobA = await enable({ acc: accA, key: KEY_A, owner: OWNER_A, ref: refA, n: 4, attachments: false });
    const base = sendCount;
    onSend = async (n) => {
      if (n === base + 1) await runner.controlBroadcastRun((await runOf(KEY_A, accA, refA)).runRef, "pause", rd());
    };
    await fire(jobA, dueAt(jobA));
    onSend = null;
    const runA = await runOf(KEY_A, accA, refA);
    assert.equal(runA.state, "paused");

    // lần chạy của B
    const refB = "BC-b1b1b1";
    const jobB = await enable({ acc: accB, key: KEY_B, owner: OWNER_B, ref: refB, n: 2, attachments: false });
    await fire(jobB, dueAt(jobB));
    const runB = await waitFinal(KEY_B, accB, refB);
    assert.equal(runB.state, "completed");

    // route: B không đọc / không điều khiển được run của A, kể cả gắn số của A hay số của B
    for (const q of [accB, accA]) {
      assert.equal((await app.request(`/wp/brain/broadcast/runs/${runA.runRef}?accountId=${q}`, { headers: hdr(KEY_B) })).status, 404);
      assert.equal((await app.request(`/wp/brain/broadcast/runs/${runA.runRef}/control?accountId=${q}`, { method: "POST", headers: hdr(KEY_B), body: JSON.stringify({ op: "cancel" }) })).status, 404);
    }
    const listB: any = await json(await app.request(`/wp/brain/broadcast/runs?accountId=${accB}`, { headers: hdr(KEY_B) }));
    assert.ok(listB.items.every((x: any) => x.broadcast_ref === refB));

    // tool chat của chủ B: mã của A không tìm thấy, list không lộ, A vẫn đang tạm dừng
    const deps = {
      listOpen: runStore.listOpenRunsOf,
      control: (runRef: string, op: any) => runner.controlBroadcastRun(runRef, op, rd()),
      listOpenOfAccount: runStore.listOpenRunsOfAccount,
    };
    const scopeB = { tenantId: KEY_B, accountId: accB };
    for (const op of ["pause", "cancel", "resume"] as const) {
      const r = await tool.runBroadcastControlCommand(scopeB, { broadcast_ref: refA, op }, deps);
      assert.equal(r.ok, false, op);
    }
    const lB = await tool.runBroadcastControlCommand(scopeB, { op: "list" }, deps);
    assert.doesNotMatch(lB.message, new RegExp(refA));
    const stillA = await runOf(KEY_A, accA, refA);
    assert.deepEqual([stillA.state, stillA.control], ["paused", "pause"], "run của A không bị chạm");

    // chủ A liệt kê được lần của mình (không cần nhớ mã) rồi tiếp được
    const scopeA = { tenantId: KEY_A, accountId: accA };
    const lA = await tool.runBroadcastControlCommand(scopeA, { op: "list" }, deps);
    assert.match(lA.message, new RegExp(`${refA} .*đang tạm dừng · đã gửi 1/4`));
    const res = await tool.runBroadcastControlCommand(scopeA, { broadcast_ref: refA, op: "resume" }, deps);
    assert.equal(res.ok, true);
    const doneA = await waitFinal(KEY_A, accA, refA);
    assert.equal(doneA.state, "completed");
  });
});
