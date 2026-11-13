/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B4/B5/B6/B9/B11/B12/B14 — sổ cái token trên cell (R-TOKEN-LEDGER-CELL)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

type Json = Record<string, unknown>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;

let dataDir: string;
let math: typeof import("./ledger-math.js");
let policy: typeof import("./token-policy.js");
let identity: typeof import("./usage-identity.js");
let verify: typeof import("./verify-chain.js");
let record: typeof import("../usage/record.js");
let toolUsage: typeof import("../usage/tool-usage.js");
let outbox: typeof import("../../hub-sink/outbox-store.js");
let db: typeof import("../../db/index.js");
let registry: typeof import("../../tenant/tenant-registry.js");
let catalog: typeof import("../platform/models-catalog.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  math = await import("./ledger-math.js");
  policy = await import("./token-policy.js");
  identity = await import("./usage-identity.js");
  verify = await import("./verify-chain.js");
  record = await import("../usage/record.js");
  toolUsage = await import("../usage/tool-usage.js");
  outbox = await import("../../hub-sink/outbox-store.js");
  db = await import("../../db/index.js");
  registry = await import("../../tenant/tenant-registry.js");
  catalog = await import("../platform/models-catalog.js");
  database = await import("../../conversation/database.js");
  for (const t of [11, 12, 13, 14, 15, 16, 17, 18, 19]) registry.setTenantOf(`acc-${t}`, t);
  registry.setTenantOf("acc-0", 0);
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => policy.clearPolicyCache());

async function ledger(tenantId: number): Promise<Json[]> {
  return db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? ORDER BY seq", [tenantId]);
}

async function usageEvents(accountId: string): Promise<Json[]> {
  const due = await outbox.listDueOutbox(new Date(Date.now() + 3_600_000).toISOString(), 500);
  return due.filter((r) => r.accountId === accountId && (r.event === "llm_usage" || r.event === "tool_usage")).map((r) => r.payload as unknown as Json);
}

const llmCall = (tenantId: number, turnId: number | string, usage: Json | null, extra: Json = {}) =>
  record.recordLlmUsage({ tenantId, accountId: `acc-${tenantId}`, turnId, purpose: "bot_zalo", provider: "openrouter", model: "openai/gpt-4o-mini", usage: usage as never, latencyMs: 2100, ...extra });

describe("số học nguyên + băm (fixture s107/token-ledger.rows.json)", () => {
  it("tính lại đúng HAI băm của fixture - từ object hàng và từ cột DB", () => {
    const f = fx("token-ledger.rows") as { rows: { row: Json; prev_hash: string; row_hash: string }[] };
    assert.equal(f.rows[0]!.prev_hash, math.GENESIS_HASH);
    for (const r of f.rows) {
      assert.equal(math.rowHash(r.prev_hash, r.row), r.row_hash);
      // cùng hàng đi qua cột số nguyên của bảng ⇒ canonicalOf dựng lại đúng từng ký tự
      const row = r.row as Record<string, never>;
      const dbRow = {
        ...row,
        units_e4: Math.round(Number(row.units) * 1e4),
        markup_bp: Math.round(Number(row.markup_pct) * 100),
        usd_vnd_rate_c: row.usd_vnd_rate === null ? null : Math.round(Number(row.usd_vnd_rate) * 100),
        cost_e8: row.cost_usd === null ? null : Math.round(Number(row.cost_usd) * 1e8),
        revenue_e8: row.revenue_usd === null ? null : Math.round(Number(row.revenue_usd) * 1e8),
        prev_hash: r.prev_hash,
        row_hash: r.row_hash,
      } as unknown as Parameters<typeof math.canonicalOf>[0];
      assert.deepEqual(math.canonicalOf(dbRow), r.row);
      assert.equal(math.rowHash(r.prev_hash, math.canonicalOf(dbRow)), r.row_hash);
    }
    assert.equal(f.rows[1]!.prev_hash, f.rows[0]!.row_hash, "chuỗi: prev của hàng 2 = băm hàng 1");
  });

  it("billed theo phần, làm tròn lên bằng số nguyên: 100 × 1,1 = 110 (số thực cho 111); số của fixture", () => {
    assert.equal(math.billedPart(100, 3000), 130);
    assert.equal(math.billedPart(100, 1000), 110);
    assert.equal(Math.ceil(100 * 1.1), 111, "cái bẫy số thực mà lane BC nói (100 × 1.1 = 110.00000000000001)");
    assert.equal(math.billedPart(5230, 3000), 6799);
    assert.equal(math.billedPart(180, 3000), 234);
    assert.equal(math.billedPart(1, 1), 2);
    assert.equal(math.billedPart(0, 3000), 0);
    assert.equal(math.revenueE8(140000n, 3000), 182000n);
    assert.equal(math.fixed(182000n, 8), "0.00182000");
    assert.equal(math.fixed(-5n, 8), "-0.00000005");
    assert.equal(math.pctToBp(200.5), null);
  });
});

