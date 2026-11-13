/* eslint-disable @typescript-eslint/no-explicit-any */
// [2026-10-28 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B3/B4 — lịch thông báo nhóm: ánh xạ 5 chế độ, thư job_upsert kind broadcast
// (khoá theo broadcast_ref, rev, run_now, pause/resume/cancel), tới giờ (trễ > 2 h, cuối tháng, gói site hỏng ⇒ ảnh chụp, rev lệch). DB thật (SQLite tạm).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { cidDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ChannelJobUpsertInbound } from "../agent/channel-turn.js";
import type { SiteJobIntakeDeps } from "../scheduler/site-job-intake.js";

type Json = Record<string, any>;

const KEY = 7;
const OWNER = "aa11".repeat(16);
const NUM = "acc_0948651355";
const NOW = new Date("2026-10-28T01:00:00Z"); // 08:00 giờ VN
const FAKE_API = {} as unknown as API;

let dataDir: string;
let intake: typeof import("../scheduler/site-job-intake.js");
let store: typeof import("../scheduler/scheduled-job-store.js");
let listStore: typeof import("../scheduler/scheduled-job-list-store.js");
let channelTurn: typeof import("../agent/channel-turn.js");
let database: typeof import("../conversation/database.js");
let sched: typeof import("./broadcast-schedule.js");
let runs: typeof import("./broadcast-run-store.js");

const started: any[] = [];
const deps = (over: SiteJobIntakeDeps = {}): SiteJobIntakeDeps => ({ now: NOW, isRunning: () => false, minIntervalMinutes: 30, startBroadcast: (async (i: any) => (started.push(i), null)) as any, ...over });

function wirePack(ref: string, rev: number, n = 2): Json {
  return {
    contract: "group-broadcast@1",
    broadcast_ref: ref,
    rev,
    account_ref: NUM,
    title: "Bảng giá tuần",
    variants: ["Chào {ten_nhom}"],
    attachments: [],
    recipients: Array.from({ length: n }, (_, i) => ({ thread_id: `88000000000000000${i}`, kind: "group", display: `Nhóm ${i}`, conv_ref: String(100 + i) })),
  };
}

let seq = 0;
function letter(ref: string, job: Json): ChannelJobUpsertInbound {
  const base = structuredClone(JSON.parse(fs.readFileSync(path.join(cidDir(), "channel-inbound.job-upsert.json"), "utf8")).request) as Json;
  seq++;
  return channelTurn.channelJobUpsertInboundSchema.parse({
    ...base,
    idem: `bcj_1_9_${seq}`,
    thread_key: `bc:${ref}`,
    job: { op: "upsert", site_event_id: 9, rev: 1, kind: "broadcast", number_ref: NUM, name: "Bảng giá tuần", ...job },
  });
}

async function refusal(p: Promise<unknown>): Promise<{ status: number; code: string }> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof intake.BizCitySiteJobRefusal, String(err));
    return { status: err.status, code: err.code };
  }
  assert.fail("mong một từ chối có mã");
}

