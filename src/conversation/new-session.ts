/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — "phiên mới": chủ nhắn một câu ngắn để trợ lý TẠM QUÊN đoạn trò chuyện vừa rồi (đỡ bị lẫn việc cũ), không xoá gì.
//
// Khác `xoaNguCanhThread` (xoá sạch tin nhắn + ảnh + mô tả, chỉ dùng từ dashboard): ở đây tin vẫn còn nguyên trong DB và dashboard.
// Một tin mốc (`SESSION_BOUNDARY`) được ghi; `getRecentMessages` chỉ trả các tin SAU mốc. Bản tóm tắt cuộn của thread được xoá và
// epoch tăng (router không giữ tiền tố cache cũ). Trí nhớ bền (`memories`), lịch hẹn đã hứa và sổ Zalo Second Brain GIỮ NGUYÊN.

import { getDb } from "../db/index.js";
import { resetContractState } from "../agent/contract-flow.js";
import { resetOutreachState } from "../agent/outreach-flow.js";
import { createLogger } from "../shared/logger.js";
import { SESSION_BOUNDARY, appendMessage } from "./history-store.js";

const log = createLogger("new-session");

/** Cả tin chỉ gồm lệnh này (không kèm việc khác): "phiên mới", "chat mới", "quên đoạn vừa rồi đi", "/new" … */
const CMD =
  /^\s*(?:\/(?:new|reset|clear)|(?:thôi\s+)?(?:quên|bỏ qua|bỏ|thôi)(?:\s+(?:nó|chuyện (?:đó|này|vừa rồi)|hết|tất cả|đoạn (?:đó|này|vừa rồi)))?\s+đi|(?:(?:nói|sang|chuyển sang|qua)\s+)?(?:chuyện|việc|vấn đề)\s+khác(?:\s+đi)?|(?:đổi|chuyển)\s+(?:chủ đề|đề tài)(?:\s+(?:đi|khác))?|(?:bắt đầu\s+)?(?:phiên|cuộc\s+(?:trò\s+)?chuyện|đoạn\s+chat|chat)\s+mới|(?:làm|tạo)\s+(?:phiên|cuộc\s+(?:trò\s+)?chuyện|đoạn\s+chat)\s+mới|làm mới(?:\s+(?:phiên|cuộc\s+(?:trò\s+)?chuyện|đoạn\s+chat))?|reset|new chat|quên\s+(?:hết|đi|tất cả|(?:đoạn|cuộc)\s+(?:chat|trò\s+chuyện|nói\s+chuyện)?\s*(?:vừa\s+)?(?:rồi|trên|này|vừa\s+rồi)|những\s+gì\s+vừa\s+(?:nói|rồi))(?:\s+(?:đi|nhé|nha|giúp em|giúp tôi))?)(?:\s*,?\s*(?:đi|nhé|nha|nhen|nhá|ạ|em|anh|chị|luôn))*\s*[.!]*\s*$/iu;
// [2026-10-19 05:40 PM Johnny Chu - Chu Hoàng Anh] ca 17:17: "nói chuyện khác nhé" KHÔNG được nhận (đuôi "nhé") ⇒ rơi vào luồng gửi thay đang chờ chọn người nhận và bị đem đi tra danh bạ. Mọi lệnh nay nhận thêm đuôi lịch sự.

export const isNewSessionCommand = (text: string): boolean => CMD.test(text.normalize("NFC"));

export const newSessionReply = (): string =>
  "Dạ, em đã sang phiên trò chuyện mới - em tạm quên đoạn nói chuyện vừa rồi nên sẽ không bị lẫn việc cũ. Sổ Zalo Second Brain, lịch nhắc đã hẹn và những điều em nhớ lâu về Boss vẫn còn nguyên. Boss cứ giao việc mới ạ.";

export async function startNewSession(accountId: string, threadId: string): Promise<void> {
  await appendMessage(accountId, threadId, { role: "assistant", content: SESSION_BOUNDARY, externalId: "session-boundary" });
  await getDb().run(
    "UPDATE threads SET summary = '', summary_covers_to_message_id = 0, context_epoch = context_epoch + 1 WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  const key = `${accountId}:${threadId}`;
  resetOutreachState(key);
  resetContractState(key);
  log.info({ accountId, threadId }, "Chủ mở phiên mới (tạm quên đoạn trước)");
}