describe("mốc chính sách (B5 + B12)", () => {
  it("chỉ thêm; từ chối lùi ngày, pct ngoài 0…200, tỷ giá ≤ 0, scope account, trùng mốc; bấm hai lần trong 5 s", async () => {
    const t0 = new Date("2030-01-01T00:00:00.000Z");
    assert.equal((await policy.createPolicy({ scope: "global", markupPct: 201, usdVndRate: 26500 }, t0)).ok, false);
    assert.equal((await policy.createPolicy({ scope: "global", markupPct: 30, usdVndRate: 0 }, t0)).ok, false);
    assert.equal((await policy.createPolicy({ scope: "global", markupPct: 30.123, usdVndRate: 26500 }, t0)).ok, false);
    const acc = await policy.createPolicy({ scope: "account", markupPct: 30, usdVndRate: 26500 }, t0);
    assert.ok(!acc.ok && acc.code === "scope_not_open");
    const back = await policy.createPolicy({ scope: "global", markupPct: 30, usdVndRate: 26500, effectiveFrom: "2029-12-31T00:00:00.000Z" }, t0);
    assert.ok(!back.ok && back.code === "backdated");
    const ok = await policy.createPolicy({ scope: "global", markupPct: 30, usdVndRate: 26500, note: "mốc mở" }, t0);
    assert.ok(ok.ok);
    const twice = await policy.createPolicy({ scope: "global", markupPct: 25, usdVndRate: 26500 }, new Date(t0.getTime() + 1000));
    assert.ok(!twice.ok && twice.code === "duplicate_recent");
    const same = await policy.createPolicy({ scope: "global", markupPct: 25, usdVndRate: 26500, effectiveFrom: t0.toISOString() }, new Date(t0.getTime() + 10_000));
    assert.ok(!same.ok && same.code === "backdated");
    const n = await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM token_policies");
    assert.equal(Number(n?.n), 1);
  });

  it("tenant thắng chung; mốc mới không đổi resolve của thời điểm cũ; follow_global = mốc chung TẠI THỜI ĐIỂM LƯỢT", async () => {
    const base = Date.parse("2030-02-01T00:00:00.000Z");
    const at = (min: number) => new Date(base + min * 60_000);
    assert.ok((await policy.createPolicy({ scope: "global", markupPct: 30, usdVndRate: 26500 }, at(0))).ok);
    const tA = await policy.createPolicy({ scope: "tenant", tenantId: 11, markupPct: 20, usdVndRate: 26000, tenantLabel: "a.vn · k-11" }, at(10));
    assert.ok(tA.ok);
    const r1 = await policy.resolvePolicy(11, at(15));
    assert.equal(r1.source, "tenant");
    assert.equal(r1.markupBp, 2000);
    assert.equal((await policy.resolvePolicy(12, at(15))).markupBp, 3000, "tenant khác vẫn theo chung");
    assert.equal((await policy.resolvePolicy(11, at(5))).markupBp, 3000, "trước mốc tenant ⇒ chung");
    assert.ok((await policy.createPolicy({ scope: "tenant", tenantId: 11, followGlobal: true }, at(20))).ok);
    assert.ok((await policy.createPolicy({ scope: "global", markupPct: 40, usdVndRate: 27000 }, at(30))).ok);
    const r2 = await policy.resolvePolicy(11, at(25));
    assert.equal(r2.source, "global");
    assert.equal(r2.markupBp, 3000);
    assert.ok(r2.via?.followGlobal);
    assert.equal((await policy.resolvePolicy(11, at(35))).markupBp, 4000, "theo chung ⇒ đi theo mốc chung mới");
    assert.equal((await policy.resolvePolicy(11, at(15))).markupBp, 2000, "lịch sử bất biến");
    const view = policy.policyView((await policy.loadPolicies(true))[0]!);
    assert.equal(view.tenant_id, null);
    assert.equal(typeof view.markup_pct, "number");
  });
});