before(async () => {
  dataDir = setupTestEnv({ GROUP_BROADCAST: "true" });
  intake = await import("../scheduler/site-job-intake.js");
  store = await import("../scheduler/scheduled-job-store.js");
  listStore = await import("../scheduler/scheduled-job-list-store.js");
  channelTurn = await import("../agent/channel-turn.js");
  database = await import("../conversation/database.js");
  sched = await import("./broadcast-schedule.js");
  runs = await import("./broadcast-run-store.js");
  const accounts = await import("../config/account-store.js");
  await accounts.createAccount({ id: NUM, label: NUM, tenantId: KEY });
  await accounts.updateAccount(NUM, {
    ownerUserId: "uid-owner",
    ownerAgent: { enabled: true, principal: { userHash: OWNER, modes: [], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } as never,
  });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("bizcityBroadcastRowsOf - 5 chế độ (THUẦN)", () => {
  const opts = { now: NOW, timeZone: "Asia/Ho_Chi_Minh", minIntervalMinutes: 30 };
  it("hằng ngày T2–T6 08:30 ⇒ cron '30 8 * * 1,2,3,4,5'; CN (7) ⇒ 0; đủ 7 ngày ⇒ '*'", () => {
    const a = sched.bizcityBroadcastRowsOf({ mode: "daily", time: "08:30", weekdays: [1, 2, 3, 4, 5] }, opts);
    assert.ok(a.ok);
    assert.deepEqual(a.rows[0]!.schedule, { kind: "cron", expr: "30 8 * * 1,2,3,4,5", timeZone: "Asia/Ho_Chi_Minh" });
    const b = sched.bizcityBroadcastRowsOf({ mode: "daily", time: "21:05", weekdays: [7, 6] }, opts);
    assert.ok(b.ok && b.rows[0]!.schedule.kind === "cron" && b.rows[0]!.schedule.expr === "5 21 * * 0,6");
    const c = sched.bizcityBroadcastRowsOf({ mode: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5, 6, 7] }, opts);
    assert.ok(c.ok && c.rows[0]!.schedule.kind === "cron" && c.rows[0]!.schedule.expr === "0 9 * * *");
  });

  it("hằng tháng ngày 1 ⇒ '0 9 1 * *'; cuối tháng ⇒ '0 9 28-31 * *' (runner kiểm ngày cuối)", () => {
    const a = sched.bizcityBroadcastRowsOf({ mode: "monthly", time: "09:00", day: 1 }, opts);
    assert.ok(a.ok && a.rows[0]!.schedule.kind === "cron" && a.rows[0]!.schedule.expr === "0 9 1 * *");
    const b = sched.bizcityBroadcastRowsOf({ mode: "monthly", time: "09:00", day: "last" }, opts);
    assert.ok(b.ok && b.rows[0]!.schedule.kind === "cron" && b.rows[0]!.schedule.expr === "0 9 28-31 * *");
  });

  it("từng ngày ⇒ N dòng once theo giờ VN (ngày đã qua bị bỏ); > 31 ngày ⇒ lỗi; mọi ngày đã qua ⇒ lỗi", () => {
    const a = sched.bizcityBroadcastRowsOf({ mode: "dates", time: "10:00", dates: ["2026-10-20", "2026-11-05", "2026-11-12", "2026-11-05"] }, opts);
    assert.ok(a.ok);
    assert.deepEqual(a.rows.map((r) => r.schedule), [
      { kind: "once", runAtUtc: "2026-11-05T03:00:00.000Z" },
      { kind: "once", runAtUtc: "2026-11-12T03:00:00.000Z" },
    ]);
    const many = Array.from({ length: 32 }, (_, i) => `2026-12-${String((i % 28) + 1).padStart(2, "0")}`).map((d, i) => (i < 28 ? d : `2027-01-0${i - 27}`));
    assert.equal(sched.bizcityBroadcastRowsOf({ mode: "dates", time: "10:00", dates: many }, opts).ok, false);
    assert.equal(sched.bizcityBroadcastRowsOf({ mode: "dates", time: "10:00", dates: ["2026-01-01"] }, opts).ok, false);
  });

  it("một lần: ISO có múi giờ; đã qua ⇒ lỗi; 'now' ⇒ không dòng nào", () => {
    const a = sched.bizcityBroadcastRowsOf({ mode: "once", at: "2026-11-03T14:00:00+07:00" }, opts);
    assert.ok(a.ok && a.rows[0]!.schedule.kind === "once" && a.rows[0]!.schedule.runAtUtc === "2026-11-03T07:00:00.000Z");
    assert.equal(sched.bizcityBroadcastRowsOf({ mode: "once", at: "2026-10-01T14:00:00+07:00" }, opts).ok, false);
    const n = sched.bizcityBroadcastRowsOf({ mode: "now" }, opts);
    assert.ok(n.ok && n.rows.length === 0);
  });

  it("ngày cuối tháng theo giờ địa phương (02:00Z ngày 31/10 là 31/10 VN ⇒ cuối; 30/10 thì không; 28/02/2027 ⇒ cuối)", () => {
    assert.equal(sched.bizcityIsLastDayOfMonth("2026-10-31T02:00:00Z", "Asia/Ho_Chi_Minh"), true);
    assert.equal(sched.bizcityIsLastDayOfMonth("2026-10-30T02:00:00Z", "Asia/Ho_Chi_Minh"), false);
    assert.equal(sched.bizcityIsLastDayOfMonth("2027-02-28T02:00:00Z", "Asia/Ho_Chi_Minh"), true);
  });
});

describe("thư job_upsert kind broadcast", () => {
  it("schema: thư Lịch cũ vẫn nhận; pause/run_now chỉ đi với kind broadcast; broadcast upsert thiếu pack ⇒ hỏng", () => {
    const base = JSON.parse(fs.readFileSync(path.join(cidDir(), "channel-inbound.job-upsert.json"), "utf8")).request;
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse(base).success, true, "thư cũ không đổi");
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: { ...base.job, op: "pause" } }).success, false);
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: { op: "upsert", site_event_id: 9, rev: 1, kind: "broadcast", broadcast: { broadcast_ref: "BC-aaaaaa", schedule: { mode: "now" } } } }).success, false);
  });

  it("từng ngày ⇒ N dòng cùng broadcast_ref, thread giả *broadcast, payload có gói; cùng rev ⇒ duplicate; rev thấp ⇒ 409 stale_rev", async () => {
    const ref = "BC-d0d0d0";
    const ack = await intake.bizcityIntakeSiteJob(letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "dates", time: "10:00", dates: ["2026-11-05", "2026-11-12", "2026-11-20"] }, pack: wirePack(ref, 1) } }), KEY, deps());
    assert.equal(ack.status, "accepted");
    assert.equal(ack.next_run_at, "2026-11-05T03:00:00.000Z");
    const rows = (await listStore.listJobsForAccount(NUM)).filter((j) => j.broadcastRef === ref);
    assert.equal(rows.length, 3);
    for (const r of rows) {
      assert.equal(r.threadId, "*broadcast");
      assert.equal(r.createdBy, `broadcast:${ref}`);
      assert.equal(r.siteEventId, null, "không chiếm không gian số của Lịch site");
      assert.equal(r.siteRev, 1);
      const p = sched.parseBroadcastPayload(r.payload)!;
      assert.equal(p.report_thread_id, "uid-owner");
      assert.equal(p.pack.recipients[1]!.convRef, "101");
    }
    const dup = await intake.bizcityIntakeSiteJob(letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "dates", time: "10:00", dates: ["2026-11-05"] }, pack: wirePack(ref, 1) } }), KEY, deps());
    assert.equal(dup.status, "duplicate");
    const r2 = await intake.bizcityIntakeSiteJob(letter(ref, { rev: 2, broadcast: { broadcast_ref: ref, schedule: { mode: "daily", time: "08:30", weekdays: [1, 2, 3, 4, 5] }, pack: wirePack(ref, 2) } }), KEY, deps());
    assert.equal(r2.status, "accepted");
    const after2 = (await listStore.listJobsForAccount(NUM)).filter((j) => j.broadcastRef === ref);
    assert.equal(after2.length, 1, "rev mới thay hẳn 3 dòng cũ");
    assert.equal(after2[0]!.cronExpr, "30 8 * * 1,2,3,4,5");
    assert.deepEqual(await refusal(intake.bizcityIntakeSiteJob(letter(ref, { rev: 1, broadcast: { broadcast_ref: ref, schedule: { mode: "now" }, pack: wirePack(ref, 1) } }), KEY, deps())), { status: 409, code: "stale_rev" });
  });

  it("pause ⇒ tắt dòng; resume ⇒ bật lại có next_run; cancel ⇒ tắt hẳn", async () => {
    const ref = "BC-e1e1e1";
    await intake.bizcityIntakeSiteJob(letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "daily", time: "08:30" }, pack: wirePack(ref, 1) } }), KEY, deps());
    const row = async () => (await listStore.listJobsForAccount(NUM)).find((j) => j.broadcastRef === ref)!;
    await intake.bizcityIntakeSiteJob(letter(ref, { op: "pause", broadcast: { broadcast_ref: ref } }), KEY, deps());
    assert.equal((await row()).enabled, false);
    await intake.bizcityIntakeSiteJob(letter(ref, { op: "resume", broadcast: { broadcast_ref: ref } }), KEY, deps());
    assert.equal((await row()).enabled, true);
    assert.ok((await row()).nextRunAt);
    await intake.bizcityIntakeSiteJob(letter(ref, { op: "cancel", rev: 1, broadcast: { broadcast_ref: ref } }), KEY, deps());
    const r = await row();
    assert.deepEqual([r.enabled, r.nextRunAt], [false, null]);
  });

  it("mode now / run_now ⇒ không tạo dòng lịch, khởi động lần chạy nền, ack có run_ref; mỗi lần bấm run_now = một run_ref", async () => {
    const ref = "BC-f2f2f2";
    started.length = 0;
    const a = await intake.bizcityIntakeSiteJob(letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "now" }, pack: wirePack(ref, 1) } }), KEY, deps());
    assert.match(a.run_ref ?? "", /^BR-[0-9a-f]{10}$/);
    assert.equal((await listStore.listJobsForAccount(NUM)).filter((j) => j.broadcastRef === ref).length, 0);
    const b = await intake.bizcityIntakeSiteJob(letter(ref, { op: "run_now", broadcast: { broadcast_ref: ref, pack: wirePack(ref, 1) } }), KEY, deps());
    const c = await intake.bizcityIntakeSiteJob(letter(ref, { op: "run_now", broadcast: { broadcast_ref: ref, pack: wirePack(ref, 1) } }), KEY, deps());
    assert.notEqual(b.run_ref, c.run_ref);
    assert.equal(started.length, 3);
    assert.equal(started[0].reportThreadId, "uid-owner");
    assert.equal(started[0].ownerUserRef, OWNER);
  });

  it("gói rev khác thư ⇒ 400 broadcast_rev_mismatch; số không thuộc tenant ⇒ 409; người bật không phải chủ ⇒ 409 owner_agent_not_found", async () => {
    const ref = "BC-a3a3a3";
    assert.deepEqual(await refusal(intake.bizcityIntakeSiteJob(letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "now" }, pack: wirePack(ref, 2) } }), KEY, deps())), { status: 400, code: "broadcast_rev_mismatch" });
    assert.deepEqual(await refusal(intake.bizcityIntakeSiteJob(letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "now" }, pack: { ...wirePack(ref, 1), account_ref: "acc_x" } } }), KEY, deps())), { status: 409, code: "broadcast_account_not_found" });
    const l = letter(ref, { broadcast: { broadcast_ref: ref, schedule: { mode: "now" }, pack: wirePack(ref, 1) } });
    l.contact.platform_uid = "cc33".repeat(16);
    assert.deepEqual(await refusal(intake.bizcityIntakeSiteJob(l, KEY, deps())), { status: 409, code: "owner_agent_not_found" });
  });
});

