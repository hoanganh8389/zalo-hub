/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 02:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H4 — thẻ "Ghi nhớ dài hạn ở website" của một số + cờ "chờ lên website" trên từng fact
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
const ACC = "acc-mem-h4";
const UID = "8123456789";

before(async () => {
  dataDir = setupTestEnv();
  const acc = await import("../../config/account-store.js");
  await acc.createAccount({ id: ACC, label: "Số thử" });
  const memory = await import("../../conversation/memory-store.js");
  await memory.saveMemoryFact({ accountId: ACC, subjectId: UID, content: "Khách dị ứng hải sản", learnedInThreadId: UID, learnedInGroup: false, pendingPush: true });
  await memory.saveMemoryFact({ accountId: ACC, subjectId: UID, content: "Khách hay hỏi buổi tối", learnedInThreadId: UID, learnedInGroup: false });
});
after(async () => {
  const database = await import("../../conversation/database.js");
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("memory routes - MEM-H4", () => {
  it("site-status: số không có owner agent ⇒ không hỏi website, đếm điều ở cell / chờ đẩy, không lộ UID", async () => {
    const { memoryRoutes } = await import("./memory-routes.js");
    const res = await memoryRoutes.request(`/site-status?accountId=${ACC}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.deepEqual(body, { ownerAgent: false, uidVerified: false, listing: "no_owner", tools: { save: false, recall: false, forget: false }, pending: 1, onCell: 2 });
    assert.doesNotMatch(JSON.stringify(body), new RegExp(UID));
    assert.equal((await memoryRoutes.request("/site-status")).status, 400);
    assert.equal((await memoryRoutes.request("/site-status?accountId=khong-co")).status, 404);
  });

  it("danh sách fact mang pendingPush", async () => {
    const { memoryRoutes } = await import("./memory-routes.js");
    const items = ((await (await memoryRoutes.request(`/?accountId=${ACC}`)).json()) as { items: { content: string; pendingPush: boolean }[] }).items;
    assert.equal(items.find((m) => m.content === "Khách dị ứng hải sản")?.pendingPush, true);
    assert.equal(items.find((m) => m.content === "Khách hay hỏi buổi tối")?.pendingPush, false);
  });
});
