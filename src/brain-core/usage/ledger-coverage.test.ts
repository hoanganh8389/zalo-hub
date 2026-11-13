/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B31 (T107-51) — hai lời gọi cùng turnId + bước 0 ⇒ CẢ HAI có hàng sổ
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, createTenantAccount, type WpTestContext } from "../../wp-surface/wp-test-harness.js";
import { nextCallSeq, usageRequestId } from "./usage-event.js";

let ctx: WpTestContext;
let acc = "";
let record: typeof import("./record.js");
let db: typeof import("../../db/index.js");

before(async () => {
  ctx = await bootWpTest();
  record = await import("./record.js");
  db = await import("../../db/index.js");
  acc = await createTenantAccount(ctx.app, 321, "Số B31");
});
after(async () => {
  await ctx.close();
});

const rows = (turn: string) => db.getDb().all<{ ref_request_id: string; prompt_tokens: number }>("SELECT ref_request_id, prompt_tokens FROM token_ledger WHERE tenant_id = 321 AND turn_id = ? ORDER BY seq", [turn]);
const u = (n: number) => ({ prompt_tokens: n, completion_tokens: 1, cost_usd: 0.001 });

describe("S107-B31: request_id không va chạm giữa lượt chính và lời gọi phụ", () => {
  it("khoá lượt chính giữ nguyên định dạng cũ (khớp fixture usage-batch.v12)", () => {
    assert.equal(usageRequestId(123, "100123", 5521, 0), "zh-123-100123-5521-0");
    assert.equal(usageRequestId(123, "100123", 5521, 0, "llm"), "zh-123-100123-5521-0");
    assert.equal(usageRequestId(123, "100123", 5521, 0, "vision", 2), "zh-123-100123-5521-0-vision-2");
  });

  it("lượt chính bước 0 + read_image bước 0 cùng turnId ⇒ cả hai có hàng sổ; gọi lại y hệt ⇒ vẫn idempotent", async () => {
    await record.recordLlmUsage({ tenantId: 321, accountId: acc, turnId: 9001, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: u(100), latencyMs: 1 });
    await record.recordSideCallUsage({ tenantId: 321, accountId: acc, turnId: 9001, purpose: "vision", model: "v", usage: u(50), startedAt: Date.now(), callSeq: 1 });
    await record.recordSideCallUsage({ tenantId: 321, accountId: acc, turnId: 9001, purpose: "vision", model: "v", usage: u(50), startedAt: Date.now(), callSeq: 1 }); // retry y hệt
    const r = await rows("9001");
    assert.equal(r.length, 2, JSON.stringify(r));
    assert.deepEqual(r.map((x) => x.ref_request_id), [usageRequestId(321, acc, 9001, 0), usageRequestId(321, acc, 9001, 0, "vision", 1)]);
  });

  it("hai lời gọi vision KHÁC nhau cùng lượt (không truyền callSeq) ⇒ hai hàng", async () => {
    for (let n = 0; n < 2; n++) await record.recordSideCallUsage({ tenantId: 321, accountId: acc, turnId: 9002, purpose: "vision", model: "v", usage: u(10), startedAt: Date.now() });
    assert.equal((await rows("9002")).length, 2);
  });

  it("bộ đếm tăng đơn điệu theo (lượt, loại)", () => {
    const a = nextCallSeq(1, "x", 1, "k");
    assert.equal(nextCallSeq(1, "x", 1, "k"), a + 1);
    assert.equal(nextCallSeq(1, "x", 1, "other"), 1);
  });
});

// [2026-10-13 08:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34/B35 — tenant 0 vào sổ (không event Hub); đệm giá nguội không chặn ghi sổ, đệm ấm ⇒ price_table
describe("S107-B34/B35: tenant 0 + định giá", () => {
  it("tenant 0 (side call tóm tắt) có hàng sổ, không có event Hub", async () => {
    const accZero = "acc-owner-zero";
    await record.recordSideCallUsage({ tenantId: 0, accountId: accZero, purpose: "summary", model: "m", usage: { prompt_tokens: 20, completion_tokens: 5, cost_usd: 0.0003 }, startedAt: Date.now() });
    const r = await db.getDb().all<{ tenant_id: number; cost_source: string }>("SELECT tenant_id, cost_source FROM token_ledger WHERE tenant_id = 0 AND account_id = ?", [accZero]);
    assert.equal(r.length, 1);
    assert.equal(r[0]!.cost_source, "provider");
    const outbox = await import("../../hub-sink/outbox-store.js");
    const due = await outbox.listDueOutbox(new Date(Date.now() + 60_000).toISOString(), 500);
    assert.ok(!due.some((d) => (d.payload as unknown as { key_id?: number }).key_id === 0), "tenant 0 không bao giờ lên Hub");
  });

  it("đệm giá nguội + cấu hình không phải OpenRouter ⇒ ghi ngay với cost_source none (không treo); đệm ấm ⇒ price_table", async () => {
    const cat = await import("../platform/models-catalog.js");
    cat.resetModelsCatalog();
    const t0 = Date.now();
    await record.recordLlmUsage({ tenantId: 0, accountId: "acc-owner-zero", turnId: 41, purpose: "bot_zalo", provider: "openrouter", model: "vendor/m1", usage: { prompt_tokens: 1000, completion_tokens: 100 }, latencyMs: 1 });
    assert.ok(Date.now() - t0 < 5000, "không treo chờ đệm");
    cat.setModelsCatalogForTest([{ id: "vendor/m2", name: "m2", context_length: null, input_modalities: [], output_modalities: [], prompt_usd_per_mtok: 1, completion_usd_per_mtok: 2, supports_tools: true, supports_reasoning: false }]);
    await record.recordLlmUsage({ tenantId: 0, accountId: "acc-owner-zero", turnId: 42, purpose: "bot_zalo", provider: "openrouter", model: "vendor/m2", usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 }, latencyMs: 1 });
    const rows = await db.getDb().all<{ turn_id: string; cost_source: string; cost_e8: number }>("SELECT turn_id, cost_source, cost_e8 FROM token_ledger WHERE tenant_id = 0 AND turn_id IN ('41','42') ORDER BY turn_id");
    assert.deepEqual(rows.map((x) => x.cost_source), ["none", "price_table"]);
    assert.equal(Number(rows[1]!.cost_e8), 3 * 1e8, "1M×$1 + 1M×$2");
    cat.resetModelsCatalog();
  });
});
