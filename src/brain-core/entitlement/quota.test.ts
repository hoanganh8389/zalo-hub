import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { ToolCapability } from "./schema.js";

let dataDir: string;
let quota: typeof import("./quota.js");
let counters: typeof import("../usage/counters.js");
let toolUsage: typeof import("../usage/tool-usage.js");
let database: typeof import("../../conversation/database.js");

const TZ = "Asia/Ho_Chi_Minh";
// `new Date()` thay vì mốc cố định: `seed()` ghi qua `recordToolUsage()`, hàm đó tự đóng dấu ngày
// bằng ĐỒNG HỒ THẬT (không nhận `now` tiêm vào, đúng mọi lời gọi thật trong lượt agent) - khoá NOW ở
// một ngày cụ thể từng đúng tình cờ vì lúc viết test trùng ngày hệ thống, rồi vỡ đúng vào ngày hôm
// sau (phát hiện 2026-10-01). Dùng đồng hồ thật cho cả hai phía thì luôn khớp ngày với nhau.
const NOW = new Date();

before(async () => {
  dataDir = setupTestEnv();
  quota = await import("./quota.js");
  counters = await import("../usage/counters.js");
  toolUsage = await import("../usage/tool-usage.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  counters.resetUnitsCache();
  counters.resetThreadUnitsCache();
});

const CAP_DAY_20: ToolCapability = { allowed: true, per_day: 20 };
const CAP_THREAD_3: ToolCapability = { allowed: true, per_thread_day: 3 };

/** Ghi N dòng tool_usage 1-unit cho một (tenant, account, thread, tool) - mô phỏng N lời gọi đã xong */
async function seed(tenantId: number, accountId: string, threadId: string, tool: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await toolUsage.recordToolUsage({
      tenantId,
      accountId,
      threadId,
      callId: `seed-${threadId}-${i}`,
      tool,
      provider: "openrouter",
      unit: "image",
      units: 1,
      providerCostUsd: null,
      latencyMs: 10,
      ok: true,
    });
  }
}

describe("checkQuota (Z3 + Z4.4 - đọc từ tool_usage/tenant_usage_counters, không tự ghi)", () => {
  it("19/20 + 1 ⇒ ok (không chạm trần)", async () => {
    await counters.addUnits({ tenantId: 10, tool: "create_image", units: 19, isError: false, now: NOW, tz: TZ });
    const r = await quota.checkQuota({ tenantId: 10, accountId: "acc", threadId: "t1", tool: "create_image", wantUnits: 1, cap: CAP_DAY_20, now: NOW, tz: TZ });
    assert.deepEqual(r, { ok: true });
  });

  it("20/20 + 1 ⇒ tool_quota_reached scope=day", async () => {
    await counters.addUnits({ tenantId: 11, tool: "create_image", units: 20, isError: false, now: NOW, tz: TZ });
    const r = await quota.checkQuota({ tenantId: 11, accountId: "acc", threadId: "t1", tool: "create_image", wantUnits: 1, cap: CAP_DAY_20, now: NOW, tz: TZ });
    assert.deepEqual(r, { ok: false, code: "tool_quota_reached", scope: "day", limit: 20, used: 20 });
  });

  it("per_thread_day 3 (đọc từ tool_usage, Z4.4): khách thứ 2 (thread khác) không bị tính chung với khách thứ 1", async () => {
    await seed(12, "acc", "khach-a", "create_image", 3);
    const chanA = await quota.checkQuota({ tenantId: 12, accountId: "acc", threadId: "khach-a", tool: "create_image", wantUnits: 1, cap: CAP_THREAD_3, now: NOW, tz: TZ });
    assert.deepEqual(chanA, { ok: false, code: "tool_quota_reached", scope: "thread_day", limit: 3, used: 3 });

    const chanB = await quota.checkQuota({ tenantId: 12, accountId: "acc", threadId: "khach-b", tool: "create_image", wantUnits: 1, cap: CAP_THREAD_3, now: NOW, tz: TZ });
    assert.equal(chanB.ok, true, "khách B (thread khác) chưa dùng lần nào, không bị tính chung với A");
  });

  it("per_thread_day: 2/3 + 1 ⇒ ok (chưa chạm trần)", async () => {
    await seed(15, "acc", "khach-c", "create_image", 2);
    const r = await quota.checkQuota({ tenantId: 15, accountId: "acc", threadId: "khach-c", tool: "create_image", wantUnits: 1, cap: CAP_THREAD_3, now: NOW, tz: TZ });
    assert.deepEqual(r, { ok: true });
  });

  it("không có per_day/per_thread_day trong cap ⇒ luôn ok (tool không có trần theo khách/ngày)", async () => {
    const r = await quota.checkQuota({ tenantId: 13, accountId: "acc", threadId: "t1", tool: "search_arxiv", wantUnits: 1, cap: { allowed: true }, now: NOW, tz: TZ });
    assert.deepEqual(r, { ok: true });
  });

  it("cả per_day lẫn per_thread_day cùng có - per_day chặn trước nếu chạm trần trước", async () => {
    const cap: ToolCapability = { allowed: true, per_day: 1, per_thread_day: 5 };
    await counters.addUnits({ tenantId: 14, tool: "create_video", units: 1, isError: false, now: NOW, tz: TZ });
    const r = await quota.checkQuota({ tenantId: 14, accountId: "acc", threadId: "t1", tool: "create_video", wantUnits: 1, cap, now: NOW, tz: TZ });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.scope, "day");
  });

  it("checkQuota KHÔNG tự ghi nhận - gọi lặp lại nhiều lần không tự tăng used (chỉ recordToolUsage mới ghi)", async () => {
    const cap = CAP_THREAD_3;
    await quota.checkQuota({ tenantId: 16, accountId: "acc", threadId: "khach-d", tool: "create_image", wantUnits: 1, cap, now: NOW, tz: TZ });
    await quota.checkQuota({ tenantId: 16, accountId: "acc", threadId: "khach-d", tool: "create_image", wantUnits: 1, cap, now: NOW, tz: TZ });
    const r = await quota.checkQuota({ tenantId: 16, accountId: "acc", threadId: "khach-d", tool: "create_image", wantUnits: 1, cap, now: NOW, tz: TZ });
    assert.equal(r.ok, true, "3 lần kiểm không ghi gì - vẫn còn nguyên trần");
  });
});
