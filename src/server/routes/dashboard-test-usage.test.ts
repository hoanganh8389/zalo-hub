/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — nút thử trên dashboard ghi sổ cái tenant 0, nhãn dashboard_test (không bao giờ lên Hub)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

let ctx: WpTestContext;
let helper: typeof import("./dashboard-test-usage.js");
let db: typeof import("../../db/index.js");

before(async () => {
  ctx = await bootWpTest();
  helper = await import("./dashboard-test-usage.js");
  db = await import("../../db/index.js");
});
after(async () => {
  await ctx.close();
});

type Row = { entry_kind: string; surface: string; tool: string | null; is_error: number; real_tokens: number; cost_e8: number | null; tenant_id: number; account_id: string };
const rows = () => db.getDb().all<Row>("SELECT entry_kind, surface, tool, is_error, real_tokens, cost_e8, tenant_id, account_id FROM token_ledger WHERE tenant_id = 0 AND account_id = ? AND surface = 'dashboard_test' ORDER BY seq", [helper.DASHBOARD_TEST_ACCOUNT]);

describe("dashboard test routes ⇒ sổ cái tenant 0 (S107-B36)", () => {
  it("lời gọi LLM thử: hàng llm, surface dashboard_test, token + cost thật; lỗi ⇒ is_error", async () => {
    await helper.recordDashboardLlmTest({ kind: "provider", model: "vendor/m", steps: [{ providerMetadata: { brainCore: { cost_usd: 0.0004, prompt_tokens: 30, completion_tokens: 4, cached_tokens: 0, reasoning_tokens: 0 } } }], startedAt: Date.now() });
    await helper.recordDashboardLlmTest({ kind: "provider", model: "vendor/m", startedAt: Date.now(), err: new Error("502") });
    const r = (await rows()).filter((x) => x.entry_kind === "llm");
    assert.equal(r.length, 2);
    assert.deepEqual([r[0]!.real_tokens, Number(r[0]!.cost_e8), r[0]!.is_error], [34, 40_000, 0]);
    assert.equal(r[1]!.is_error, 1);
  });

  it("media thử: hàng tool dashboard_test_<loại>; lỗi vẫn ghi (units 0, is_error) và ném lại lỗi gốc", async () => {
    const v = await helper.meterDashboardTest("tts", { provider: "openai-compatible", model: "tts-1", unit: "char", units: 30 }, async () => "audio");
    assert.equal(v, "audio");
    await assert.rejects(helper.meterDashboardTest("music", { provider: "openrouter", model: "lyria", unit: "track", units: 1 }, async () => { throw new Error("hết quota"); }), /hết quota/);
    const t = (await rows()).filter((x) => x.entry_kind === "tool");
    assert.deepEqual(t.map((x) => [x.tool, x.is_error]), [["dashboard_test_tts", 0], ["dashboard_test_music", 1]]);
  });

  it("không có event nào lên Hub (tenant 0)", async () => {
    const outbox = await import("../../hub-sink/outbox-store.js");
    const due = await outbox.listDueOutbox(new Date(Date.now() + 60_000).toISOString(), 500);
    assert.equal(due.filter((d) => (d.payload as unknown as { key_id?: number }).key_id === 0).length, 0);
  });
});
