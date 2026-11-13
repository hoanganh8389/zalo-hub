/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — worker + route đối soát nhà cung cấp, fetch giả (không gọi mạng thật)
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-reconcile-123";
const SECRET_KEY = "sk-or-v1-SECRETSECRETSECRET";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");
let rec: typeof import("../../brain-core/ledger/provider-reconcile.js");
let llm: typeof import("../../config/runtime-llm-settings.js");
let cache: typeof import("../../config/settings-cache.js");

type Json = Record<string, any>;
const get = async (p: string): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { headers: { cookie } });
  return { status: r.status, body: (await r.json()) as Json };
};
const post = async (p: string): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { method: "POST", headers: { cookie } });
  return { status: r.status, body: (await r.json()) as Json };
};

let usage = 0;
let byok = 0;
let mode: "ok" | "401" | "500" | "throw" | "nousage" = "ok";
const realFetch = globalThis.fetch;
const calls: { url: string; auth: string }[] = [];
const fakeFetch = (async (url: string, init?: { headers?: Record<string, string> }) => {
  calls.push({ url: String(url), auth: init?.headers?.authorization ?? "" });
  if (mode === "throw") throw new TypeError("fetch failed");
  if (mode === "401") return { ok: false, status: 401, json: async () => ({ error: { message: "bad key" } }) };
  if (mode === "500") return { ok: false, status: 500, json: async () => ({}) };
  if (mode === "nousage") return { ok: true, status: 200, json: async () => ({ data: { label: "sk-or-v1-abc...xyz" } }) };
  return { ok: true, status: 200, json: async () => ({ data: { label: "sk-or-v1-abc...xyz", limit: null, usage, usage_daily: usage, byok_usage: byok } }) };
}) as unknown as typeof fetch;

const H = 3_600_000;
const base = Date.now() - 6 * H;
const at = (hours: number) => new Date(base + hours * H);

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  rec = await import("../../brain-core/ledger/provider-reconcile.js");
  llm = await import("../../config/runtime-llm-settings.js");
  cache = await import("../../config/settings-cache.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  globalThis.fetch = fakeFetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/ledger/provider-reconcile - trạng thái suy giảm", () => {
  it("chưa có key / base URL không phải OpenRouter ⇒ 200 + available=false + lý do; POST không gọi mạng", async () => {
    await llm.updateLlmSettings({ provider: "openai-compatible", baseUrl: "https://api.openai.com/v1", model: "m", apiKey: SECRET_KEY });
    const g = await get("/api/ledger/provider-reconcile");
    assert.equal(g.status, 200);
    assert.equal(g.body.available, false);
    assert.match(g.body.reason, /OpenRouter/);
    const p = await post("/api/ledger/provider-reconcile/run");
    assert.equal(p.status, 200);
    assert.equal(p.body.run.ran, false);
    assert.equal(calls.length, 0);
    assert.equal(await rec.providerReconcileTick(), null); // auto + không phải OpenRouter ⇒ worker không chụp
  });

  it("OpenRouter nhưng chưa có key ⇒ lý do 'chưa có API key'", async () => {
    await llm.updateLlmSettings({ baseUrl: "https://openrouter.ai/api/v1" });
    await cache.deleteSetting("llm_api_key");
    const saved = process.env.LLM_API_KEY;
    const g = await get("/api/ledger/provider-reconcile");
    assert.equal(g.status, 200);
    if (!saved) assert.match(g.body.reason, /API key|OpenRouter/);
    assert.equal(g.body.available, false);
    await llm.updateLlmSettings({ apiKey: SECRET_KEY });
  });
});

