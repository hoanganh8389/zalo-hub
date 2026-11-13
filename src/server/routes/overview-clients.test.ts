/**
 * Bizcity Central Brain - /api/overview/clients: "Theo client" của trang Tổng quan (CELL-CLIENT-DOMAIN).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — grouping, labels from the site host, zero rows, admin auth
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-overview-clients-123";
let dataDir: string;
let app: Hono;
let cookie: string;

type Row = {
  client: { tenantId: number; key: string; domain: string; label: string };
  channels: { total: number; online: number };
  messagesToday: number;
  agentTurnsToday: number;
  tokensToday: { in: number; out: number };
  sessionsActive: number;
  lastActivityAt: string | null;
  errorsToday: number;
};

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const xem = async () => {
  const { clearTreeCache } = await import("../tree-cache.js");
  clearTreeCache("overview");
  const r = await app.request("/api/overview/clients", { headers: { cookie } });
  assert.equal(r.status, 200);
  return (await r.json()) as { items: Row[]; todayKey: string; timezone: string };
};

describe("GET /api/overview/clients", () => {
  it("cần đăng nhập dashboard", async () => {
    assert.equal((await app.request("/api/overview/clients")).status, 401);
  });

  it("chưa có gì ⇒ danh sách rỗng, kèm todayKey/timezone", async () => {
    const b = await xem();
    assert.deepEqual(b.items, []);
    assert.ok(b.todayKey && b.timezone);
  });

  it("một dòng mỗi client: domain từ host đã ghi, số liệu gộp theo tenant, sắp theo token", async () => {
    const { touchTenant } = await import("../../tenant/tenant-store.js");
    const { createAccount } = await import("../../config/account-store.js");
    const { recordThreadActivity, markThreadTurn } = await import("../../conversation/thread-store.js");
    const { openAgentTurn, finishAgentTurn } = await import("../../conversation/usage-store.js");
    const { appendMessage } = await import("../../conversation/history-store.js");

    await touchTenant(37, "ci_37", "www.shop-huong.vn");
    await touchTenant(41, "ci_41");
    await touchTenant(55, "ci_55", "im-lang.vn");
    await createAccount({ id: "0900000037", label: "Số 37", tenantId: 37 });
    await createAccount({ id: "web-37", label: "Web 37", tenantId: 37 });
    await createAccount({ id: "0900000041", label: "Số 41", tenantId: 41 });
    await createAccount({ id: "cell-1", label: "Số cell", tenantId: 0 });

    await recordThreadActivity({ accountId: "0900000037", threadId: "u-1", threadType: 0, displayName: "A", lastSenderName: "A" });
    await recordThreadActivity({ accountId: "0900000037", threadId: "u-2", threadType: 0, displayName: "B", lastSenderName: "B" });
    await markThreadTurn("0900000037", "u-2", { status: "error", role: "customer" });
    await recordThreadActivity({ accountId: "0900000041", threadId: "u-3", threadType: 0, displayName: "C", lastSenderName: "C" });
    await appendMessage("0900000037", "u-1", { role: "user", content: "xin chào" });
    await appendMessage("0900000037", "u-1", { role: "assistant", content: "chào" });
    await appendMessage("0900000041", "u-3", { role: "user", content: "hi" });
    const t = await openAgentTurn("0900000037", "u-1");
    await finishAgentTurn(t, { inputTokens: 100, outputTokens: 40, totalTokens: 140, steps: 1 });

    const { items } = await xem();
    assert.deepEqual(items.map((r) => r.client.tenantId), [37, 41, 0, 55]);
    const k37 = items[0]!;
    assert.equal(k37.client.label, "shop-huong.vn · k-37");
    assert.deepEqual(k37.channels, { total: 2, online: 1 }); // web home online, Zalo number not running
    assert.equal(k37.messagesToday, 2);
    assert.equal(k37.agentTurnsToday, 1);
    assert.deepEqual(k37.tokensToday, { in: 100, out: 40 });
    assert.equal(k37.sessionsActive, 2);
    assert.equal(k37.errorsToday, 1);
    assert.ok(k37.lastActivityAt);
    const k41 = items[1]!;
    assert.equal(k41.client.label, "k-41");
    assert.equal(k41.client.domain, "");
    assert.equal(k41.messagesToday, 1);
    assert.equal(items[2]!.client.label, "Số của cell");
    const k55 = items[3]!;
    assert.equal(k55.client.domain, "im-lang.vn");
    assert.deepEqual({ ...k55, client: undefined, lastActivityAt: null }, {
      client: undefined,
      channels: { total: 0, online: 0 },
      messagesToday: 0,
      agentTurnsToday: 0,
      tokensToday: { in: 0, out: 0 },
      sessionsActive: 0,
      lastActivityAt: null,
      errorsToday: 0,
      ledgerToday: null, // [2026-10-13 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C2
    });
    assert.equal(k55.lastActivityAt, null);
  });

  it("tenant đã xoá và không hoạt động thì không hiện", async () => {
    const { setTenantStatus } = await import("../../tenant/tenant-store.js");
    await setTenantStatus(55, "deleted");
    assert.ok(!(await xem()).items.some((r) => r.client.tenantId === 55));
  });
});