describe("recordLlmUsage ⇒ hàng sổ + outbox 1.2 trong một giao dịch (B4, B6, B11)", () => {
  it("B4: cost_usd trong outbox = giá vốn thật (không nhân bonus); số 1.2 khớp hàng sổ; khoá khớp fixture usage-batch.v12", async () => {
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(identity.identityOfTurn({ platform: "zalo_personal", channelRef: "zp:acc-13", threadId: "t-1", role: "customer", userHash: "", contactPlatformRef: "h:abcdef0123456789", surface: "zalo" }));
      await llmCall(13, 5521, { cost_usd: 0.0014, prompt_tokens: 5230, completion_tokens: 180, cached_tokens: 0, reasoning_tokens: 0 });
    });
    const [row] = await ledger(13);
    assert.ok(row);
    const [ev] = await usageEvents("acc-13");
    assert.ok(ev);
    assert.equal(ev.cost_usd, 0.0014, "giá vốn thật, KHÔNG nhân token bonus");
    // không có mốc nào trên tenant 13 trước 2030 ⇒ mốc của mô-đun test trước đó (2030) chưa có hiệu lực ⇒ 0 %
    assert.equal(ev.billed_tokens, Number(row.billed_tokens));
    assert.equal(ev.ledger_seq, 1);
    assert.equal(ev.ledger_row_hash, row.row_hash);
    assert.equal(row.actor_role, "customer");
    assert.equal(row.contact_ref, "h:abcdef0123456789");
    assert.equal(row.actor_user_hash, null);
    assert.equal(row.thread_id, "t-1");
    const fixtureLlm = ((fx("usage-batch.v12") as { request: { body: { events: Json[] } } }).request.body.events)[0]!;
    assert.deepEqual(Object.keys(ev).filter((k) => k !== "event").sort(), Object.keys(fixtureLlm).sort());
    assert.ok(!("thread_id" in ev) && !("actor_role" in ev) && !("contact_ref" in ev), "R-B2B2C: event Hub không có trục người");
  });

  it("bonus 30 %: token tính phí ceil theo phần, doanh thu = giá vốn × 1,3; revenue tách khỏi cost_usd", async () => {
    const now = new Date();
    await db.getDb().run("INSERT INTO token_policies (scope, tenant_id, account_id, tenant_label, follow_global, markup_bp, usd_vnd_rate_c, effective_from, created_at, created_by, note) VALUES ('tenant', 14, '', '', 0, 3000, 2650000, ?, ?, 'test', '')", [new Date(now.getTime() - 60_000).toISOString(), new Date(now.getTime() - 60_000).toISOString()]);
    policy.clearPolicyCache();
    await llmCall(14, 1, { cost_usd: 0.0014, prompt_tokens: 5230, completion_tokens: 180 });
    const [row] = await ledger(14);
    assert.equal(Number(row!.billed_prompt_tokens), 6799);
    assert.equal(Number(row!.billed_completion_tokens), 234);
    assert.equal(Number(row!.billed_tokens), 7033);
    assert.equal(Number(row!.cost_e8), 140000);
    assert.equal(Number(row!.revenue_e8), 182000);
    const [ev] = await usageEvents("acc-14");
    assert.equal(ev!.cost_usd, 0.0014);
    assert.equal(ev!.revenue_usd, 0.00182);
    assert.equal(ev!.markup_pct, 30);
    assert.equal(row!.actor_role, "system", "ngoài phạm vi lượt ⇒ system");
  });

  it("đổi mốc giữa hai lượt ⇒ lượt trước giữ pct cũ; verifyChain ok", async () => {
    const t = Date.now();
    await db.getDb().run("INSERT INTO token_policies (scope, tenant_id, account_id, tenant_label, follow_global, markup_bp, usd_vnd_rate_c, effective_from, created_at, created_by, note) VALUES ('tenant', 15, '', '', 0, 3000, 2650000, ?, ?, 'test', '')", [new Date(t - 120_000).toISOString(), new Date(t - 120_000).toISOString()]);
    policy.clearPolicyCache();
    await llmCall(15, 1, { cost_usd: 0.001, prompt_tokens: 100, completion_tokens: 100 }, { at: new Date(t - 60_000) });
    await db.getDb().run("INSERT INTO token_policies (scope, tenant_id, account_id, tenant_label, follow_global, markup_bp, usd_vnd_rate_c, effective_from, created_at, created_by, note) VALUES ('tenant', 15, '', '', 0, 2500, 2650000, ?, ?, 'test', '')", [new Date(t - 30_000).toISOString(), new Date(t - 30_000).toISOString()]);
    policy.clearPolicyCache();
    await llmCall(15, 2, { cost_usd: 0.001, prompt_tokens: 100, completion_tokens: 100 }, { at: new Date(t) });
    const rows = await ledger(15);
    assert.deepEqual(rows.map((r) => Number(r.markup_bp)), [3000, 2500]);
    assert.deepEqual(rows.map((r) => Number(r.billed_tokens)), [260, 250]);
    assert.equal((await verify.verifyChain(15)).ok, true);
  });

  it("ghi đồng thời nhiều lượt cùng tenant ⇒ seq liền, account_seq liền, chuỗi băm đúng; gọi lại cùng request_id ⇒ không thêm hàng / event", async () => {
    await Promise.all(Array.from({ length: 8 }, (_, k) => llmCall(16, 100 + k, { cost_usd: 0.0001, prompt_tokens: 10 + k, completion_tokens: 1 })));
    await llmCall(16, 100, { cost_usd: 0.0001, prompt_tokens: 10, completion_tokens: 1 });
    const rows = await ledger(16);
    assert.deepEqual(rows.map((r) => Number(r.seq)), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(rows.map((r) => Number(r.account_seq)), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal((await usageEvents("acc-16")).length, 8);
    const v = await verify.verifyChain(16);
    assert.equal(v.ok, true);
    assert.equal(v.checked, 8);
  });

  it("outbox lỗi ⇒ rollback cả hàng sổ (không sổ ⇔ không event)", async () => {
    const raw = db.rawSqlite();
    raw.exec("CREATE TRIGGER fail_outbox BEFORE INSERT ON outbox WHEN NEW.account_id = 'acc-17' BEGIN SELECT RAISE(ABORT, 'outbox down'); END;");
    try {
      await llmCall(17, 1, { cost_usd: 0.001, prompt_tokens: 5, completion_tokens: 5 });
    } finally {
      raw.exec("DROP TRIGGER fail_outbox");
    }
    assert.equal((await ledger(17)).length, 0);
    const head = await db.getDb().get("SELECT * FROM token_ledger_heads WHERE tenant_id = 17");
    assert.equal(head, undefined, "đầu sổ cũng rollback");
  });

  it("thiếu usage.cost ⇒ giá vốn từ bảng giá cell (cost_source price_table); tenant 0 ghi sổ, không gửi Hub", async () => {
    catalog.setModelsCatalogForTest([{ id: "openai/gpt-4o-mini", name: "x", context_length: 1, input_modalities: [], output_modalities: [], prompt_usd_per_mtok: 0.15, completion_usd_per_mtok: 0.6, supports_tools: true, supports_reasoning: false }]);
    await llmCall(18, 1, { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 });
    const [row] = await ledger(18);
    assert.equal(row!.cost_source, "price_table");
    assert.equal(Number(row!.cost_e8), 75_000_000);
    assert.equal((await usageEvents("acc-18"))[0]!.cost_usd, 0.75);
    catalog.resetModelsCatalog();
    await record.recordLlmUsage({ tenantId: 0, accountId: "acc-0", turnId: 1, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.01, prompt_tokens: 1, completion_tokens: 1 } as never, latencyMs: 1 });
    assert.equal((await ledger(0)).length, 1);
    assert.equal((await usageEvents("acc-0")).length, 0);
  });
});

