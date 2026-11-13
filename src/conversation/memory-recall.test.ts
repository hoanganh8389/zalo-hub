/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 02:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — đầu lượt đọc ghi nhớ lâu dài của người nhắn từ client: owner agent của số + contact,
// đệm 10 phút, nhóm / site từ chối / lỗi ⇒ [] (lượt như cũ), gộp không trùng
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { bizcityForgetRecallCache, bizcityMergeMemoryFacts, bizcityRecallPersonMemory, bizcityResetRecallCacheForTest } from "./memory-recall.js";

const OWNER = "ab".repeat(32);
const ACC = "1711111111111";
const account = { id: ACC, tenantId: 123, ownerAgent: { enabled: true, principal: { userHash: OWNER, modes: [], uidVerifiedAt: null }, capture: { files: false, remember: false }, ownerKnowledgeRef: "", staff: [] } } as never;
const okFacts = (texts: string[]) => ({ ok: true, result: { structuredContent: { success: true, data: { facts: texts.map((text) => ({ text })), total: texts.length } } } }) as never;

describe("bizcityRecallPersonMemory (MEM-H3)", () => {
  beforeEach(() => bizcityResetRecallCacheForTest());

  it("lượt Zalo (kể cả khách) ⇒ owner agent của số + contact (số, UID); đệm lần hai", async () => {
    const calls: { scope: { principalHash: string; accountId: string }; args: Record<string, unknown> }[] = [];
    const deps = { hasTool: async () => true, call: async (scope: { principalHash: string; accountId: string }, _n: string, args: Record<string, unknown>) => (calls.push({ scope, args }), okFacts(["Khách A dị ứng hải sản"])) };
    const f = await bizcityRecallPersonMemory({ account, senderId: "8123456789", isGroup: false }, deps);
    assert.deepEqual(f, [{ subjectId: "8123456789", content: "Khách A dị ứng hải sản" }]);
    assert.equal(calls[0]!.scope.principalHash, OWNER);
    assert.deepEqual(calls[0]!.args.contact, { platform: "zalo", channel_ref: ACC, platform_uid: "8123456789" });
    await bizcityRecallPersonMemory({ account, senderId: "8123456789", isGroup: false }, deps);
    assert.equal(calls.length, 1, "lần hai trong 10 phút dùng bộ đệm");
    bizcityForgetRecallCache(ACC, { senderId: "8123456789" });
    await bizcityRecallPersonMemory({ account, senderId: "8123456789", isGroup: false }, deps);
    assert.equal(calls.length, 2, "lưu/sửa/bỏ xong thì đọc lại");
  });

  it("nhóm / phiên cô lập ⇒ không đọc", async () => {
    let n = 0;
    const deps = { hasTool: async () => true, call: async () => (n++, okFacts(["x"])) };
    assert.deepEqual(await bizcityRecallPersonMemory({ account, senderId: "8123456789", isGroup: true }, deps), []);
    assert.deepEqual(await bizcityRecallPersonMemory({ account, senderId: "8123456789", isGroup: false, isolated: true }, deps), []);
    assert.equal(n, 0);
  });

  it("site chưa có tool / từ chối (không phải quản trị) / lỗi ⇒ [] và không đệm", async () => {
    assert.deepEqual(await bizcityRecallPersonMemory({ account, senderId: "1", isGroup: false }, { hasTool: async () => false }), []);
    const denied = { ok: true, result: { isError: true, structuredContent: { success: false, error: { code: "MCP_SCOPE_DENIED", message: "cần quản trị viên" } } } } as never;
    let n = 0;
    const deps = { hasTool: async () => true, call: async () => (n++, denied) };
    assert.deepEqual(await bizcityRecallPersonMemory({ account, senderId: "2", isGroup: false }, deps), []);
    await bizcityRecallPersonMemory({ account, senderId: "2", isGroup: false }, deps);
    assert.equal(n, 2, "bị từ chối thì không đệm kết quả rỗng");
    assert.deepEqual(await bizcityRecallPersonMemory({ account, senderId: "3", isGroup: false }, { hasTool: async () => true, call: async () => { throw new Error("hub down"); } }), []);
  });

  it("lượt web ⇒ scope của chính người gọi, contact trống", async () => {
    let args: Record<string, unknown> = {};
    const web = { keyId: 123, accountId: ACC, principalHash: "cd".repeat(32), turnId: "t1" };
    await bizcityRecallPersonMemory({ account, senderId: "wp-1", isGroup: false, webScope: web }, { hasTool: async () => true, call: async (_s, _n, a) => ((args = a), okFacts([])) });
    assert.equal("contact" in args, false);
  });

  it("gộp: bản của cell trước, chỉ thêm điều site có mà cell chưa có", () => {
    const own = [{ subjectId: "u", content: "A" }, { subjectId: "u", content: "B" }];
    const site = [{ subjectId: "u", content: "B " }, { subjectId: "u", content: "C" }];
    assert.deepEqual(bizcityMergeMemoryFacts(own, site).map((f) => f.content), ["A", "B", "C"]);
  });
});
