// [2026-10-26 10:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B1/B2/B3/B5 — ca 26/10: phủ định "không tạo file", tin yêu cầu mới không bị ghép vào câu hỏi mở, "Tạo nhắc hẹn" không là tạo tài liệu
import { test } from "node:test";
import assert from "node:assert/strict";
import { noFileAsked, formatSaid, deliverableMissing } from "./job-request.js";
import { replyToOpenAsk } from "./open-ask.js";
test("x", () => {
  for (const t of ["Chỉ trả lời trong chat, không tạo file.", "đừng làm Excel", "Chưa tạo hợp đồng, không tạo file và không tự điền", "không cần file"]) assert.equal(noFileAsked(t), true, t);
  for (const t of ["chưa gửi file cho em", "tạo file Excel công nợ", "không có file nào"]) assert.equal(noFileAsked(t), false, t);
  assert.equal(formatSaid("đừng làm Excel"), null);
  assert.equal(formatSaid("xuất ra Excel"), "Excel");
  assert.equal(deliverableMissing({ text: "Tạo nhắc hẹn lúc 19:30", groups: ["document", "schedule"], hasFile: false }), false);
  assert.equal(deliverableMissing({ text: "tạo báo cáo doanh thu", groups: ["document"], hasFile: false }), true);
  assert.equal(replyToOpenAsk("TEST CÔNG NỢ 2 — TẠO NHẮC HẸN THẬT. Tạo đúng một nhắc hẹn trong cuộc chat này lúc 19:30 ngày 26/10/2026"), null);
  assert.equal(replyToOpenAsk("Đây là yêu cầu tạo nhắc hẹn Zalo, không phải tạo tài liệu. Hãy tạo nhắc hẹn đúng nội dung"), null);
  assert.equal(replyToOpenAsk("ok"), "go");
  assert.equal(replyToOpenAsk("2"), "answer");
  assert.equal(replyToOpenAsk("Excel"), "answer");
  assert.equal(replyToOpenAsk("làm file Excel đi"), "answer");
  assert.equal(replyToOpenAsk("Học sinh, lớp học zoom, chi phí giáo viên 60k/h"), "answer");
});
import { createAsk } from "../turn-context/route.js";
test("createAsk", () => {
  assert.equal(createAsk("Tạo nhắc hẹn lúc 19:30 ngày 26/10"), false);
  assert.equal(createAsk("đặt lịch nhắc họp 3 giờ chiều"), false);
  assert.equal(createAsk("tạo file báo cáo doanh thu"), true);
  assert.equal(createAsk("soạn hợp đồng"), true);
});
test("T141-1..3 nguyên văn 3 ca 26/10", () => {
  const c1 = "TEST CÔNG NỢ 1 — TRA CỨU. Tìm đúng bảng 05_Bang_cong_no_demo.xlsx trong kho tài liệu. Tại ngày đối chiếu 26/10/2026, hãy liệt kê tất cả khoản còn nợ khách hàng. Nêu tên file hoặc mã tài liệu nguồn. Chỉ trả lời trong chat, không tạo file.";
  const c3 = "TEST HỢP ĐỒNG 0 — LÊN DỮ LIỆU TRƯỚC KHI SOẠN. Khách Công ty Green Sun Demo muốn đặt tour. Hãy lập checklist thông tin cần lấy, nêu rõ nếu thiếu và soạn một tin Zalo tối đa 120 từ để hỏi khách. Chưa tạo hợp đồng, không tự điền dữ liệu và không tạo file.";
  const c2 = "TEST CÔNG NỢ 2 — TẠO NHẮC HẸN THẬT. Tạo đúng một nhắc hẹn trong cuộc chat này lúc 19:30 ngày 26/10/2026 theo giờ Việt Nam. Không tạo file.";
  for (const c of [c1, c2, c3]) {
    assert.equal(noFileAsked(c), true);
    assert.equal(formatSaid(c), null);
    assert.equal(replyToOpenAsk(c), null);
  }
  assert.equal(deliverableMissing({ text: c2, groups: ["document", "schedule"], hasFile: false }), false);
  assert.equal(deliverableMissing({ text: c3, groups: ["document"], hasFile: false }), false);
});

import { openAskKindOf } from "./open-ask.js";
import { renderOpenAsk } from "../turn-context/xml.js";
test("S141-B4 openAskKindOf + <OpenAsk> render", () => {
  assert.equal(openAskKindOf("ok"), "go");
  assert.equal(openAskKindOf("thôi"), "stop");
  assert.equal(openAskKindOf("2"), "answer");
  assert.equal(openAskKindOf("TẠO NHẮC HẸN THẬT. Tạo đúng một nhắc hẹn lúc 19:30 ngày 26/10/2026"), "request");
  const x = renderOpenAsk({ kind: "request", ask_kind: "multi", age_s: 92 });
  assert.match(x, /^<OpenAsk kind="request" ask_kind="multi" age_s="92" note="Tin này là YÊU CẦU MỚI/);
  assert.equal(renderOpenAsk(null), "");
});
