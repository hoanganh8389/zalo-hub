import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * PHASE-0.91 doc 61 SP-B - `/api/schedule` as a tree (R-CLIENT-TREE): counts, worst state, group by TARGET channel
 * (a fanpage series sits under Facebook although it was set in the owner's Zalo chat), status filters, tenant content
 * hidden, "tắt lịch của kênh", the 24-hour window of a chart bar.
 */

let dataDir: string;
let app: Hono;
let cookie: string;
const PASSWORD = "mat-khau-schedule-tree-123";
const EVERY_30 = { kind: "every", minutes: 30 } as const;

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;

  const { getDb, nowIso } = await import("../../db/index.js");
  const { createAccount } = await import("../../config/account-store.js");
  const store = await import("../../scheduler/scheduled-job-store.js");
  const now = nowIso();
  await getDb().run(
    "INSERT INTO tenants (key_id, client_instance_id, callback_url, status, config_version, created_at, updated_at) VALUES (37, 'ci_minhan', 'https://nhakhoaminhan.vn/cb', 'active', 0, ?, ?)",
    [now, now],
  );
  await createAccount({ id: "0562608899", label: "0562 608 899", tenantId: 37 });
  await createAccount({ id: "local-1", label: "Số cell", tenantId: 0 });
  const mk = (accountId: string, name: string, target?: { platform: string; channelRef: string }) =>
    store.createJob({ accountId, threadId: "uid-1", threadType: 0, name, kind: "message", payload: "nội dung riêng", schedule: EVERY_30, createdBy: "x", target });
  const a = await mk("0562608899", "Nhắc gọi khách");
  await mk("0562608899", "Đăng bài 15h", { platform: "fb", channelRef: "page-8841" });
  await mk("local-1", "Nhắc cell");
  // one job in error, one switched off
  await store.markRun(a.id, "error", "phiên Zalo hết hạn");
  const off = await mk("0562608899", "Đã tắt");
  await store.setEnabled("0562608899", "uid-1", off.id, false);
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

describe("/api/schedule tree (R-CLIENT-TREE)", () => {
  it("summary: active, attention, load24h over 24 buckets", async () => {
    const { body } = await get("/api/schedule/summary");
    assert.equal(body.active, 3);
    assert.deepEqual(body.attention, { error: 1, blocked: 0 });
    const load = body.load24h as number[];
    assert.equal(load.length, 24);
    assert.equal(load.reduce((s, n) => s + n, 0), 3);
    assert.equal(body.clients, 2);
  });

  it("tenants: client label, worst state, attention first", async () => {
    const { body } = await get("/api/schedule/tenants");
    const items = body.items as { tenantId: number; worst: string; enabled: number; client: { label: string } }[];
    assert.equal(items[0]!.tenantId, 37, "client with an error comes first");
    assert.equal(items[0]!.worst, "error");
    assert.equal(items[0]!.enabled, 2);
    assert.equal(items[0]!.client.label, "nhakhoaminhan.vn · k-37");
  });

  it("channels: fanpage series under Facebook, reminder under Zalo with the number label", async () => {
    const { body } = await get("/api/schedule/channels?tenant=37");
    const groups = body.groups as { group: string; channels: { channelRef: string; label: string; total: number }[] }[];
    const by = Object.fromEntries(groups.map((g) => [g.group, g.channels]));
    assert.equal(by.facebook![0]!.channelRef, "page-8841");
    assert.equal(by.zalo![0]!.label, "0562 608 899");
    assert.equal(by.zalo![0]!.total, 2);
  });

  it("jobs of a channel: content hidden, status filters", async () => {
    const all = await get("/api/schedule?tenant=37&channel=0562608899");
    const items = all.body.items as { name: string; payload: string; redacted?: boolean }[];
    assert.equal(items.length, 2);
    assert.ok(items.every((j) => j.redacted === true && j.name !== "Nhắc gọi khách" && j.payload !== "nội dung riêng"));
    assert.equal(((await get("/api/schedule?tenant=37&channel=0562608899&status=attention")).body.items as unknown[]).length, 1);
    assert.equal(((await get("/api/schedule?tenant=37&channel=0562608899&status=off")).body.items as unknown[]).length, 1);
    assert.equal(((await get("/api/schedule?tenant=37&channel=page-8841&group=facebook")).body.items as unknown[]).length, 1);
  });

  it("search: phone, key, job id prefix", async () => {
    assert.equal(((await get("/api/schedule/tenants?q=0562%20608")).body.items as unknown[]).length, 1);
    assert.equal(((await get("/api/schedule/tenants?q=k-37")).body.items as unknown[]).length, 1);
  });

  it("disable a channel turns off every enabled job of that account", async () => {
    const res = await app.request("/api/schedule/channels/0562608899/disable", { method: "POST", headers: { cookie } });
    assert.equal(((await res.json()) as { disabled: number }).disabled, 2);
    assert.equal(((await get("/api/schedule?tenant=37&channel=0562608899&status=active")).body.items as unknown[]).length, 0);
    assert.equal((await app.request("/api/schedule/channels/khong-co/disable", { method: "POST", headers: { cookie } })).status, 404);
  });

  it("hourWindow: next occurrence of a bot-time-zone hour within 24 hours", async () => {
    const { hourWindow } = await import("./schedule-routes.js");
    const now = Date.parse("2026-10-04T03:20:00.000Z"); // 10:20 in Asia/Ho_Chi_Minh
    assert.deepEqual(hourWindow(15, now, "Asia/Ho_Chi_Minh"), { from: "2026-10-04T08:00:00.000Z", to: "2026-10-04T09:00:00.000Z" });
    assert.deepEqual(hourWindow(10, now, "Asia/Ho_Chi_Minh"), { from: "2026-10-04T03:20:00.000Z", to: "2026-10-04T04:00:00.000Z" });
    assert.equal(hourWindow(24, now, "Asia/Ho_Chi_Minh"), null);
  });
});
