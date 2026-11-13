import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { s85Body } from "../s85-fixture.js";

let dataDir: string;
let toolUsage: typeof import("./tool-usage.js");
let outbox: typeof import("../../hub-sink/outbox-store.js");
let db: typeof import("../../db/index.js");
let tenantRegistry: typeof import("../../tenant/tenant-registry.js");
let counters: typeof import("./counters.js");
let spend: typeof import("../entitlement/spend-counter.js");
let database: typeof import("../../conversation/database.js");

const TENANT = 123;
const ACC = "acc-tool-usage";

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  toolUsage = await import("./tool-usage.js");
  outbox = await import("../../hub-sink/outbox-store.js");
  db = await import("../../db/index.js");
  tenantRegistry = await import("../../tenant/tenant-registry.js");
  counters = await import("./counters.js");
  spend = await import("../entitlement/spend-counter.js");
  database = await import("../../conversation/database.js");
  tenantRegistry.setTenantOf(ACC, TENANT);
  tenantRegistry.setTenantOf("acc-cell-owner", 0);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  counters.resetUnitsCache();
  spend.resetSpendCounters();
});

async function toolUsageRows(): Promise<Record<string, unknown>[]> {
  return db.getDb().all("SELECT * FROM tool_usage ORDER BY id");
}

describe("recordToolUsage (Z4.2)", () => {
  it("tenant 123 ⇒ 1 dòng DB + 1 event outbox, KHÔNG có thread_id", async () => {
    await toolUsage.recordToolUsage({
      tenantId: TENANT,
      accountId: ACC,
      threadId: "t-8123456789",
      turnId: 5521,
      callId: "call-a1",
      tool: "create_image",
      provider: "openrouter",
      model: "google/gemini-2.5-flash-image",
      unit: "image",
      units: 1,
      providerCostUsd: 0.039,
      latencyMs: 61200,
      ok: true,
    });

    const rows = await toolUsageRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.tenant_id, TENANT);
    assert.equal(rows[0]!.thread_id, "t-8123456789", "cell tự giữ thread_id - đây KHÔNG phải hạn chế, chỉ event Hub mới cấm");
    assert.equal(rows[0]!.tool, "create_image");
    assert.equal(rows[0]!.units, 1);

    const due = await outbox.listDueOutbox(new Date(Date.now() + 60_000).toISOString());
    const events = due.filter((r) => r.event === "tool_usage");
    assert.equal(events.length, 1);
    const payload = events[0]!.payload as Record<string, unknown>;
    assert.equal(payload.type, "tool_usage");
    assert.equal(payload.tool, "create_image");
    assert.equal(payload.unit, "image");
    assert.equal(payload.provider_cost_usd, 0.039);
    assert.ok(!("thread_id" in payload), "event Hub KHÔNG được kèm thread_id (R-B2B2C)");
    assert.ok(!("message_text" in payload) && !("text" in payload), "event Hub không kèm nội dung tin");

    // Khớp bộ khoá với fixture C85-2 (Z0) - bỏ khoá nội bộ `event` (không lên wire) và số thời gian
    // [2026-10-13 02:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B7 — 1.2 chỉ THÊM `tool_kind` + `ledger_seq` (fixture s107/usage-batch.v12.json)
    const fixtureEvent = (s85Body<{ events: Record<string, unknown>[] }>("usage-batch.mixed").events as Record<string, unknown>[]).find((e) => e.type === "tool_usage")!;
    const wireKeys = Object.keys(payload).filter((k) => k !== "event").sort();
    assert.deepEqual(wireKeys, [...Object.keys(fixtureEvent), "tool_kind", "ledger_seq", "platform", "channel_ref", "surface"].sort(), "hình dạng event tool_usage = C85-2 (Z0) + phần thêm 1.2");
  });

  it("tenant 0 (chủ cell) ⇒ 1 dòng DB, 0 event Hub", async () => {
    await toolUsage.recordToolUsage({
      tenantId: 0,
      accountId: "acc-cell-owner",
      callId: "call-b1",
      tool: "create_image",
      provider: "openrouter",
      unit: "image",
      units: 1,
      providerCostUsd: null,
      latencyMs: 500,
      ok: true,
    });
    const rows = await toolUsageRows();
    const own = rows.filter((r) => r.tenant_id === 0);
    assert.equal(own.length, 1);
    const due = await outbox.listDueOutbox(new Date(Date.now() + 60_000).toISOString());
    assert.equal(due.filter((r) => r.event === "tool_usage" && r.accountId === "acc-cell-owner").length, 0, "tenant 0 không sinh event Hub");
  });

  it("gọi lại cùng request_id (cùng tenant/account/turn/callId/tool) ⇒ không nhân đôi dòng DB lẫn event", async () => {
    const input = {
      tenantId: TENANT,
      accountId: ACC,
      turnId: 9001,
      callId: "call-dup",
      tool: "create_voice",
      provider: "openai-compatible",
      unit: "char" as const,
      units: 50,
      providerCostUsd: 0.001,
      latencyMs: 300,
      ok: true,
    };
    await toolUsage.recordToolUsage(input);
    await toolUsage.recordToolUsage(input);
    await toolUsage.recordToolUsage(input);

    const rows = (await toolUsageRows()).filter((r) => r.tool === "create_voice" && r.turn_id === 9001);
    assert.equal(rows.length, 1, "3 lần gọi cùng request_id chỉ 1 dòng");

    const due = await outbox.listDueOutbox(new Date(Date.now() + 60_000).toISOString());
    const matching = due.filter((r) => r.event === "tool_usage" && (r.payload as Record<string, unknown>).tool === "create_voice");
    assert.equal(matching.length, 1, "3 lần gọi cùng request_id chỉ 1 event");
  });

  it("lỗi (ok:false) vẫn ghi (units:0) để đếm tỉ lệ lỗi", async () => {
    await toolUsage.recordToolUsage({
      tenantId: TENANT,
      accountId: ACC,
      turnId: 9002,
      callId: "call-err",
      tool: "create_video",
      provider: "openrouter",
      unit: "second",
      units: 0,
      providerCostUsd: null,
      latencyMs: 4300,
      ok: false,
      errorCode: "provider_timeout",
    });
    const rows = (await toolUsageRows()).filter((r) => r.tool === "create_video");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.units, 0);
    assert.equal(rows[0]!.ok, 0);
    assert.equal(rows[0]!.error_code, "provider_timeout");
  });

  it("tenant > 0 + providerCostUsd biết ⇒ cộng vào spend-counter cục bộ (A2.5)", async () => {
    spend.resetSpend(TENANT, "2026-09-30T08:00:00Z");
    await toolUsage.recordToolUsage({
      tenantId: TENANT,
      accountId: ACC,
      turnId: 9003,
      callId: "call-spend",
      tool: "create_image",
      provider: "openrouter",
      unit: "image",
      units: 1,
      providerCostUsd: 0.05,
      latencyMs: 100,
      ok: true,
    });
    assert.equal(spend.spentSince(TENANT, "2026-09-30T08:00:00Z"), 0.05);
  });
});

