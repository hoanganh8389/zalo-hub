import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { claimsAction, guardUnbackedActionClaim, UNBACKED_ACTION_NOTICE } from "./unbacked-action-claim.js";

// [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1 — câu thật 18/10 20:28–20:33
describe("guardUnbackedActionClaim", () => {
  it("A1 the real fabricated lines are claims", () => {
    for (const t of [
      "Dạ, em đã lưu lại ý tưởng quan trọng này vào Biên bản cuộc họp 18/10 với nội dung:",
      "Dạ, em đã lưu đầy đủ vào hệ thống với các mục sau:",
      "- ✅ ID: **PROJ-1026-AI-COACH**",
      "Em đã đăng bài lên fanpage rồi ạ",
    ]) assert.equal(claimsAction(t), true, t);
    for (const t of ["Anh muốn em lưu vào biên bản không ạ?", "Em sẽ soạn nháp bài đăng để anh duyệt", "Mã tài liệu: TL-7212"]) assert.equal(claimsAction(t), false, t);
  });
  it("A2 replaced only when no tool really ran and nothing else backs it", () => {
    const t = "Dạ, em đã lưu lại ý này vào biên bản cuộc họp.";
    assert.equal(guardUnbackedActionClaim(t, []).text, UNBACKED_ACTION_NOTICE);
    assert.equal(guardUnbackedActionClaim(t, [{ toolResults: [{ toolName: "meeting", output: "Đã ghi" }] }]).replaced, false);
    assert.equal(guardUnbackedActionClaim(t, [{ toolResults: [{ toolName: "meeting", output: { ok: false, loi: "x" } }] }]).replaced, true, "tool lỗi không phải bằng chứng");
    assert.equal(guardUnbackedActionClaim("Em đã lưu tệp vào sổ Ghi chú ngày 18/10.", [], true).replaced, false, "tệp của chủ đã vào hộp thư lưu");
  });
});
