/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 05:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — rollup đọc sổ cái thật (SQLite test) + gửi giả: một gói, không gửi lại khi số không đổi, lùi khi Hub chưa có route
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

type Json = Record<string, unknown>;

let dataDir: string;
let identity: typeof import("../ledger/usage-identity.js");
let policy: typeof import("../ledger/token-policy.js");
let record: typeof import("../usage/record.js");
let toolUsage: typeof import("../usage/tool-usage.js");
let act: typeof import("./record-activity.js");
let roll: typeof import("./activity-rollup.js");
let dayLib: typeof import("./activity-day.js");
let zone: typeof import("../../shared/zone-time.js");
let tuning: typeof import("../../config/runtime-tuning-settings.js");
let db: typeof import("../../db/index.js");
let registry: typeof import("../../tenant/tenant-registry.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  identity = await import("../ledger/usage-identity.js");
  policy = await import("../ledger/token-policy.js");
  record = await import("../usage/record.js");
  toolUsage = await import("../usage/tool-usage.js");
  act = await import("./record-activity.js");
  roll = await import("./activity-rollup.js");
  dayLib = await import("./activity-day.js");
  zone = await import("../../shared/zone-time.js");
  tuning = await import("../../config/runtime-tuning-settings.js");
  db = await import("../../db/index.js");
  registry = await import("../../tenant/tenant-registry.js");
  database = await import("../../conversation/database.js");
  for (const t of [41, 42, 43]) registry.setTenantOf(`acc-${t}`, t);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => policy.clearPolicyCache());

type Sent = { url: string; body: Json; headers: Record<string, string> };
const fakeFetch = (status: number, sink: Sent[], answer: Json = { ok: true }): typeof fetch =>
  (async (url: string, init: RequestInit) => {
    sink.push({ url: String(url), body: JSON.parse(String(init.body)) as Json, headers: init.headers as Record<string, string> });
    return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

const cust = (t: number, contact: string, kind?: "group" | "direct") =>
  identity.identityOfTurn({ platform: "zalo_personal", channelRef: `zp:acc-${t}`, threadId: kind === "group" ? "g-1" : "t-1", role: "customer", userHash: "", contactPlatformRef: contact, surface: "zalo", ...(kind ? { threadKind: kind } : {}) });

async function reply(t: number, turnId: number, contact: string, kind?: "group" | "direct") {
  await identity.withUsageScope(async () => {
    identity.setUsageIdentity(cust(t, contact, kind));
    await act.recordReplyActivity({ tenantId: t, accountId: `acc-${t}`, turnId, code: "reply_delivered", threadKind: kind });
  });
}

const today = (): string => zone.todayKey(tuning.botTimeZone(), new Date());

describe("computeActivityDay: đọc sổ cái thật", () => {
  it("đếm khách / lượt / nhóm / việc / kênh từ các hàng đã ghi; số khác không lẫn", async () => {
    await reply(41, 1, "h:aaaaaaaaaaaaaaaa");
    await reply(41, 2, "h:aaaaaaaaaaaaaaaa");
    await reply(41, 3, "h:bbbbbbbbbbbbbbbb", "group");
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(cust(41, "h:aaaaaaaaaaaaaaaa"));
      await toolUsage.recordToolUsage({ tenantId: 41, accountId: "acc-41", threadId: "t-1", turnId: 2, callId: "1", tool: "schedule_task", provider: "cell", unit: "call", units: 1, providerCostUsd: null, latencyMs: 1, ok: true });
    });
    await reply(42, 1, "h:cccccccccccccccc"); // số khác

    const d = await roll.computeActivityDay(41, "acc-41", today());
    assert.ok(d);
    assert.equal(d.events.customers, 2);
    assert.equal(d.events.replies, 3);
    assert.equal(d.events.groups_active, 1);
    assert.equal(d.events.tasks, 1);
    assert.deepEqual(d.events.tasks_by_label, { "nhắc việc": 1 });
    assert.equal(d.measured, true);
    assert.equal(d.streak_days, 1);
    assert.equal(d.events.by_channel[0]!.label, "Zalo");
    assert.ok(d.ledger_to_seq >= 4);
    assert.equal(d.ledger_row_ref.length, 8);
    const other = await roll.computeActivityDay(42, "acc-42", today());
    assert.equal(other!.events.customers, 1, "số 42 không thấy khách của số 41");
  });

  it("khách mới: khách đã có lượt giao trước ngày xét không tính là mới", async () => {
    await reply(43, 1, "h:dddddddddddddddd");
    const tz = tuning.botTimeZone();
    const tomorrow = roll.nextDay(today());
    const dTomorrow = await roll.computeActivityDay(43, "acc-43", tomorrow, new Date(), tz);
    assert.equal(dTomorrow!.events.customers, 0, "ngày mai chưa có lượt");
    const dToday = await roll.computeActivityDay(43, "acc-43", today());
    assert.equal(dToday!.events.customers_new, 1);
  });

  it("khách cũ (đã có lượt giao hôm qua) quay lại hôm nay: là khách, KHÔNG là khách mới; chuỗi ngày = 2", async () => {
    const yesterday = new Date(Date.now() - 24 * 3_600_000);
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(cust(42, "h:9999999999999999"));
      await act.recordReplyActivity({ tenantId: 42, accountId: "acc-42", turnId: 500, code: "reply_delivered", at: yesterday });
      await act.recordReplyActivity({ tenantId: 42, accountId: "acc-42", turnId: 501, code: "reply_delivered" });
    });
    const d = await roll.computeActivityDay(42, "acc-42", today());
    // acc-42 đã có khách "cccc…" mới tinh hôm nay (test đầu) + khách cũ "9999…"
    assert.equal(d!.events.customers, 2);
    assert.equal(d!.events.customers_new, 1, "chỉ khách cccc… là mới");
    assert.equal(d!.streak_days, 2);
    const y = await roll.computeActivityDay(42, "acc-42", roll.prevDay(today()));
    assert.equal(y!.events.customers, 1);
    assert.equal(y!.events.customers_new, 1, "hôm qua khách 9999… là lần đầu");
  });

  it("số không có hàng sổ nào ⇒ null (không có gì để nói)", async () => {
    assert.equal(await roll.computeActivityDay(41, "acc-khong-co", today()), null);
  });

  it("ngày trước hàng activity đầu tiên ⇒ measured=false (không in 0 như số thật)", async () => {
    const d = await roll.computeActivityDay(41, "acc-41", "2020-01-01");
    assert.equal(d!.measured, false);
  });
});

