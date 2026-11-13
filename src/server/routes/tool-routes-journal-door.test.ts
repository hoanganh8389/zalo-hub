/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:23 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C2 — GET /api/tools/journal-door: four R-ERROR-UX fields, door states, jobs_7d, read-only
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let app: Hono;
let sessionCookie: string;
const PASSWORD = "mat-khau-journal-door-131";
const ACC = "acc-door-131";

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0]!;
  await (await import("../../config/account-store.js")).createAccount({ id: ACC, label: "Số test cửa", tenantId: 131 });
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const authed = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...init.headers, cookie: sessionCookie } });

describe("GET /api/tools/journal-door (S131-C2)", () => {
  it("thiếu account ⇒ 400 với bốn trường R-ERROR-UX", async () => {
    const res = await authed("/api/tools/journal-door");
    assert.equal(res.status, 400);
    const j = (await res.json()) as { error: { code: string; message: string; hint: string; help_code: string } };
    assert.equal(j.error.code, "query_invalid");
    for (const k of ["message", "hint", "help_code"]) assert.ok((j.error as Record<string, string>)[k]);
  });

  it("account lạ ⇒ 404 account_not_found", async () => {
    const res = await authed("/api/tools/journal-door?account=khong-co");
    assert.equal(res.status, 404);
    assert.equal(((await res.json()) as { error: { code: string } }).error.code, "account_not_found");
  });

  it("số chưa bật trợ lý chủ ⇒ door unread (site_tools_unread), say là câu cố định, jobs_7d = 0, không gọi site", async () => {
    const res = await authed(`/api/tools/journal-door?account=${ACC}`);
    assert.equal(res.status, 200);
    const j = (await res.json()) as { ok: true; owner_agent: boolean; door: { state: string; reason: string | null; from_site: boolean }; say: string; jobs_7d: number; checked_at: string };
    assert.equal(j.owner_agent, false);
    assert.equal(j.door.state, "unread");
    assert.equal(j.door.reason, "site_tools_unread");
    assert.equal(j.door.from_site, false);
    assert.ok(j.say.includes("CHƯA ghi được"));
    assert.equal(j.jobs_7d, 0);
    assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(j.checked_at));
  });

  // [2026-10-24 01:38 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — the 7-day sheet reads brain_api lines from agent_turns.meta
  it("GET /api/tools/journal-usage: thiếu account ⇒ 400; số chưa có lượt nào ⇒ 200, usage rỗng, không lỗi", async () => {
    assert.equal((await authed("/api/tools/journal-usage")).status, 400);
    assert.equal((await authed("/api/tools/journal-usage?account=khong-co")).status, 404);
    const res = await authed(`/api/tools/journal-usage?account=${ACC}`);
    assert.equal(res.status, 200);
    const j = (await res.json()) as { ok: true; usage: { days: number; turns: number; by_fn: Record<string, unknown>; last_error: unknown; truncated: boolean } };
    assert.equal(j.usage.days, 7);
    assert.equal(j.usage.turns, 0);
    assert.deepEqual(j.usage.by_fn, {});
    assert.equal(j.usage.last_error, null);
    assert.equal(j.usage.truncated, false);
  });

  it("chưa đăng nhập ⇒ 401", async () => {
    const res = await app.request(`/api/tools/journal-door?account=${ACC}`);
    assert.equal(res.status, 401);
  });
});
