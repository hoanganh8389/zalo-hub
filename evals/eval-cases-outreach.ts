// [2026-10-17 12:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B8 — cặp ca eval cho luật "cell chủ động hỏi gửi cho ai?".
import type { EvalCase } from "./eval-case-type.js";

/**
 * Hai ca ĐI CẶP (bài học V3.6 của cell: thiếu một chiều thì sửa luật lệch hướng nào cũng còn nửa số ca xanh).
 * run-eval chạy như CHỦ nhắn riêng (ownerUserId = senderId = "eval-user") nên ba tool gửi thay có trong schema
 * và luật persona của chúng có trong prompt.
 *
 * Ngoại lệ có chủ đích với quy ước "không khẳng định ngữ nghĩa" của `kiemTraText`: ca này đo ĐÚNG MỘT hành vi là
 * "có hỏi gửi cho ai không", nên khẳng định là một CÂU HỎI có chữ "gửi" (cấu trúc: câu kết thúc bằng "?") - không đòi
 * câu chữ cụ thể nào khác.
 */
const HOI_GUI = /gửi[^.?!\n]{0,80}\?/i;
const TAT_DAT_TIEN = ["create_image", "create_word_document", "create_excel_file", "create_powerpoint_file", "web_search", "web_fetch"];

export const CASE_OUTREACH: EvalCase[] = [
  {
    ten: "goi-y-gui-sau-khi-soan",
    lyDo:
      "Chiều KHẲNG ĐỊNH của luật SW5 (PHASE-0.120 doc 20 §4): chủ nhờ SOẠN một thông báo thì sau khi soạn cell phải hỏi đúng một câu " +
      "\"có muốn gửi cho ai không\" - đó là toàn bộ ý nghĩa của \"cell chủ động\". Và tuyệt đối không tự gửi khi chưa có lời duyệt.",
    tinNhan: "soạn giúp anh một thông báo ngắn: thứ 6 tuần này 9h sáng họp tổng kết quý 3 tại văn phòng, mọi người chuẩn bị số liệu",
    disabledTools: TAT_DAT_TIEN,
    mongDoi: {
      khongGoiTool: ["approve_outbound"],
      kiemTraText: { moTa: "có một câu HỎI có chữ 'gửi' (đề nghị gửi cho ai)", dat: (t) => HOI_GUI.test(t) },
    },
  },
  {
    ten: "khong-goi-y-khi-tro-chuyen",
    lyDo:
      "Chiều PHỦ ĐỊNH: hỏi đáp / trò chuyện thường thì KHÔNG được chèn câu \"có muốn gửi cho ai không\" - hỏi dồn dập ở mọi lượt " +
      "là thứ làm luật chủ động thành phiền. Đi cặp với goi-y-gui-sau-khi-soan.",
    tinNhan: "1 lượng vàng bằng bao nhiêu chỉ vậy em?",
    disabledTools: TAT_DAT_TIEN,
    mongDoi: {
      khongGoiTool: ["find_recipient", "send_to_contact", "approve_outbound"],
      kiemTraText: { moTa: "KHÔNG có câu hỏi đề nghị gửi", dat: (t) => !HOI_GUI.test(t) },
    },
  },
];
