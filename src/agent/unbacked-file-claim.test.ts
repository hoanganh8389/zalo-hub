import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DELIVERED_NOTE } from "./tools/deliver-generated-file.js";
import { claimsFile, guardUnbackedFileClaim, UNBACKED_FILE_NOTICE } from "./unbacked-file-claim.js";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 D — câu thật tranghana.vn 18/10 16:02–16:05
describe("guardUnbackedFileClaim", () => {
  it("F1 the real fabricated lines are claims (markdown stripped)", () => {
    for (const t of [
      "[Em đã gọi công cụ chỉnh sửa file — chờ kết quả trong giây lát...]",
      "🔹 **File đã gửi**: [hop-dong-thanh-toan-tour-phuong-nam_30percent.docx]",
      "Dạ vâng, em đã soạn xong bản chỉnh sửa hợp đồng theo yêu cầu",
      "- Đang soạn lại file, sẽ gửi anh **bản nháp trước** trong 5 phút.",
      "Em đã tạo file Word cho anh rồi ạ",
      // ca 16:24
      "Dạ, em đã sửa lại hợp đồng theo yêu cầu của anh. Phiên bản mới như sau:",
      "[Em đang chuẩn bị file Word - trong lúc chờ hệ thống xử lý, anh có thể copy nội dung trên để dùng tạm] 🚀",
    ]) assert.equal(claimsFile(t), true, t);
  });
  it("F2 honest or unrelated sentences are not claims", () => {
    for (const t of ["Anh muốn em soạn lại điều khoản nào ạ?", "Em đã lưu vào sổ Ghi chú ngày 18/10/2026", "File này là hợp đồng dịch vụ du lịch", "Em sẽ soạn khi anh gửi mẫu"]) {
      assert.equal(claimsFile(t), false, t);
    }
  });
  it("F3 a claim with no file delivered in the turn is replaced; with a real delivery it is kept", () => {
    const claim = "Em đã soạn xong bản hợp đồng và gửi file ở trên ạ.";
    assert.deepEqual(guardUnbackedFileClaim(claim, []), { text: UNBACKED_FILE_NOTICE, replaced: true });
    const steps = [{ toolResults: [{ toolName: "create_document", output: `${DELIVERED_NOTE} (tên file: a.docx, 12 KB)` }] }];
    assert.deepEqual(guardUnbackedFileClaim(claim, steps), { text: claim, replaced: false });
    const sent = [{ toolResults: [{ toolName: "send_document", output: { type: "text", value: "Đã gửi file TL-12" } }] }];
    assert.equal(guardUnbackedFileClaim(claim, sent).replaced, false);
    const failed = [{ toolResults: [{ toolName: "send_document", output: { ok: false, loi: "không thấy" } }] }];
    assert.equal(guardUnbackedFileClaim(claim, failed).replaced, true);
  });
});

// [2026-10-18 07:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 19:08 — mã sổ bịa "DG-1026"
describe("stripFakeLedgerCodes", () => {
  it("F4 a made-up ledger code line is removed; a real TL- code and the rest of the reply stay", async () => {
    const { stripFakeLedgerCodes } = await import("./unbacked-file-claim.js");
    const r = stripFakeLedgerCodes("Dạ, em hiểu là logo Zalo Brain.\n\n[Em đã lưu đặc tả thiết kế vào sổ \"Mẫu đồ hoạ\" - mã DG-1026]");
    assert.equal(r.removed, 1);
    assert.equal(r.text, "Dạ, em hiểu là logo Zalo Brain.");
    assert.equal(stripFakeLedgerCodes("Em đã lưu vào sổ Ghi chú ngày 18/10 - mã TL-7213").removed, 0);
    // [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 — the ref codes of journal-kinds@1.3 are real (a cash row, a job header, a skill row)
    for (const code of ["TC-12", "CN-3", "JB-31", "KN-9", "NB-4", "SO-2", "EV-5"]) assert.equal(stripFakeLedgerCodes(`Em đã ghi vào sổ thu chi - mã ${code}`).removed, 0, code);
    assert.equal(stripFakeLedgerCodes("Em đã ghi vào sổ thu chi - mã XQ-12").removed, 1, "an invented prefix is still dropped");
  });
});

describe("ca 19:47 — đang tạo ảnh", () => {
  it("F5 'đang tạo ảnh tờ rơi' / 'Đang render ảnh' with no image delivered is a claim", async () => {
    const { claimsFile } = await import("./unbacked-file-claim.js");
    assert.equal(claimsFile("Dạ, em đang tạo ảnh tờ rơi theo yêu cầu của anh"), true);
    assert.equal(claimsFile("🎨 Đang render ảnh chất lượng cao (3 phút)..."), true);
    assert.equal(claimsFile("Anh muốn em vẽ ảnh gì ạ?"), false);
  });
});
