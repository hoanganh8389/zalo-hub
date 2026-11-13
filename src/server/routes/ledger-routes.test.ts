/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 03:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4..C8 — `/api/ledger/*`: sổ có 2 mốc + 1 reversal; hình dạng theo
// tools/PHASE-0.107-cell-ledger-selfcheck.js (cùng các phép kiểm của selfcheck, chạy trên app.request).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-ledger-123";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");

type Json = Record<string, any>;
const get = async (p: string): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { headers: { cookie } });
  return { status: r.status, body: (await r.json()) as Json };
};
const post = async (p: string, body: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Json };
};

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;

  const registry = await import("../../tenant/tenant-registry.js");
  registry.setTenantOf("acc-route", 31);
  const { getDb } = await import("../../db/index.js");
  // hai mốc (một cũ, một mới) - chèn thẳng để đặt được thời điểm trong quá khứ
  const t = Date.now();
  for (const [bp, ago] of [[3000, 3_600_000], [2500, 1_800_000]] as const) {
    await getDb().run(
      "INSERT INTO token_policies (scope, tenant_id, account_id, tenant_label, follow_global, markup_bp, usd_vnd_rate_c, effective_from, created_at, created_by, note) VALUES ('global', 0, '', '', 0, ?, 2650000, ?, ?, 'test', '')",
      [bp, new Date(t - ago).toISOString(), new Date(t - ago).toISOString()],
    );
  }
  const { clearPolicyCache, resolvePolicy } = await import("../../brain-core/ledger/token-policy.js");
  clearPolicyCache();
  const { recordLlmUsage } = await import("../../brain-core/usage/record.js");
  const call = (turnId: number, at: Date) =>
    recordLlmUsage({ tenantId: 31, accountId: "acc-route", turnId, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.002, prompt_tokens: 1000, completion_tokens: 100 } as never, latencyMs: 1, at });
  await call(1, new Date(t - 2_400_000)); // mốc 30 %
  await call(2, new Date(t - 600_000)); // mốc 25 %
  // một bút toán đảo (provider hoàn tiền lượt 2) - số âm, cùng ref_request_id
  const { appendLedgerRow } = await import("../../brain-core/ledger/ledger-store.js");
  const { systemIdentityOf } = await import("../../brain-core/ledger/usage-identity.js");
  const pol = await resolvePolicy(31, new Date());
  await getDb().withTx((tx) =>
    appendLedgerRow(tx, { tenantId: 31, accountId: "acc-route", entryKind: "reversal", refRequestId: "zh-31-acc-route-2-0", occurredAt: new Date(t - 300_000), turnId: "2", stepNo: 0, provider: "openrouter", model: "m", costE8: -200_000n, costSource: "provider", identity: systemIdentityOf("acc-route"), policy: pol, note: "provider refund" }),
  );
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/ledger/* (selfcheck cell-ledger)", () => {
  it("policies: danh sách + không trùng mốc + không lùi + pct/tỷ giá hợp lệ; POST tạo mốc tenant / theo chung; bấm hai lần ⇒ 409", async () => {
    const created = await post("/api/ledger/policies", { scope: "tenant", tenant_id: 31, markup_pct: 20, usd_vnd_rate: 26000, note: "riêng" });
    assert.equal(created.status, 200);
    assert.equal(created.body.policy.tenant_id, 31);
    const again = await post("/api/ledger/policies", { scope: "tenant", tenant_id: 31, markup_pct: 21, usd_vnd_rate: 26000 });
    assert.equal(again.status, 409);
    assert.equal((await post("/api/ledger/policies", { scope: "account", markup_pct: 10, usd_vnd_rate: 1 })).body.code, "scope_not_open");
    const pol = await get("/api/ledger/policies");
    assert.equal(pol.status, 200);
    const policies = pol.body.policies as Json[];
    const keys = policies.map((p) => (p.tenant_id ?? "*") + "|" + p.effective_from);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(policies.every((p) => !p.created_at || p.effective_from >= p.created_at));
    assert.ok(policies.every((p) => p.markup_pct >= 0 && p.markup_pct <= 200 && p.usd_vnd_rate > 0));
    const t31 = (pol.body.tenants as Json[]).find((x) => x.tenant_id === 31)!;
    assert.equal(t31.effective.source, "tenant");
    assert.equal(t31.effective.markup_pct, 20);
    assert.equal(pol.body.global.markup_pct, 25);
  });

  it("summary + by-client: đủ 5 trường, lãi = doanh thu − giá vốn, Σ client = tổng; reversal được cộng", async () => {
    const s = await get("/api/ledger/summary?range=7d");
    assert.equal(s.status, 200);
    for (const f of ["real_tokens", "billed_tokens", "cost_usd", "revenue_usd", "gross_profit_usd"]) assert.ok(f in s.body, f);
    assert.ok(Math.abs(s.body.gross_profit_usd - (s.body.revenue_usd - s.body.cost_usd)) <= 1e-6);
    assert.ok(s.body.billed_tokens >= s.body.real_tokens);
    // 0.002 + 0.002 - 0.002 (đảo); doanh thu 0.0026 + 0.0025 - 0.0025 (đảo theo mốc 25 %)
    assert.equal(s.body.cost_usd, 0.002);
    assert.equal(s.body.revenue_usd, 0.0026);
    assert.equal(s.body.rows, 3);
    const c = await get("/api/ledger/by-client?range=7d");
    assert.equal(c.status, 200);
    assert.equal((c.body.rows as Json[]).reduce((a, r) => a + Number(r.billed_tokens), 0), s.body.billed_tokens);
    assert.equal(c.body.rows[0].client.key, "k-31");
  });

  it("rows: mốc chụp theo hàng, seq liền, row_hash + policy_id; verify hôm nay ok; closes 200", async () => {
    const r = await get("/api/ledger/rows?tenant=31&limit=50");
    assert.equal(r.status, 200);
    const list = r.body.rows as Json[];
    const seqs = list.map((x) => Number(x.seq)).sort((a, b) => a - b);
    assert.deepEqual(seqs, [1, 2, 3]);
    assert.ok(list.every((x) => /^[0-9a-f]{64}$/.test(String(x.row_hash)) && x.policy_id != null));
    const llm = list.filter((x) => x.entry_kind === "llm");
    assert.deepEqual(llm.map((x) => x.markup_pct).sort(), [25, 30]);
    for (const x of llm) {
      const m = 1 + Number(x.markup_pct) / 100;
      assert.equal(x.billed_tokens, Math.ceil(x.prompt_tokens * m - 1e-9) + Math.ceil(x.completion_tokens * m - 1e-9));
      assert.ok(Math.abs(x.revenue_usd - x.cost_usd * m) <= 1e-7);
    }
    const day = new Date().toISOString().slice(0, 10);
    const { todayKey } = await import("../../shared/zone-time.js");
    const v = await get(`/api/ledger/verify?tenant=31&day=${todayKey("Asia/Ho_Chi_Minh")}`);
    assert.equal(v.status, 200);
    assert.equal(v.body.ok, true);
    assert.equal(v.body.first_bad_seq, null);
    const cl = await get(`/api/ledger/closes?day=${day}`);
    assert.equal(cl.status, 200);
    assert.ok(Array.isArray(cl.body.rows));
    assert.equal((await get("/api/ledger/verify?tenant=31&from_day=2026-01-01&to_day=2026-03-01")).status, 400, "≤ 31 ngày");
  });

  it("panorama: domain › account, lượt / phiên / tool, mốc đang áp, trạng thái gửi site; không lộ khoá / SĐT", async () => {
    const p = await get("/api/ledger/panorama?range=7d");
    assert.equal(p.status, 200);
    const d = (p.body.domains as Json[]).find((x) => x.tenant_id === 31)!;
    assert.equal(d.accounts.length, 1);
    assert.equal(d.accounts[0].account_id, "acc-route");
    assert.equal(d.turns, 2);
    assert.equal(d.policy.source, "tenant");
    assert.equal(d.accounts[0].client_ledger.behind, 3);
    const blob = JSON.stringify([p.body, (await get("/api/ledger/summary")).body]);
    assert.ok(!/biz[-_][a-z0-9]{16,}/i.test(blob) && !/\b0\d{9}\b/.test(blob));
  });
});

// [2026-10-13 08:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6) — hàng thiếu giá hiện ở thẻ tổng + danh sách; bù bằng adjust (chỉ thêm) thì hết thiếu
describe("/api/ledger/missing-price (S107-B35)", () => {
  it("lượt có token, không cost, model lạ ⇒ cost_source none ⇒ có trong summary.missing_price và /missing-price; bù giá ⇒ biến khỏi danh sách, hàng gốc còn nguyên", async () => {
    const { recordLlmUsage } = await import("../../brain-core/usage/record.js");
    const { resetModelsCatalog } = await import("../../brain-core/platform/models-catalog.js");
    resetModelsCatalog();
    await recordLlmUsage({ tenantId: 31, accountId: "acc-route", turnId: 777, purpose: "bot_zalo", provider: "openrouter", model: "vendor/khong-co-gia", usage: { prompt_tokens: 400, completion_tokens: 40, cost_usd: null } as never, latencyMs: 1 });
    const s = await get("/api/ledger/summary?range=7d");
    assert.deepEqual(s.body.missing_price, { rows: 1, real_tokens: 440 });
    const m = await get("/api/ledger/missing-price?range=7d");
    assert.equal(m.status, 200);
    assert.equal(m.body.rows, 1);
    assert.equal(m.body.by_model[0].model, "vendor/khong-co-gia");
    assert.equal(m.body.list[0].cost_source, "none");
    assert.equal(m.body.list[0].cost_usd, 0);

    const { backfillMissingCost } = await import("../../brain-core/ledger/ledger-missing-price.js");
    const seq = Number(m.body.list[0].seq);
    assert.equal((await backfillMissingCost({ tenantId: 31, seq, costUsd: 0 })).ok, false, "giá 0 bị từ chối");
    const ok = await backfillMissingCost({ tenantId: 31, seq, costUsd: 0.0007 });
    assert.equal(ok.ok, true);
    const again = await backfillMissingCost({ tenantId: 31, seq, costUsd: 0.0007 });
    assert.equal(!again.ok && again.code, "already_backfilled", "chạy lại cùng hàng là no-op");
    assert.equal((await get("/api/ledger/missing-price?range=7d")).body.rows, 0);
    const rows = (await get("/api/ledger/rows?tenant=31&limit=50&order=asc")).body.rows as Json[];
    const orig = rows.find((x) => x.seq === seq)!;
    assert.equal(orig.cost_source, "none", "hàng gốc KHÔNG bị sửa");
    const adj = rows.find((x) => x.entry_kind === "adjust")!;
    assert.equal(adj.cost_usd, 0.0007);
    assert.equal(adj.real_tokens, 0);
    assert.equal(adj.markup_pct, orig.markup_pct, "doanh thu bù theo markup của hàng gốc");
    const { verifyChain } = await import("../../brain-core/ledger/verify-chain.js");
    const last = rows[rows.length - 1]!;
    assert.equal((await verifyChain(31, 1, Number(last.seq))).ok, true, "chuỗi băm vẫn nguyên");
  });
});

// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.108 S108-B2 — giá sàn gói số Zalo qua dashboard: chưa đặt ⇒ gợi ý theo tỷ giá mốc chung; số sai ⇒ 400 và KHÔNG lưu;
// đặt đúng ⇒ lưu + tăng version + báo kết quả đẩy Hub (test không có CELL_SECRET ⇒ no_hub, không gọi mạng); chưa đăng nhập ⇒ 401.
describe("/api/ledger/plan-floor (S108-B2)", () => {
  it("chưa đặt ⇒ config null; gợi ý = 1,20 USD × tỷ giá mốc chung 26.500 = 32.000 ₫; có mặc định số triệu token quy chiếu", async () => {
    const r = await get("/api/ledger/plan-floor");
    assert.equal(r.status, 200);
    assert.equal(r.body.config, null);
    assert.equal(r.body.suggestion.usd_vnd_rate, 26500);
    assert.equal(r.body.suggestion.vnd_per_mtok_billed, 32000);
    assert.equal(r.body.suggestion.ref_usd_per_mtok, 1.2);
    assert.equal(r.body.defaults.unlimited_reference_mtok, 20);
  });
  it("số sai ⇒ 400 có lời giải thích và không lưu gì", async () => {
    for (const bad of [{ fee_per_number_month: -5, vnd_per_mtok_billed: 32000 }, { fee_per_number_month: 0, vnd_per_mtok_billed: 0 }, { fee_per_number_month: "abc", vnd_per_mtok_billed: 1 }, {}]) {
      const r = await post("/api/ledger/plan-floor", bad);
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.equal(typeof r.body.error, "string");
    }
    assert.equal((await get("/api/ledger/plan-floor")).body.config, null);
  });
  it("đặt đúng ⇒ lưu, version 1; đặt lần hai ⇒ version 2 (không nhân đôi); đọc lại thấy bản mới; kết quả đẩy Hub được báo", async () => {
    const a = await post("/api/ledger/plan-floor", { fee_per_number_month: "20.000", vnd_per_mtok_billed: 32000 });
    assert.equal(a.status, 200);
    assert.equal(a.body.config.version, 1);
    assert.equal(a.body.config.fee_per_number_month, 20000);
    assert.equal(a.body.push, "no_hub", "cell test không có CELL_SECRET ⇒ không gọi mạng");
    const b = await post("/api/ledger/plan-floor", { fee_per_number_month: 20000, vnd_per_mtok_billed: 35000, unlimited_reference_mtok: 25 });
    assert.equal(b.body.config.version, 2);
    const g = await get("/api/ledger/plan-floor");
    assert.equal(g.body.config.vnd_per_mtok_billed, 35000);
    assert.equal(g.body.config.unlimited_reference_mtok, 25);
    assert.equal(g.body.push.result, "no_hub");
  });
  it("chưa đăng nhập ⇒ 401 cho cả đọc lẫn ghi", async () => {
    assert.equal((await app.request("/api/ledger/plan-floor")).status, 401);
    assert.equal((await app.request("/api/ledger/plan-floor", { method: "POST", body: "{}", headers: { "content-type": "application/json" } })).status, 401);
  });
});

// [2026-10-25 09:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C5 — rows?subject_ref=: hàng sổ của MỘT tệp (link "Sổ cái token" từ menu Đọc tài liệu)
describe("/api/ledger/rows?subject_ref=", () => {
  it("chỉ hàng của tệp đó (mỗi hàng mang subject_ref); không lọc ⇒ đủ hàng; sai dạng ⇒ 400", async () => {
    const registry = await import("../../tenant/tenant-registry.js");
    registry.setTenantOf("acc-subj", 32);
    const { recordLlmUsage } = await import("../../brain-core/usage/record.js");
    const { bizcityWithUsageSubject } = await import("../../brain-core/usage/subject-context.js");
    const call = (turnId: number) => recordLlmUsage({ tenantId: 32, accountId: "acc-subj", turnId, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: 0.001, prompt_tokens: 10, completion_tokens: 1 } as never, latencyMs: 1 });
    await call(1);
    await bizcityWithUsageSubject("TL-77", async () => {
      await call(2);
      await call(3);
    });
    await bizcityWithUsageSubject("file:m-1", () => call(4));

    const one = await get("/api/ledger/rows?tenant=32&subject_ref=TL-77");
    assert.equal(one.status, 200);
    assert.deepEqual((one.body.rows as Json[]).map((r) => [r.turn_id, r.subject_ref]), [["3", "TL-77"], ["2", "TL-77"]]);
    assert.equal(((await get("/api/ledger/rows?tenant=32&subject_ref=file:m-1")).body.rows as Json[]).length, 1);
    const all = (await get("/api/ledger/rows?tenant=32")).body.rows as Json[];
    assert.equal(all.length, 4);
    assert.equal(all.find((r) => r.turn_id === "1")!.subject_ref, null);
    const bad = await get("/api/ledger/rows?tenant=32&subject_ref=TL-1'%20OR%201=1");
    assert.equal(bad.status, 400);
  });
});
