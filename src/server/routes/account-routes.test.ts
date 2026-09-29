import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * API /api/accounts - riêng phần MỚI: nút "Sao lưu" 1-click (backup-memory).
 * Mirror cấu trúc `agent-routes.test.ts` (buildDashboardApp + login lấy cookie).
 */

let dataDir: string;
let app: Hono;
let sessionCookie: string;

const PASSWORD = "mat-khau-account-routes-123";

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();

  const login = await app.request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password: PASSWORD }),
    headers: { "content-type": "application/json" },
  });
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0]!;
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

const authed = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { ...init.headers, cookie: sessionCookie } });

describe("POST /api/accounts/:id/backup-memory", () => {
  it("404 khi account không tồn tại", async () => {
    const res = await authed("/api/accounts/khong-ton-tai/backup-memory", { method: "POST" });
    assert.equal(res.status, 404);
  });

  it("happy path: thăng cấp chat 1-1 có summary, trả đúng số đếm", async () => {
    await authed("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ id: "acc-backup-test", label: "Account test" }),
      headers: { "content-type": "application/json" },
    });

    const { recordThreadActivity, setThreadSummary } = await import("../../conversation/thread-store.js");
    const { ThreadType } = await import("zca-js");
    await recordThreadActivity({
      accountId: "acc-backup-test",
      threadId: "user-x",
      threadType: ThreadType.User,
      displayName: "X",
      lastSenderName: "X",
    });
    await setThreadSummary("acc-backup-test", "user-x", "Tóm tắt X", 0);

    const res = await authed("/api/accounts/acc-backup-test/backup-memory", { method: "POST" });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { promoted: number; unchanged: number; skippedGroups: number; skippedEmpty: number };
    assert.equal(body.promoted, 1);
    assert.equal(body.unchanged, 0);

    const { listMemories } = await import("../../conversation/memory-store.js");
    const facts = await listMemories({ accountId: "acc-backup-test" });
    assert.equal(facts.length, 1);
    assert.equal(facts[0]!.subjectId, "user-x");
  });
});

describe("GET /api/accounts/:id/export-memory", () => {
  it("404 khi account không tồn tại", async () => {
    const res = await authed("/api/accounts/khong-ton-tai/export-memory");
    assert.equal(res.status, 404);
  });

  it("happy path: trả đúng format/version + danh sách fact đã seed", async () => {
    await authed("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ id: "acc-export-test", label: "Account export" }),
      headers: { "content-type": "application/json" },
    });
    const { saveMemoryFact } = await import("../../conversation/memory-store.js");
    await saveMemoryFact({
      accountId: "acc-export-test",
      subjectId: "user-y",
      content: "Fact xuất thử",
      learnedInThreadId: "user-y",
      learnedInGroup: false,
    });

    const res = await authed("/api/accounts/acc-export-test/export-memory");
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      format: string;
      version: number;
      accountId: string;
      facts: { subjectId: string; content: string }[];
    };
    assert.equal(body.format, "zalo-agent-memory-backup");
    assert.equal(body.version, 1);
    assert.equal(body.accountId, "acc-export-test");
    assert.equal(body.facts.length, 1);
    assert.equal(body.facts[0]!.subjectId, "user-y");
    assert.equal(body.facts[0]!.content, "Fact xuất thử");
  });
});

describe("POST /api/accounts/:id/import-memory", () => {
  it("404 khi account không tồn tại", async () => {
    const res = await authed("/api/accounts/khong-ton-tai/import-memory", {
      method: "POST",
      body: JSON.stringify({ format: "zalo-agent-memory-backup", version: 1, facts: [] }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 404);
  });

  it("400 khi format/version sai", async () => {
    await authed("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ id: "acc-import-test", label: "Account import" }),
      headers: { "content-type": "application/json" },
    });
    const res = await authed("/api/accounts/acc-import-test/import-memory", {
      method: "POST",
      body: JSON.stringify({ format: "sai-dinh-dang", version: 1, facts: [] }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res.status, 400);
  });

  it("happy path: import mới -> imported, import lại y hệt -> unchanged (dedup), vào ĐÚNG account đích", async () => {
    await authed("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ id: "acc-import-dich", label: "Account đích" }),
      headers: { "content-type": "application/json" },
    });

    const payload = {
      format: "zalo-agent-memory-backup",
      version: 1,
      facts: [
        { subjectId: "user-a", content: "Fact A", learnedInThreadId: "user-a", learnedInGroup: false },
        { subjectId: "user-b", content: "Fact B", learnedInThreadId: "user-b", learnedInGroup: false },
      ],
    };

    type ImportResponse = {
      imported: number; unchanged: number; total: number;
      groupsCreated: number; groupsMerged: number; groupsTotal: number;
    };

    const res1 = await authed("/api/accounts/acc-import-dich/import-memory", {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
    });
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as ImportResponse;
    assert.equal(body1.imported, 2);
    assert.equal(body1.unchanged, 0);
    assert.equal(body1.total, 2);
    assert.equal(body1.groupsTotal, 0);

    const res2 = await authed("/api/accounts/acc-import-dich/import-memory", {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "content-type": "application/json" },
    });
    const body2 = (await res2.json()) as ImportResponse;
    assert.equal(body2.imported, 0);
    assert.equal(body2.unchanged, 2);

    const { listMemories } = await import("../../conversation/memory-store.js");
    const facts = await listMemories({ accountId: "acc-import-dich" });
    assert.equal(facts.length, 2);
    // Không lẫn vào account nào khác đã tạo trong các test trước
    assert.equal((await listMemories({ accountId: "acc-export-test" })).some((f) => f.content === "Fact A"), false);
  });

  it("phần groups: export account có nhóm -> import vào account khác -> tạo dòng thread mới với đúng summary", async () => {
    await authed("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ id: "acc-nhom-nguon", label: "Account có nhóm" }),
      headers: { "content-type": "application/json" },
    });
    await authed("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ id: "acc-nhom-dich", label: "Account đích nhóm" }),
      headers: { "content-type": "application/json" },
    });

    const { recordThreadActivity, setThreadSummary, getThreadSummary } = await import("../../conversation/thread-store.js");
    const { ThreadType } = await import("zca-js");
    await recordThreadActivity({
      accountId: "acc-nhom-nguon",
      threadId: "nhom-http-test",
      threadType: ThreadType.Group,
      displayName: "Nhóm HTTP test",
      lastSenderName: "Ai đó",
    });
    await setThreadSummary("acc-nhom-nguon", "nhom-http-test", "Tóm tắt nhóm qua HTTP", 0);

    const exportRes = await authed("/api/accounts/acc-nhom-nguon/export-memory");
    const exported = (await exportRes.json()) as {
      facts: unknown[];
      groups: { threadId: string; threadType: number; displayName: string; summary: string }[];
    };
    assert.equal(exported.groups.length, 1);
    assert.equal(exported.groups[0]!.summary, "Tóm tắt nhóm qua HTTP");

    const importRes = await authed("/api/accounts/acc-nhom-dich/import-memory", {
      method: "POST",
      body: JSON.stringify({ format: "zalo-agent-memory-backup", version: 1, facts: [], groups: exported.groups }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(importRes.status, 200);
    const imported = (await importRes.json()) as { groupsCreated: number; groupsMerged: number; groupsTotal: number };
    assert.equal(imported.groupsCreated, 1);
    assert.equal(imported.groupsMerged, 0);
    assert.equal(imported.groupsTotal, 1);

    assert.equal((await getThreadSummary("acc-nhom-dich", "nhom-http-test")).summary, "Tóm tắt nhóm qua HTTP");
  });
});