describe("meterTool (Z4.2)", () => {
  const meta = {
    tenantId: TENANT,
    accountId: ACC,
    turnId: 9100,
    tool: "create_music",
    provider: "openrouter",
  };

  it("thành công ⇒ trả value, ghi units/providerCostUsd/ok:true", async () => {
    const value = await toolUsage.meterTool<{ ok: true }>(
      { ...meta, callId: "meter-ok", unit: "track" },
      async () => ({ value: { ok: true }, units: 1, providerCostUsd: 0.08, model: "google/lyria-3-pro-preview" }),
    );
    assert.deepEqual(value, { ok: true });
    const rows = (await toolUsageRows()).filter((r) => r.tool === "create_music" && r.turn_id === 9100);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.ok, 1);
    assert.equal(rows[0]!.units, 1);
    assert.equal(rows[0]!.provider_cost_usd, 0.08);
  });

  it("lỗi ⇒ ghi units:0/ok:false RỒI ném lại lỗi gốc cho caller", async () => {
    await assert.rejects(
      toolUsage.meterTool({ ...meta, callId: "meter-err", unit: "track" }, async () => {
        throw new Error("provider sập");
      }),
      /provider sập/,
    );
    const rows = (await toolUsageRows()).filter((r) => r.tool === "create_music" && r.turn_id === 9100 && r.error_code);
    assert.ok(rows.some((r) => r.units === 0 && r.ok === 0));
  });
});
