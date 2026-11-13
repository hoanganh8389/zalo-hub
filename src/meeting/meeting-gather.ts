// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (doc 80 §3.3) — gom tin của một lượt vào cuộc họp đang mở.
import type { TurnAxis } from "../agent/turn-axis.js";
import { createLogger } from "../shared/logger.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import { addMeetingItems, collectingMeeting, meetingItemsOf, type MeetingSession } from "./meeting-store.js";

const log = createLogger("meeting-gather");

/** Dòng cho model khi cuộc họp đang mở (pure): đã gom bao nhiêu, trả lời ngắn, nhắc cách kết thúc */
export function meetingNoteLine(s: Pick<MeetingSession, "topic" | "items">): string {
  const n = (t: string) => s.items.filter((x) => x.t === t).length;
  const parts = [`${n("text")} ghi chú chữ`, `${n("audio")} ghi âm`, `${n("image")} ảnh`, `${n("file")} tệp`].filter((p) => !p.startsWith("0 "));
  return (
    `Hệ thống: đang trong cuộc họp "${s.topic || "không tên"}" - mọi tin chủ gửi trong chat này đang được gom vào cuộc họp (${parts.join(", ") || "chưa có mục nào"}). ` +
    'Tin chỉ là ghi chú/ảnh/ghi âm thì xác nhận RẤT ngắn ("đã ghi vào cuộc họp"), không tóm tắt, không hỏi thêm. Chủ nói "kết thúc họp / xong họp" ⇒ gọi meeting action "end".'
  );
}

/**
 * Có cuộc họp đang gom tin trong chat này ⇒ ghi các mục của batch vào đó, đặt `axis.meetingNote`, trả về tag (để tệp gửi lên
 * site mang tag). Không có ⇒ "". Lỗi CSDL không bao giờ làm hỏng lượt (chỉ log, trả "").
 */
export async function gatherIntoMeeting(axis: Pick<TurnAxis, "accountId" | "meetingNote">, threadId: string, msgs: readonly ParsedMessage[], now = new Date()): Promise<string> {
  try {
    const s = await collectingMeeting(axis.accountId, threadId, now);
    if (!s) return "";
    const items = meetingItemsOf(msgs, now);
    if (items.length > 0) await addMeetingItems(s.id, items, now);
    const seen = new Set(s.items.map((x) => `${x.t}:${x.msgId}:${x.idx ?? 0}`));
    const added = items.filter((x) => !seen.has(`${x.t}:${x.msgId}:${x.idx ?? 0}`));
    axis.meetingNote = meetingNoteLine({ topic: s.topic, items: [...s.items, ...added] });
    return s.tag;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không gom được tin vào cuộc họp");
    return "";
  }
}
