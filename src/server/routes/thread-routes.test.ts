import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

/**
 * API /api/threads - riêng phần MỚI: nút "Backup sâu" (backup-deep).
 *
 * Scope CHỈ input-validation (400/404) - happy path đụng LLM thật qua
 * `defaultGenerator` nếu không tiêm `generate`, nên logic nghiệp vụ (kể cả
 * nhánh có `generate` giả) đã được phủ đủ ở `memory-backup.test.ts`.
 */

let dataDir: string;
let app: Hono;
let sessionCookie: string;

const PASSWORD = "mat-khau-thread-routes-123";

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

describe("POST /api/threads/:threadId/backup-deep", () => {
  it("400 khi thiếu accountId", async () => {
    const res = await authed("/api/threads/thread-x/backup-deep", { method: "POST" });
    assert.equal(res.status, 400);
  });

  it("404 khi thread không tồn tại", async () => {
    const res = await authed("/api/threads/thread-la/backup-deep?accountId=acc-1", { method: "POST" });
    assert.equal(res.status, 404);
  });
});