describe("worker + route với fetch giả", () => {
  it("401 ⇒ mốc raw_ok=0, available=false 'từ chối key', vẫn 200; lỗi mạng ⇒ 'lỗi mạng'", async () => {
    mode = "401";
    const out = await rec.runProviderReconcile({ now: at(0) });
    assert.equal(out.ran && out.snapshot_ok, false);
    const g = await get("/api/ledger/provider-reconcile");
    assert.equal(g.status, 200);
    assert.equal(g.body.available, false);
    assert.match(g.body.reason, /từ chối key/);
    mode = "throw";
    await rec.runProviderReconcile({ now: at(0.1) });
    assert.match((await get("/api/ledger/provider-reconcile")).body.reason, /lỗi mạng/);
    mode = "nousage";
    await rec.runProviderReconcile({ now: at(0.2) });
    assert.match((await get("/api/ledger/provider-reconcile")).body.reason, /usage/);
    mode = "500";
    await rec.runProviderReconcile({ now: at(0.3) });
    assert.match((await get("/api/ledger/provider-reconcile")).body.reason, /HTTP 500/);
  });

  it("hai mốc ok + sổ có lời gọi ⇒ cửa sổ; reversal không tính; BYOK không tính; key không lộ", async () => {
    mode = "ok";
    usage = 10;
    byok = 5;
    const first = await rec.runProviderReconcile({ now: at(1) });
    assert.equal(first.ran && first.snapshot_ok, true);
    assert.equal(first.ran && first.reconcile, null); // mốc ok đầu tiên (các mốc hỏng trước đó không phải mốc so)
    assert.match(calls.at(-1)!.auth, /^Bearer sk-or-v1-SECRET/);
    assert.equal(calls.at(-1)!.url, "https://openrouter.ai/api/v1/key");

    const registry = await import("../../tenant/tenant-registry.js");
    registry.setTenantOf("acc-pr", 41);
    const { recordLlmUsage } = await import("../../brain-core/usage/record.js");
    const call = (tenantId: number, turnId: number, when: Date, cost: number) =>
      recordLlmUsage({ tenantId, accountId: "acc-pr", turnId, purpose: "bot_zalo", provider: "openrouter", model: "m", usage: { cost_usd: cost, prompt_tokens: 100, completion_tokens: 10 } as never, latencyMs: 1, at: when });
    await call(41, 1, at(1.5), 0.4);
    await call(0, 2, at(2), 0.1); // tenant 0 cũng tính
    await call(41, 3, at(3.5), 0.2); // NGOÀI cửa sổ (sau mốc sau)
    const { appendLedgerRow } = await import("../../brain-core/ledger/ledger-store.js");
    const { systemIdentityOf } = await import("../../brain-core/ledger/usage-identity.js");
    const { resolvePolicy } = await import("../../brain-core/ledger/token-policy.js");
    const pol = await resolvePolicy(41, new Date());
    await database.getDb().withTx((tx) =>
      appendLedgerRow(tx, { tenantId: 41, accountId: "acc-pr", entryKind: "reversal", refRequestId: "zh-41-acc-pr-1-0", occurredAt: at(2.5), turnId: "1", stepNo: 0, provider: "openrouter", model: "m", costE8: -10_000_000n, costSource: "provider", identity: systemIdentityOf("acc-pr"), policy: pol, note: "refund" }),
    );

    usage = 11; // nhà cung cấp thu 1.00; sổ có 0.50 trong cửa sổ
    byok = 99; // BYOK tăng mạnh - không được vào Δ
    const second = await rec.runProviderReconcile({ now: at(3) });
    assert.ok(second.ran && second.reconcile);
    const w = (second as Extract<typeof second, { ran: true }>).reconcile!;
    assert.equal(w.provider_delta_usd, 1);
    assert.equal(w.ledger_cost_usd, 0.5);
    assert.equal(w.coverage_pct, 50);
    assert.equal(w.status, "under");
    assert.equal(w.unrecorded_estimate_usd, 0.5);

    const g = await get("/api/ledger/provider-reconcile?days=7");
    assert.equal(g.status, 200);
    assert.equal(g.body.available, true);
    assert.equal(g.body.windows.length, 1);
    assert.equal(g.body.windows[0].status, "under");
    assert.equal(g.body.last_snapshot.byok_usage_total_usd, 99);
    assert.equal(g.body.coverage_target_pct, 99);
    assert.equal(typeof g.body.rolling_24h.status, "string");
    assert.equal(JSON.stringify(g.body).includes("SECRET"), false);

    // dòng đã lưu không chứa key
    const db = database.getDb();
    const dump = JSON.stringify([...(await db.all("SELECT * FROM provider_key_snapshots")), ...(await db.all("SELECT * FROM provider_reconcile"))]);
    assert.equal(dump.includes("SECRET"), false);
  });

  it("POST /run chụp ngay: cửa sổ < 10 phút ⇒ ok; mỗi mốc một dòng, chạy trùng đồng thời dùng chung một lượt", async () => {
    usage = 11;
    const before = calls.length;
    const [a, b] = await Promise.all([rec.runProviderReconcile(), rec.runProviderReconcile()]);
    assert.equal(a, b);
    assert.equal(calls.length - before, 1);
    const p = await post("/api/ledger/provider-reconcile/run");
    assert.equal(p.status, 200);
    assert.equal(p.body.run.ran, true);
    assert.equal(p.body.view.available, true);
  });

  it("tick: off ⇒ null; chưa tới hạn ⇒ null; tới hạn ⇒ chụp", async () => {
    await cache.writeSetting("provider_reconcile_enabled", "off");
    assert.equal(await rec.providerReconcileTick(new Date(Date.now() + 10 * H)), null);
    await cache.writeSetting("provider_reconcile_enabled", "auto");
    assert.equal(await rec.providerReconcileTick(new Date(Date.now() + 1000)), null); // mốc cuối vừa chụp
    const out = await rec.providerReconcileTick(new Date(Date.now() + 2 * H));
    assert.ok(out && out.ran);
  });
});

// [2026-10-13 09:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — công tắc "khoá dùng chung": POST /settings, view.shared_key, tắt lại được
describe("khoá dùng chung (S107-B58)", () => {
  const setShared = (body: unknown) => app.request("/api/ledger/provider-reconcile/settings", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
  it("mặc định off; bật ⇒ view.shared_key true; sai kiểu ⇒ 400; tắt lại được", async () => {
    assert.equal((await get("/api/ledger/provider-reconcile")).body.shared_key, false);
    assert.equal((await setShared({ shared_key: "yes" })).status, 400);
    const on = await setShared({ shared_key: true });
    assert.equal(on.status, 200);
    assert.equal(((await on.json()) as Json).view.shared_key, true);
    assert.equal(cache.readSetting("provider_reconcile_shared_key"), "on");
    const off = await setShared({ shared_key: false });
    assert.equal(((await off.json()) as Json).view.shared_key, false);
  });
});