describe("syncActivityDay: gửi cell → Hub", () => {
  it("gửi MỘT gói đúng khuôn: contract, khoá, idempotency có băm, không có trường tiền/token", async () => {
    const sink: Sent[] = [];
    const r = await roll.syncActivityDay(41, "acc-41", today(), { fetch: fakeFetch(200, sink), baseUrl: "https://hub.test", cellSecret: "s" });
    assert.equal(r, "sent");
    assert.equal(sink.length, 1);
    const s = sink[0]!;
    assert.equal(s.url, "https://hub.test/zalo-hub/activity-day");
    assert.equal(s.headers.authorization, "Bearer s");
    assert.equal(s.body.contract, "activity-day@1.1");
    assert.equal(s.body.key_id, 41);
    assert.equal(s.body.account_id, "acc-41");
    assert.equal(s.body.auth_account_id, "acc-41");
    assert.match(String(s.body.idempotency_key), new RegExp(`^ad:41:acc-41:${today()}:[0-9a-f]{12}$`));
    assert.doesNotThrow(() => dayLib.assertNoMoneyKeys(s.body));
    assert.ok(!JSON.stringify(s.body).includes("h:aaaaaaaa"), "không có contact_ref trong gói");
  });

  it("số không đổi ⇒ không gửi lại; có hàng mới ⇒ gửi lại với băm khác", async () => {
    const sink: Sent[] = [];
    const deps = { fetch: fakeFetch(200, sink), baseUrl: "https://hub.test", cellSecret: "s" };
    assert.equal(await roll.syncActivityDay(41, "acc-41", today(), deps), "unchanged");
    assert.equal(sink.length, 0);
    await reply(41, 99, "h:eeeeeeeeeeeeeeee");
    assert.equal(await roll.syncActivityDay(41, "acc-41", today(), deps), "sent");
    assert.equal(sink.length, 1);
    assert.equal((sink[0]!.body.events as Json).customers, 3);
  });

  it("Hub/site chưa có route (404) ⇒ no_route, lùi dần, KHÔNG gửi lại trước hạn; có route rồi thì gửi", async () => {
    await reply(42, 7, "h:ffffffffffffffff");
    const sink: Sent[] = [];
    const now = new Date();
    assert.equal(await roll.syncActivityDay(42, "acc-42", today(), { fetch: fakeFetch(404, sink, { code: "rest_no_route" }), baseUrl: "https://hub.test", cellSecret: "s", now }), "failed");
    const st = await db.getDb().get<Json>("SELECT state, attempts, next_at FROM activity_day_sent WHERE tenant_id = 42 AND account_id = 'acc-42' AND day = ?", [today()]);
    assert.equal(st!.state, "no_route");
    assert.equal(Number(st!.attempts), 1);
    assert.ok(String(st!.next_at) > now.toISOString());
    assert.equal(await roll.syncActivityDay(42, "acc-42", today(), { fetch: fakeFetch(200, sink), baseUrl: "https://hub.test", cellSecret: "s", now }), "wait");
    assert.equal(sink.length, 1, "chưa đến hạn thử lại ⇒ không gọi mạng");
    const later = new Date(now.getTime() + 24 * 3_600_000);
    assert.equal(await roll.syncActivityDay(42, "acc-42", today(), { fetch: fakeFetch(200, sink), baseUrl: "https://hub.test", cellSecret: "s", now: later }), "sent");
    const ok = await db.getDb().get<Json>("SELECT state, attempts FROM activity_day_sent WHERE tenant_id = 42 AND account_id = 'acc-42' AND day = ?", [today()]);
    assert.equal(ok!.state, "ok");
    assert.equal(Number(ok!.attempts), 0);
  });

  it("lỗi mạng ⇒ backoff, không ném", async () => {
    await reply(43, 8, "h:1111111111111111");
    const boom = (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
    assert.equal(await roll.syncActivityDay(43, "acc-43", today(), { fetch: boom, baseUrl: "https://hub.test", cellSecret: "s" }), "failed");
    const st = await db.getDb().get<Json>("SELECT state, last_error FROM activity_day_sent WHERE tenant_id = 43 AND account_id = 'acc-43' AND day = ?", [today()]);
    assert.equal(st!.state, "backoff");
    assert.match(String(st!.last_error), /ECONNRESET/);
  });

  it("không có CELL_SECRET ⇒ skipped, không gọi mạng", async () => {
    const sink: Sent[] = [];
    assert.equal(await roll.syncActivityDay(41, "acc-41", today(), { fetch: fakeFetch(200, sink), cellSecret: "" }), "skipped");
    assert.equal(sink.length, 0);
  });
});

describe("W9: job_outcomes (token của lượt chỉ ở cell) + điểm hiệu quả", () => {
  it("T112-J1 thật: lượt vừa trả lời vừa tạo ảnh ⇒ một dòng job_outcomes, token = Σ hàng sổ của lượt, điểm 1 + 3; gói có điểm, KHÔNG có token", async () => {
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(cust(41, "h:jjjjjjjjjjjjjjjj"));
      await record.recordLlmUsage({ tenantId: 41, accountId: "acc-41", turnId: 6100, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.001, prompt_tokens: 1000, completion_tokens: 200 } as never, latencyMs: 1 });
      await toolUsage.recordToolUsage({ tenantId: 41, accountId: "acc-41", threadId: "t-1", turnId: 6100, callId: "1", tool: "create_image", provider: "cell", unit: "image", units: 1, providerCostUsd: null, latencyMs: 1, ok: true });
      await act.recordReplyActivity({ tenantId: 41, accountId: "acc-41", turnId: 6100, code: "reply_delivered" });
    });
    const d = await roll.computeActivityDay(41, "acc-41", today());
    assert.ok(d);
    const job = await db.getDb().get<Json>("SELECT status, outcomes, points, billed_tokens, ledger_seq_max, points_rev FROM job_outcomes WHERE tenant_id = 41 AND account_id = 'acc-41' AND turn_id = '6100'");
    assert.ok(job);
    assert.equal(job.status, "done");
    assert.deepEqual(JSON.parse(String(job.outcomes)), ["reply", "task:ảnh"]);
    assert.equal(Number(job.points), 4);
    assert.equal(Number(job.billed_tokens), 1200, "token của lượt = Σ billed_tokens các hàng cùng turn_id (markup 0 trong test)");
    assert.ok(Number(job.ledger_seq_max) > 0);
    assert.equal(job.points_rev, "job-points@1:2026-10-17");
    assert.ok(d.points >= 4);
    assert.ok(d.jobs_done >= 1);
    const body = roll.buildActivityDayBody(41, "acc-41", "acc-41", d);
    assert.ok(!JSON.stringify(body).includes("1200"), "token của việc không đi vào gói");
    assert.ok(!("billed_tokens" in (body as unknown as Json)));
  });

  it("recompute ghi đè, không nhân đôi dòng; hiệu quả null khi dưới 20 việc", async () => {
    const d1 = await roll.computeActivityDay(41, "acc-41", today());
    await roll.computeActivityDay(41, "acc-41", today());
    const n = await db.getDb().get<Json>("SELECT COUNT(*) AS n FROM job_outcomes WHERE tenant_id = 41 AND account_id = 'acc-41' AND turn_id = '6100'");
    assert.equal(Number(n!.n), 1);
    assert.equal(d1!.efficiency_score, null);
  });

  it("T112-J6 thật: ≥ 20 việc xong ⇒ có điểm hiệu quả trong 0–20; một số duy nhất đủ việc ⇒ bằng trung vị của chính nó ⇒ 10", async () => {
    const { resetCellMedianCache } = await import("./job-outcomes.js");
    for (let i = 0; i < 24; i++) {
      await identity.withUsageScope(async () => {
        identity.setUsageIdentity(cust(43, `h:eeeeeeeeeeeeee${String(i).padStart(2, "0")}`));
        await record.recordLlmUsage({ tenantId: 43, accountId: "acc-43", turnId: 7000 + i, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.001, prompt_tokens: 500, completion_tokens: 100 } as never, latencyMs: 1 });
        await act.recordReplyActivity({ tenantId: 43, accountId: "acc-43", turnId: 7000 + i, code: "reply_delivered" });
      });
    }
    resetCellMedianCache();
    const d = await roll.computeActivityDay(43, "acc-43", today());
    assert.ok(d!.jobs_done >= 20);
    assert.ok(d!.efficiency_score !== null && d!.efficiency_score >= 0 && d!.efficiency_score <= 20);
  });
});

