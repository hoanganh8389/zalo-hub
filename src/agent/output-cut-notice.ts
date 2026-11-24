/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-09 09:10 PM Johnny Chu - Chu Hoàng Anh] Lượt dừng vì chạm TRẦN OUTPUT (`finishReason: "length"`): văn bản gửi xuống Zalo là bài viết dở.
 * Chủ chốt: vẫn gửi phần đã viết, và PHẢI báo cho người dùng biết bài bị cắt (ca 0562 608 899 20:12: bài cụt ở "6. X", không một lời giải thích).
 * Module THUẦN.
 */
export const OUTPUT_CUT_NOTICE = `⚠️ Bài dài quá giới hạn của một lượt trả lời nên bị cắt ở đây. Chu nhắn "viết lại" để mình viết lại cho gọn hơn nhé.`;

/** `length` + có chữ ⇒ nối thông báo; các lý do dừng khác, hoặc không có chữ, giữ nguyên */
export function withOutputCutNotice(text: string, finishReason: string | undefined): string {
  const t = text.trim();
  if (finishReason !== "length" || t === "") return t;
  return `${t}\n\n${OUTPUT_CUT_NOTICE}`;
}
