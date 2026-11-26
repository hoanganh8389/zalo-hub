// [2026-11-14 07:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 — a formal paper that is MADE ⇒ Word by default (the SW-5 wrap-up then asks for create_word_document)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatSaid } from "./job-request.js";

describe("formatSaid — formal paper ⇒ Word (S001-15)", () => {
  it("ca thật 19:50 + các giấy tờ thường gặp ⇒ Word", () => {
    for (const t of ["soạn hợp đồng thuê văn phòng cho công ty A", "làm giúp anh biên bản họp", "viết công văn gửi sở", "lập tờ trình mua máy", "soạn lại hợp đồng", "tạo một giấy ủy quyền", "thảo thông báo nghỉ lễ"]) {
      assert.equal(formatSaid(t), "Word", t);
    }
  });
  it("a named format wins; 'không tạo file' ⇒ none; sending / asking about a paper is not making one; báo cáo is not forced", () => {
    assert.equal(formatSaid("soạn hợp đồng bằng excel"), "Excel");
    assert.equal(formatSaid("soạn hợp đồng nhưng không tạo file, chỉ trả lời trong chat"), null);
    assert.equal(formatSaid("gửi hợp đồng cho chị Lan"), null);
    assert.equal(formatSaid("hợp đồng thuê văn phòng hết hạn khi nào"), null);
    assert.equal(formatSaid("làm báo cáo doanh thu tháng 10"), null);
  });
});
