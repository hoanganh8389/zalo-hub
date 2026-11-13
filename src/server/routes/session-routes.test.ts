import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * PHASE-0.91 doc 81 SS-B - `/api/sessions` (R-CLIENT-TREE): tree counts, platform-group filter, Messenger + comments of
 * one page = one channel, tenant content hidden (role + 4-char tail, Q91-21), fixed number of queries per page.
 */

let dataDir: string;
let app: Hono;
let cookie: string;
const PASSWORD = "mat-khau-session-routes-123";

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;

  const { getDb, nowIso } = await import("../../db/index.js");
  const { createAccount } = await import("../../config/account-store.js");
  const { recordThreadActivity, markThreadTurn } = await import("../../conversation/thread-store.js");
  const { openAgentTurn, finishAgentTurn } = await import("../../conversation/usage-store.js");
  const now = nowIso();
  await getDb().run(
    "INSERT INTO tenants (key_id, client_instance_id, callback_url, status, config_version, created_at, updated_at) VALUES (37, 'ci_minhan', 'https://nhakhoaminhan.vn/wp-json/x', 'active', 0, ?, ?)",
    [now, now],
  );
  await createAccount({ id: "0562608899", label: "0562 608 899", tenantId: 37 });
  await createAccount({ id: "local-1", label: "Số cell", tenantId: 0 });

  const act = (accountId: string, threadId: string, threadType = 0, platform?: string, channelRef?: string) =>
    recordThreadActivity({ accountId, threadId, threadType, displayName: "Nguyễn Văn Khách", lastSenderName: "Khách", platform, channelRef });
  await act("0562608899", "uid-owner-1201");
  await act("0562608899", "uid-cust-4819");
  await act("0562608899", "grp-5826", 1);
  await act("0562608899", "web:gpt:39", 0, "wp", "ci_minhan");
  await act("0562608899", "psid-3307", 0, "messenger", "page-8841");
  await act("0562608899", "post1#cmt7720", 0, "fb", "page-8841");
  await act("local-1", "uid-local", 0);
  await markThreadTurn("0562608899", "uid-owner-1201", { status: "ok", role: "owner" });
  await markThreadTurn("0562608899", "uid-cust-4819", { status: "error", role: "customer" });
  const t = await openAgentTurn("0562608899", "uid-owner-1201");
  await finishAgentTurn(t, { inputTokens: 100, outputTokens: 50, totalTokens: 150, steps: 1 });
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const get = async (path: string) => {
  const res = await app.request(path, { headers: { cookie } });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("/api/sessions (R-CLIENT-TREE)", () => {
  it("summary: counts by platform group + clients/channels + attention", async () => {
    const { body } = await get("/api/sessions/summary?range=7d");
    assert.equal(body.active, 7);
    assert.deepEqual(body.byGroup, { zalo: 4, web: 1, facebook: 2 });
    assert.equal(body.clients, 2);
    assert.equal((body.attention as { failedTurns: number }).failedTurns, 1);
    assert.equal(body.tokens, 150);
  });

  it("tenants: one row per client with the shared label (domain · key)", async () => {
    const { body } = await get("/api/sessions/tenants?range=7d");
    const items = body.items as { tenantId: number; sessions: number; tokens: number; client: { label: string } }[];
    const t37 = items.find((i) => i.tenantId === 37)!;
    assert.equal(t37.sessions, 6);
    assert.equal(t37.tokens, 150);
    assert.equal(t37.client.label, "nhakhoaminhan.vn · k-37");
    assert.equal(items.find((i) => i.tenantId === 0)?.sessions, 1);
  });

  it("search k-37 / phone / domain", async () => {
    assert.equal(((await get("/api/sessions/tenants?q=k-37")).body.items as unknown[]).length, 1);
    assert.equal(((await get("/api/sessions/tenants?q=0562%20608")).body.items as unknown[]).length, 1);
    assert.equal(((await get("/api/sessions/tenants?q=nhakhoa")).body.items as unknown[]).length, 1);
  });

  it("channels: Zalo number, web site, ONE Facebook page for Messenger + comments", async () => {
    const { body } = await get("/api/sessions/channels?tenant=37&range=7d");
    const groups = body.groups as { group: string; channels: { channelRef: string; label: string; sessions: number; platforms: string[] }[] }[];
    const by = Object.fromEntries(groups.map((g) => [g.group, g.channels]));
    assert.equal(by.zalo![0]!.label, "0562 608 899");
    assert.equal(by.zalo![0]!.sessions, 3);
    assert.equal(by.web![0]!.label, "nhakhoaminhan.vn");
    assert.equal(by.facebook!.length, 1);
    assert.deepEqual(by.facebook![0]!.platforms.sort(), ["fb", "messenger"]);
    assert.equal(by.facebook![0]!.sessions, 2);
  });

  it("sessions of a channel: tenant names hidden (role + tail), surface, usage", async () => {
    const { body } = await get("/api/sessions?tenant=37&channel=0562608899&range=7d");
    const items = body.items as { threadId: string; displayName: string; surface: string; tokens: number; redacted?: boolean }[];
    assert.equal(items.length, 3);
    const owner = items.find((i) => i.threadId === "uid-owner-1201")!;
    assert.equal(owner.displayName, "Chủ · …1201");
    assert.equal(owner.tokens, 150);
    assert.equal(owner.redacted, true);
    assert.equal(items.find((i) => i.threadId === "grp-5826")!.displayName, "Nhóm khách · …5826");
    assert.equal(items.find((i) => i.threadId === "grp-5826")!.surface, "group");
    assert.ok(items.every((i) => !i.displayName.includes("Nguyễn")));
  });

  it("filters: group=facebook, role=owner_agent, bot=error", async () => {
    assert.equal(((await get("/api/sessions?tenant=37&channel=page-8841&group=facebook")).body.items as unknown[]).length, 2);
    assert.equal(((await get("/api/sessions?tenant=37&channel=0562608899&role=owner_agent")).body.items as unknown[]).length, 1);
    assert.equal(((await get("/api/sessions?tenant=37&channel=0562608899&bot=error")).body.items as unknown[]).length, 1);
  });

  it("400 without tenant / channel", async () => {
    assert.equal((await get("/api/sessions/channels")).status, 400);
    assert.equal((await get("/api/sessions?tenant=37")).status, 400);
  });
});