describe("dòng lịch tới giờ", () => {
  async function makeRow(ref: string, schedule: Json, rev = 1) {
    await intake.bizcityIntakeSiteJob(letter(ref, { rev, broadcast: { broadcast_ref: ref, schedule, pack: wirePack(ref, rev) } }), KEY, deps());
    return (await listStore.listJobsForAccount(NUM)).find((j) => j.broadcastRef === ref)!;
  }
  const noop = { notify: async () => undefined } as const;

  it("trễ > 2 h (số tắt lúc đó) ⇒ không gửi, lần chạy skipped_late, báo chủ, dòng once kết thúc", async () => {
    const job = await makeRow("BC-b4b4b4", { mode: "once", at: "2026-10-28T09:00:00+07:00" });
    const notes: string[] = [];
    let starts = 0;
    const r = await sched.bizcityProcessDueBroadcastJob(job, new Date("2026-10-28T05:30:00Z"), { getApi: () => FAKE_API, start: (async () => (starts++, null)) as any, notify: (async (_a: unknown, _r: unknown, k: string) => void notes.push(k)) as any });
    assert.equal(r, "skipped_late");
    assert.equal(starts, 0);
    assert.deepEqual(notes, ["skipped_late"]);
    const run = (await runs.listRuns(KEY, NUM, "BC-b4b4b4", 5))[0]!;
    assert.equal(run.state, "skipped_late");
    assert.equal(run.counts.skipped, 2);
    const after = (await store.getJobUnscoped(job.id))!;
    assert.deepEqual([after.enabled, after.nextRunAt, after.lastStatus], [false, null, "skipped"]);
  });

  it("số chưa chạy và chưa quá 2 h ⇒ giữ next_run, tick sau thử lại", async () => {
    const job = await makeRow("BC-c5c5c5", { mode: "once", at: "2026-10-28T09:00:00+07:00" });
    const r = await sched.bizcityProcessDueBroadcastJob(job, new Date("2026-10-28T02:30:00Z"), { getApi: () => undefined, ...noop });
    assert.equal(r, "blocked");
    assert.equal((await store.getJobUnscoped(job.id))!.nextRunAt, job.nextRunAt);
  });

  it("hằng tháng 'cuối tháng': cron bắn ngày 28-30 không phải cuối ⇒ bỏ im, không lần chạy; next_run vẫn tiến", async () => {
    const job = await makeRow("BC-d6d6d6", { mode: "monthly", time: "09:00", day: "last" });
    assert.equal(job.nextRunAt, "2026-10-28T02:00:00.000Z");
    let starts = 0;
    const r = await sched.bizcityProcessDueBroadcastJob(job, new Date("2026-10-28T02:00:10Z"), { getApi: () => FAKE_API, start: (async () => (starts++, null)) as any, ...noop });
    assert.equal(r, "not_last_day");
    assert.equal(starts, 0);
    assert.equal((await store.getJobUnscoped(job.id))!.nextRunAt, "2026-10-29T02:00:00.000Z");
  });

  it("gói site hỏng ⇒ chạy bằng ảnh chụp, run_ref theo giờ hẹn; gói site rev lệch ⇒ dừng broadcast_rev_mismatch", async () => {
    const job = await makeRow("BC-e7e7e7", { mode: "daily", time: "08:30" });
    const got: any[] = [];
    const at = new Date(Date.parse(job.nextRunAt!) + 5_000);
    const r = await sched.bizcityProcessDueBroadcastJob(job, at, { getApi: () => FAKE_API, fetchPack: async () => ({ ok: false, code: "timeout" }), start: (async (i: any) => (got.push(i), null)) as any, ...noop });
    assert.equal(r, "started");
    assert.equal(got[0].runRef, (await import("./broadcast-pack.js")).scheduledRunRef("BC-e7e7e7", job.nextRunAt!));
    assert.equal(got[0].pack.recipients.length, 2);
    assert.equal(got[0].origin, "schedule");

    const job2 = (await store.getJobUnscoped(job.id))!;
    const notes: string[] = [];
    const r2 = await sched.bizcityProcessDueBroadcastJob(job2, new Date(Date.parse(job2.nextRunAt!) + 5_000), {
      getApi: () => FAKE_API,
      fetchPack: async () => ({ ok: true, pack: { ...(sched.parseBroadcastPayload(job.payload)!.pack), rev: 9 } }),
      start: (async () => assert.fail("không được chạy")) as any,
      notify: (async (_a: unknown, _r: unknown, k: string) => void notes.push(k)) as any,
    });
    assert.equal(r2, "rev_mismatch");
    assert.deepEqual(notes, ["stopped"]);
  });
});
