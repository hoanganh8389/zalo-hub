import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { captureAckReply } from "./owner-capture.js";

// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — chủ chỉ gửi tệp: báo đã lưu Zalo Second Brain TRƯỚC, rồi gợi ý việc
// [2026-10-24 10:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ 10:07: file chữ được tự tóm tắt ⇒ câu mở đầu ngắn, đẹp, KHÔNG hỏi "muốn em làm gì"; tệp không tóm tắt được vẫn gợi ý
describe("captureAckReply", () => {
  it("A1 a text file: short header + 'biên nhận và tóm tắt gửi ngay sau đây', no 'muốn em làm gì'", () => {
    const r = captureAckReply(["hop-dong-tour.docx"], "Ghi chú ngày 24/10/2026");
    // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the capture sentences now say "Kho tri thức" (files go Vault-first, S149-C3)
    assert.equal(r, '📥 **Đã nhận** «hop-dong-tour.docx»\nEm đang lưu vào Kho tri thức của Boss — Ghi sổ ✓ · Đọc · Vào kho; biên nhận và 📝 tóm tắt gửi ngay sau đây.'); // PHASE-0.137 S137-A12
    assert.doesNotMatch(r, /muốn em làm gì|biên nhận lưu sẽ báo|Em đã đưa/);
  });
  it("A2 many files are summarised in the header; no notebook ⇒ no bracket", () => {
    const r = captureAckReply(["a.xlsx", "b.pdf", "c.pdf", "d.pdf", "e.pdf"], "");
    assert.match(r, /và 2 tệp nữa/);
    assert.doesNotMatch(r, /\(sổ/);
    assert.match(r, /tóm tắt gửi ngay sau đây/);
  });
  it("A3 a photo / audio (nothing to summarise) still suggests the next step; a .docx hint only when a .docx is among them", () => {
    const r = captureAckReply(["anh-hoa-don.jpg"], "Ghi chú ngày 24/10/2026");
    assert.match(r, /biên nhận gửi ngay sau đây\./);
    assert.doesNotMatch(r, /📝 tóm tắt/);
    assert.match(r, /Boss muốn em làm gì với tệp này\? Ví dụ: tóm tắt nội dung\./); // PHASE-0.145 (28/10): no "gửi cho ai đó" suggestion
    assert.doesNotMatch(r, /gửi cho ai đó/);
    assert.match(captureAckReply(["a.jpg", "b.docx"], ""), /tóm tắt gửi ngay sau đây/, "one summarisable file among others ⇒ the summary line");
  });
});