describe("recordToolUsage ⇒ hàng sổ tool (B14) + verifyChain (B9)", () => {
  it("một lần gọi = một hàng tool (builtin, units, trục danh tính); event khớp khoá fixture v12; tool lỗi units 0 + is_error", async () => {
    await identity.withUsageScope(async () => {
      identity.setUsageIdentity(identity.identityOfTurn({ platform: "zalo_personal", channelRef: "zp:acc-19", threadId: "t-9", role: "owner", userHash: "ab".repeat(32), surface: "zalo" }));
      await toolUsage.recordToolUsage({ tenantId: 19, accountId: "acc-19", threadId: "t-9", turnId: 5521, callId: "2", tool: "create_image", provider: "openrouter", model: "google/gemini-2.5-flash-image", unit: "image", units: 1, providerCostUsd: 0.039, latencyMs: 61200, ok: true });
      await toolUsage.recordToolUsage({ tenantId: 19, accountId: "acc-19", threadId: "t-9", turnId: 5521, callId: "3", tool: "web_search", provider: "brave", unit: "query", units: 1, providerCostUsd: null, latencyMs: 10, ok: false, errorCode: "Error" });
      await toolUsage.recordMcpToolLedger({ tenantId: 19, accountId: "acc-19", traceId: "zh-trace", index: 0, tool: "crm.find", ok: true, degraded: false });
    });
    const rows = await ledger(19);
    assert.deepEqual(rows.map((r) => [r.entry_kind, r.tool, r.tool_kind, Number(r.units_e4), Number(r.is_error)]), [
      ["tool", "create_image", "builtin", 10000, 0],
      ["tool", "web_search", "builtin", 0, 1],
      ["tool", "crm.find", "mcp", 10000, 0],
    ]);
    assert.equal(rows[0]!.actor_role, "owner");
    assert.equal(rows[0]!.actor_user_hash, "ab".repeat(32));
    assert.equal(rows[0]!.revenue_e8, null, "tiền tool do Hub định giá");
    assert.equal(Number(rows[0]!.billed_tokens), 0);
    const evs = await usageEvents("acc-19");
    const img = evs.find((e) => e.tool === "create_image")!;
    assert.equal(img.tool_kind, "builtin");
    assert.equal(img.ledger_seq, 1);
    assert.equal(img.provider_cost_usd, 0.039, "provider_cost_usd giữ như cũ");
    const fixtureTool = ((fx("usage-batch.v12") as { request: { body: { events: Json[] } } }).request.body.events)[1]!;
    assert.deepEqual(Object.keys(img).filter((k) => k !== "event").sort(), Object.keys(fixtureTool).sort());
    assert.equal(evs.find((e) => e.tool === "crm.find")!.tool_kind, "mcp");
    assert.equal((await verify.verifyChain(19)).ok, true);
  });

  it("T107-11: sửa tay một hàng / xoá tay một hàng ⇒ first_bad_seq đúng", async () => {
    await db.getDb().run("UPDATE token_ledger SET billed_tokens = billed_tokens + 1 WHERE tenant_id = 16 AND seq = 4");
    const a = await verify.verifyChain(16);
    assert.deepEqual([a.ok, a.first_bad_seq, a.reason], [false, 4, "row_hash"]);
    await db.getDb().run("UPDATE token_ledger SET billed_tokens = billed_tokens - 1 WHERE tenant_id = 16 AND seq = 4");
    assert.equal((await verify.verifyChain(16)).ok, true);
    await db.getDb().run("DELETE FROM token_ledger WHERE tenant_id = 16 AND seq = 6");
    const b = await verify.verifyChain(16);
    assert.deepEqual([b.ok, b.first_bad_seq, b.reason], [false, 6, "seq_gap"]);
    assert.equal((await verify.verifyChain(16, 1, 5)).ok, true, "khoảng con trước chỗ hỏng vẫn ok");
    const d = await verify.verifyChain(16, 7, 8);
    assert.deepEqual([d.ok, d.reason], [false, "anchor_missing"], "hàng trước khoảng mất và không có ngày chốt làm mỏ neo");
  });
});
