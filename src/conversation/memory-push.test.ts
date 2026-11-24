/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-8 — đẩy pending_push về client: chỉ khi site có memory.save, ok ⇒ hạ cờ, lỗi ⇒ giữ
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let push: typeof import("./memory-push.js");
let memory: typeof import("./memory-store.js");
let db: typeof import("../db/index.js");
let database: typeof import("./database.js");
const ACC = "1711111111111";
const OWNER = "ab".repeat(32);

before(async () => {
  dataDir = setupTestEnv();
  db = await import("../db/index.js");
  await db.getDb().run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", [ACC, "Số thử", "t123:default", 123, new Date().toISOString()]);
  const reg = await import("../tenant/tenant-registry.js");
  await reg.loadTenantRegistry();
  push = await import("./memory-push.js");
  memory = await import("./memory-store.js");
  database = await import("./database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const acc = { id: ACC, tenantId: 123, ownerAgent: { enabled: true, principal: { userHash: OWNER, modes: [], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } } as never;
const pending = async () => Number((await db.getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM memories WHERE account_id = ? AND pending_push = 1", [ACC]))?.n ?? 0);

describe("bizcityPushPendingMemories (S94-MEM-8)", () => {
  it("site chưa có memory.save ⇒ không gọi, cờ giữ nguyên", async () => {
    await memory.saveMemoryFact({ accountId: ACC, subjectId: "8123456789", content: "Khách A thích size M", learnedInThreadId: "8123456789", learnedInGroup: false, pendingPush: true });
    await memory.saveMemoryFact({ accountId: ACC, subjectId: "9123456789", content: "Nhóm chốt đi Đà Lạt", learnedInThreadId: "9123456789", learnedInGroup: true, pendingPush: true });
    await memory.saveMemoryFact({ accountId: ACC, subjectId: "8123456789", content: "Fact cũ không chờ", learnedInThreadId: "8123456789", learnedInGroup: false });
    let calls = 0;
    const r = await push.bizcityPushPendingMemories({ accounts: async () => [acc], hasTool: async () => false, call: async () => (calls++, { ok: true } as never) });
    assert.equal(calls, 0);
    assert.equal(r.skipped_no_tool, 2);
    assert.equal(await pending(), 2);
  });

  // [2026-10-08 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H1 — điều về NHÓM ở lại cell (site chỉ giữ ghi nhớ của một người)
  it("site có tool: gửi đúng contact + kind; ok ⇒ hạ cờ, lỗi ⇒ giữ; điều về nhóm ở lại cell", async () => {
    await memory.saveMemoryFact({ accountId: ACC, subjectId: "8222222222", content: "Khách B hẹn thứ bảy", learnedInThreadId: "8222222222", learnedInGroup: false, pendingPush: true });
    const sent: Record<string, unknown>[] = [];
    let n = 0;
    const r = await push.bizcityPushPendingMemories({
      accounts: async () => [acc],
      hasTool: async () => true,
      call: async (scope, args) => {
        assert.equal(scope.principalHash, OWNER);
        assert.equal(scope.keyId, 123);
        sent.push(args);
        return (n++ === 0 ? { ok: true, result: {} } : { ok: false, kind: "timeout" }) as never;
      },
    });
    assert.deepEqual(r, { accounts: 1, pushed: 1, skipped_no_tool: 0, failed: 1, kept_on_cell: 1 });
    assert.deepEqual(sent[0], { text: "Khách A thích size M", about: "sender", kind: "explicit", contact: { platform: "zalo", channel_ref: ACC, platform_uid: "8123456789" }, source: "cell_pending_push" });
    assert.equal(sent.length, 2, "điều về nhóm không gửi");
    assert.ok(sent.every((x) => x.about === "sender"));
    assert.equal(await pending(), 1, "chỉ còn điều gửi lỗi chờ lần sau");
  });

  it("số không có owner agent ⇒ không đẩy (không có principal để ghi thay)", async () => {
    let asked = 0;
    const r = await push.bizcityPushPendingMemories({ accounts: async () => [{ id: ACC, tenantId: 123, ownerAgent: null } as never], hasTool: async () => (asked++, true) });
    assert.equal(asked, 0);
    assert.equal(r.accounts, 0);
  });
});
