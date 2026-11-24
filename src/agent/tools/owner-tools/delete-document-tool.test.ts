// [2026-10-18 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-K1 — delete_document: chỉ chủ; bước 2 chỉ khi CHỦ tự gõ "XOÁ <mã>"
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let mod: typeof import("./delete-document-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./delete-document-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

function axisOf(role: "owner" | "staff"): TurnAxis {
  return { surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: "h".repeat(64), traceId: "t", tenantId: 7, accountId: "a", capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0, contact: {} as never, siteTools: [{ name: "journal.purge" }] as never } as TurnAxis;
}
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;

function harness(role: "owner" | "staff", text: string, r: HubMcpResult) {
  const calls: Record<string, unknown>[] = [];
  const t = mod.createDeleteDocumentTool({ axis: axisOf(role), isolated: false, message: { text } as never }, {
    scopeOf: () => ({ keyId: 7 }) as never,
    callSite: async (_s, name, args) => {
      calls.push({ name, ...args });
      return r;
    },
  });
  return { calls, run: (i: Record<string, unknown>) => (t.execute as (x: unknown) => Promise<unknown>)(i) };
}
const s = (o: unknown) => (typeof o === "string" ? o : JSON.stringify(o));

describe("PHASE-0.122 S122-K1 delete_document", () => {
  it("ownerTypedConfirm: có/không dấu, hoa/thường; sai mã hoặc không có chữ xoá ⇒ không", () => {
    for (const t of ["XOÁ 7302", "xoá 7302 nhé", "xoa 7302", "Xóa: 7302", "ok XOA7302"]) assert.equal(mod.ownerTypedConfirm(t, "7302"), true, t);
    for (const t of ["7302", "xoá 73021", "xoá 7303", "đừng xoá", ""]) assert.equal(mod.ownerTypedConfirm(t, "7302"), false, t);
    assert.equal(mod.ownerTypedConfirm("xoá 12", "12"), false);
  });

  it("normalizeRef", () => {
    assert.equal(mod.normalizeRef("je 15"), "JE-15");
    assert.equal(mod.normalizeRef("TL-0123"), "TL-123");
    assert.equal(mod.normalizeRef("15"), "JE-15");
    assert.equal(mod.normalizeRef("hợp đồng"), "");
  });

  it("bước 1: xem trước, chưa xoá, câu hỏi có mã", async () => {
    const h = harness("owner", "xoá tài liệu 13/10 đi", ok({ code: "JE-2", title: "Tài liệu 13/10", confirm_code: "7302", has_file: true }));
    const out = s(await h.run({ ref: "JE-2" }));
    assert.deepEqual(h.calls, [{ name: "journal.purge", ref: "JE-2" }]);
    assert.match(out, /CHƯA xoá/);
    assert.match(out, /Trả lời XOÁ 7302/);
  });

  it("bước 2 khi chủ CHƯA gõ mã ⇒ không gọi site", async () => {
    const h = harness("owner", "ừ xoá đi", ok({}));
    assert.match(s(await h.run({ ref: "JE-2", confirm_code: "7302" })), /chủ chưa tự gõ/);
    assert.equal(h.calls.length, 0);
  });

  it("bước 2 khi chủ gõ đúng ⇒ gửi mã, báo tóm tắt của site", async () => {
    const h = harness("owner", "XOÁ 7302", ok({ code: "JE-2", summary: "Đã xoá hẳn: file gốc, nội dung trong sổ." }));
    const out = s(await h.run({ ref: "je-2", confirm_code: "7302" }));
    assert.deepEqual(h.calls, [{ name: "journal.purge", ref: "JE-2", confirm_code: "7302" }]);
    assert.match(out, /Đã xoá hẳn: file gốc/);
  });

  it("nhân sự ⇒ từ chối", async () => {
    const h = harness("staff", "XOÁ 7302", ok({}));
    assert.match(s(await h.run({ ref: "JE-2" })), /Chỉ chủ tài khoản/);
    assert.equal(h.calls.length, 0);
  });
});
