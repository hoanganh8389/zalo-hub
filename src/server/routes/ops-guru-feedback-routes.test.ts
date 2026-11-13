/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 (doc 30 BM-9) — `/api/ops/guru-feedback` + `/api/ops/guru-feedback/:id/reviewed`: chỉ phiên admin cell,
// câu khách + câu Guru trước đó đọc lúc xem (đã che), bộ lọc kiểm đầu vào, "Đã xử lý" ghi một dòng.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-ops-144";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");
type Json = Record<string, any>;
const call = async (p: string, method = "GET"): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { method, headers: { cookie } });
  return { status: r.status, body: (await r.json()) as Json };
};
let fbId = 0;

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD, BOT_TIMEZONE: "UTC" });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { getDb } = await import("../../db/index.js");
  const G = await import("../../ops/guru-feedback.js");
  const accounts = await import("../../config/account-store.js");
  await accounts.createAccount({ id: "a9", label: "a9", tenantId: 77 });
  const db = getDb();
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const meta = JSON.stringify({ reply_kind: "agent", role: "customer", guru: { source: "profile", ref: "guru:5", etag: "", instruction_chars: 0 }, contact: { platform: "zalo", platform_ref: "h:9a9a9a9a" } });
  const t1 = (await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (77, 'a9', 'th', 'message', ?, ?)", [at(6), meta])).lastInsertId;
  await db.run("INSERT INTO agent_steps (turn_id, step_number, tool_calls) VALUES (?, 1, ?)", [t1, JSON.stringify([{ name: "product_lookup" }])]);
  await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (77, 'a9', 'th', 'user', 'giá áo?', ?)", [at(6)]);
  await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (77, 'a9', 'th', 'assistant', 'Dạ 200k, gọi 0987654321 nhé', ?)", [at(5)]);
  const t2 = (await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (77, 'a9', 'th', 'message', ?, ?)", [at(2), meta])).lastInsertId;
  await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (77, 'a9', 'th', 'user', 'sai rồi', ?)", [at(2)]);
  const r = await G.recordGuruTurn({ tenantId: 77, accountId: "a9", threadId: "th", turnId: t2, role: "customer", replyKind: "agent", guruRef: "guru:5", contactRef: "h:9a9a9a9a", text: "sai rồi", tools: [], tz: "UTC" });
  assert.equal(r.feedback?.kind, "complaint");
  fbId = Number((await db.get<{ id: number }>("SELECT id FROM audit_log WHERE action = 'guru.feedback'"))!.id);
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.144 /api/ops/guru-feedback", () => {
  it("liệt kê: câu khách + câu Guru trước đó (SĐT đã che) + tool lượt Guru; lọc guru / kind / term / tool", async () => {
    const r = await call("/api/ops/guru-feedback?days=7&tenant=77");
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 1);
    const it0 = r.body.items[0];
    assert.equal(it0.kind, "complaint");
    assert.equal(it0.term, "c_sai_roi");
    assert.equal(it0.guru_id, 5);
    assert.equal(it0.customer_text, "sai rồi");
    assert.match(it0.guru_reply, /Dạ 200k/);
    assert.doesNotMatch(it0.guru_reply, /0987654321/);
    assert.deepEqual(it0.tools, ["product_lookup"]);
    assert.equal((await call("/api/ops/guru-feedback?guru=5&kind=complaint&term=c_sai_roi&tool=yes")).body.items.length, 1);
    assert.equal((await call("/api/ops/guru-feedback?tool=no")).body.items.length, 0);
    assert.equal((await call("/api/ops/guru-feedback?kind=praise")).body.items.length, 0);
    for (const bad of ["kind=meh", "guru=abc", "term=Bad%20Term", "tool=maybe", "tenant=x"]) assert.equal((await call(`/api/ops/guru-feedback?${bad}`)).status, 400, bad);
  });
  it("Đã xử lý: 200 rồi 'already'; id lạ 404; danh sách thấy reviewed", async () => {
    assert.deepEqual((await call(`/api/ops/guru-feedback/${fbId}/reviewed`, "POST")).body, { ok: true, already: false });
    assert.deepEqual((await call(`/api/ops/guru-feedback/${fbId}/reviewed`, "POST")).body, { ok: true, already: true });
    assert.equal((await call("/api/ops/guru-feedback/999999/reviewed", "POST")).status, 404);
    assert.equal((await call("/api/ops/guru-feedback/abc/reviewed", "POST")).status, 400);
    assert.equal((await call("/api/ops/guru-feedback")).body.items[0].reviewed, true);
  });
  it("cần phiên dashboard", async () => {
    assert.equal((await app.request("/api/ops/guru-feedback")).status, 401);
    assert.equal((await app.request(`/api/ops/guru-feedback/${fbId}/reviewed`, { method: "POST" })).status, 401);
  });
});