describe("hợp đồng: khuôn gói khớp fixture s112/activity-day.v1.json", () => {
  it("cùng bộ khoá (top, events, từng kênh, gauges) và không khoá cấm", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const checksum = await import("../../../contracts/checksum.js");
    const fx = JSON.parse(fs.readFileSync(path.join(checksum.s112Dir(), "activity-day.v1.json"), "utf8")) as { request: { body: Json }; required_top_keys: string[]; required_event_keys: string[] };
    const d = await roll.computeActivityDay(41, "acc-41", today());
    const body = roll.buildActivityDayBody(41, "acc-41", "acc-41", d!) as unknown as Json;
    assert.deepEqual(Object.keys(body).sort(), [...fx.required_top_keys].sort());
    assert.deepEqual(Object.keys(body.events as Json).sort(), [...fx.required_event_keys].sort());
    const sampleChannel = ((fx.request.body.events as Json).by_channel as Json[])[0]!;
    assert.deepEqual(Object.keys(((body.events as Json).by_channel as Json[])[0]!).sort(), Object.keys(sampleChannel).sort());
    assert.deepEqual(Object.keys(body.gauges as Json).sort(), Object.keys(fx.request.body.gauges as Json).sort());
    assert.doesNotThrow(() => dayLib.assertNoMoneyKeys(fx.request.body), "chính fixture mẫu cũng không chứa khoá cấm");
  });
});

describe("activityRollupTick: quét mọi số có hàng sổ gần đây", () => {
  it("gửi hôm nay + hôm qua cho mỗi số; tenant 0 không bao giờ gửi", async () => {
    await record.recordLlmUsage({ tenantId: 0, accountId: "acc-0", turnId: 1, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.01, prompt_tokens: 1, completion_tokens: 1 } as never, latencyMs: 1 });
    const sink: Sent[] = [];
    const n = await roll.activityRollupTick({ fetch: fakeFetch(200, sink), baseUrl: "https://hub.test", cellSecret: "s" });
    assert.ok(n >= 1);
    assert.ok(sink.every((s) => Number(s.body.key_id) > 0), "không có tenant 0");
    const days = new Set(sink.map((s) => s.body.day));
    assert.ok([...days].every((d) => d === today() || d === roll.prevDay(today())));
  });
});
