/**
 * Bizcity Central Brain - test `on_anomaly` (PHASE-0.101 S101-B4): thư job_upsert mang khối ⇒ lưu ở dòng neo ⇒ sau lượt chủ cell tự so chỉ số
 * và mở tối đa max_per_day việc harness. DB thật (SQLite tạm) cho tài khoản/dòng neo; harness + site tool qua seam.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — new test.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cidDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ChannelJobUpsertInbound } from "../agent/channel-turn.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(cidDir(), `${name}.json`), "utf8")) as Json;

const KEY = 7;
const OWNER = "aa11".repeat(16);
const NUM = "acc_anomaly_1";
const OWNER_UID = "uid-owner-anomaly";
const NOW = new Date("2026-10-11T01:30:00Z"); // 08:30 Asia/Ho_Chi_Minh ⇒ "hôm qua" = 2026-10-10
const OA = { metric: "sales.summary", field: "net", compare_to: "previous_period", drop_pct: 20, kind: "analysis@1", max_per_day: 1 };

let dataDir: string;
let intake: typeof import("../scheduler/site-job-intake.js");
let store: typeof import("../scheduler/scheduled-job-store.js");
let channelTurn: typeof import("../agent/channel-turn.js");
let accounts: typeof import("../config/account-store.js");
let database: typeof import("../conversation/database.js");
let aw: typeof import("./anomaly-watch.js");

function letter(job: Json = {}): ChannelJobUpsertInbound {
  const base = structuredClone(fx("channel-inbound.job-upsert.workflow").request) as Json;
  return channelTurn.channelJobUpsertInboundSchema.parse({ ...base, job: { ...base.job, ...job } });
}

const salesResult = (pct: number | null): HubMcpResult => ({
  ok: true,
  result: { structuredContent: { success: true, data: { as_of: "x", summary: { net: 8000 }, compare: { from: "2026-10-09", to: "2026-10-09" }, delta: { net: { abs: -2000, pct } } } } },
});

async function setModes(modes: string[]): Promise<void> {
  await accounts.updateAccount(NUM, {
    ownerUserId: OWNER_UID,
    ownerAgent: { enabled: true, principal: { userHash: OWNER, modes, uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } as never,
  });
}

function deps(over: Json = {}) {
  const calls: Json[] = [];
  const created: Json[] = [];
  const d = {
    callTool: async (scope: Json, name: string, args: Json) => {
      calls.push({ scope, name, args });
      return salesResult(-35);
    },
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B5 — một cổng (harness-breaker) thay 4 seam cũ
    gate: async () => ({ ok: true, quota: { used: 0, limit: 10, left: 10 }, cost_today_usd: 0 }),
    countScenario: async () => 0,
    create: async (input: Json) => {
      created.push(input);
      return { jobId: "hj_1", ...input } as never;
    },
    dispatch: () => true,
    ...over,
  };
  return { d: d as never, calls, created };
}

before(async () => {
  dataDir = setupTestEnv();
  intake = await import("../scheduler/site-job-intake.js");
  store = await import("../scheduler/scheduled-job-store.js");
  channelTurn = await import("../agent/channel-turn.js");
  accounts = await import("../config/account-store.js");
  database = await import("../conversation/database.js");
  aw = await import("./anomaly-watch.js");
  await accounts.createAccount({ id: NUM, label: NUM, tenantId: KEY });
  await setModes(["notebook", "sales", "deep_analysis"]);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("on_anomaly: thư job_upsert ⇒ dòng neo", () => {
  it("schema nhận khối hợp lệ, điền mặc định; khối không đi kèm workflow_id bị từ chối", () => {
    const l = letter({ on_anomaly: { metric: "sales.summary" } });
    assert.deepEqual(l.job.on_anomaly, OA);
    const base = structuredClone(fx("channel-inbound.job-upsert.workflow").request) as Json;
    const noWf = { ...base.job, on_anomaly: OA };
    delete noWf.workflow_id;
    delete noWf.publish_scenario;
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: noWf }).success, false);
    assert.equal(channelTurn.channelJobUpsertInboundSchema.safeParse({ ...base, job: { ...base.job, on_anomaly: { metric: "DROP TABLE" } } }).success, false);
  });

  it("intake lưu khối vào scheduled_jobs.on_anomaly và đọc lại đã parse", async () => {
    const ack = await intake.bizcityIntakeSiteJob(letter({ number_ref: NUM, on_anomaly: OA }), KEY, { now: NOW, isRunning: () => false, minIntervalMinutes: 30 } as never);
    if (!ack.ok) assert.fail(JSON.stringify(ack));
    const job = (await store.getJobUnscoped(ack.job_id!))!;
    assert.deepEqual(job.onAnomaly, OA);
    const ack2 = await intake.bizcityIntakeSiteJob(letter({ number_ref: NUM, rev: (letter().job.rev ?? 1) + 1 }), KEY, { now: NOW, isRunning: () => false, minIntervalMinutes: 30 } as never);
    if (!ack2.ok) assert.fail(JSON.stringify(ack2));
    assert.equal((await store.getJobUnscoped(ack2.job_id!))!.onAnomaly, null, "kịch bản bỏ điều kiện ⇒ cột về null");
  });
});

describe("on_anomaly: kiểm sau lượt chủ (bizcityCheckAnomaly)", () => {
  const job = { id: "job_anom_1", onAnomaly: OA as never };
  const acc = async () => (await accounts.getAccount(NUM))!;

  it("hàm thuần: ngày hôm qua theo múi giờ, khoá, đọc delta, câu giao việc qua được phạm vi", () => {
    assert.equal(aw.yesterdayOf(NOW, "Asia/Ho_Chi_Minh"), "2026-10-10");
    assert.equal(aw.yesterdayOf(new Date("2026-10-11T18:00:00Z"), "Asia/Ho_Chi_Minh"), "2026-10-11", "01:00 ngày 12 giờ VN ⇒ hôm qua là 11");
    assert.equal(aw.anomalyKey(job, "2026-10-10"), "anomaly:job_anom_1:2026-10-10");
    assert.equal(aw.deltaPctOf((salesResult(-35) as Json).result, "net"), -35);
    assert.equal(aw.deltaPctOf((salesResult(null) as Json).result, "net"), null);
    assert.equal(aw.deltaPctOf({ data: { delta: { net: { pct: -5 } } } }, "net"), -5, "data trần cũng đọc được");
    const goal = aw.anomalyGoal(OA as never, "2026-10-10", -35.04);
    assert.match(goal, /giảm 35% so với ngày trước đó/);
  });

  it("sụt quá ngưỡng ⇒ đọc chỉ số đúng ngày + compare_to, mở MỘT việc harness deliver zalo với case_id = khoá", async () => {
    const { d, calls, created } = deps();
    const r = await aw.bizcityCheckAnomaly(job, await acc(), { uid: OWNER_UID }, "Asia/Ho_Chi_Minh", NOW, d);
    assert.deepEqual(r, { fired: true, jobId: "hj_1", pct: -35 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.name, "sales.summary");
    assert.deepEqual(calls[0]!.args, { from: "2026-10-10", to: "2026-10-10", compare_to: "previous_period" });
    assert.equal(calls[0]!.scope.principalHash, OWNER);
    assert.equal(calls[0]!.scope.keyId, KEY);
    assert.equal(created[0]!.caseId, "anomaly:job_anom_1:2026-10-10");
    assert.equal(created[0]!.deliver, "zalo");
    assert.equal(created[0]!.kind, "analysis@1");
    assert.equal(created[0]!.ladder, "3");
  });

  it("trong ngưỡng / không có số / đọc lỗi ⇒ không mở việc", async () => {
    for (const [res, reason] of [[salesResult(-10), "within_threshold"], [salesResult(null), "no_delta"], [{ ok: false, kind: "site", status: 403, code: "MCP_SCOPE_DENIED", message: "x" }, "metric_error"]] as const) {
      const { d, created } = deps({ callTool: async () => res });
      const r = await aw.bizcityCheckAnomaly(job, await acc(), { uid: OWNER_UID }, "Asia/Ho_Chi_Minh", NOW, d);
      assert.equal(r.fired, false);
      if (!r.fired) assert.equal(r.reason, reason);
      assert.equal(created.length, 0);
    }
  });

  it("cổng trước khi đọc số: trần kịch bản/ngày, việc đang chạy, tạm dừng, harness tắt ⇒ không gọi site", async () => {
    const shut = (code: string) => ({ gate: async () => ({ ok: false, code, message: "m", hint: "h", until: null, quota: { used: 0, limit: 10, left: 10 } }) });
    const cases: [Json, string][] = [
      [{ countScenario: async () => 1 }, "scenario_cap"],
      ...(["day_cap", "busy", "paused", "harness_off", "ops_paused", "queue_full", "cost_cap"].map((c) => [shut(c), c]) as [Json, string][]),
    ];
    for (const [over, reason] of cases) {
      const { d, calls } = deps(over);
      const r = await aw.bizcityCheckAnomaly(job, await acc(), { uid: OWNER_UID }, "Asia/Ho_Chi_Minh", NOW, d);
      assert.equal(r.fired, false);
      if (!r.fired) assert.equal(r.reason, reason);
      assert.equal(calls.length, 0, reason);
    }
  });

  it("chỉ chủ có mode deep_analysis (Q101-4); người khác / không khai ⇒ không làm gì", async () => {
    const { d, calls } = deps();
    const r1 = await aw.bizcityCheckAnomaly(job, await acc(), { uid: "uid-stranger" }, "Asia/Ho_Chi_Minh", NOW, d);
    assert.equal(r1.fired, false);
    if (!r1.fired) assert.equal(r1.reason, "not_owner");
    assert.deepEqual(await aw.bizcityCheckAnomaly({ id: "x", onAnomaly: null }, await acc(), { uid: OWNER_UID }, "UTC", NOW, d), { fired: false, reason: "no_condition" });
    await setModes(["notebook", "sales"]);
    const r2 = await aw.bizcityCheckAnomaly(job, await acc(), { uid: OWNER_UID }, "Asia/Ho_Chi_Minh", NOW, d);
    assert.equal(r2.fired, false);
    if (!r2.fired) assert.equal(r2.reason, "mode_denied");
    assert.equal(calls.length, 0);
    await setModes(["notebook", "sales", "deep_analysis"]);
  });

  it("không bao giờ ném: seam ném ⇒ reason error", async () => {
    const { d } = deps({ callTool: async () => { throw new Error("boom"); } });
    const r = await aw.bizcityCheckAnomaly(job, await acc(), { uid: OWNER_UID }, "Asia/Ho_Chi_Minh", NOW, d);
    assert.deepEqual(r, { fired: false, reason: "error" });
  });
});
