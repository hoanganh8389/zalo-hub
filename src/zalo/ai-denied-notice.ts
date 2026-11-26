// [2026-11-14 11:17 PM Johnny Chu - Chu Hoàng Anh] R-ERROR-UX (ca thật 14/11 22:48–23:16: gói của số 0562… về `free`, allowed=0, budget exhausted ⇒ mọi lượt
// bị cổng quyền AI chặn và bot IM LẶNG; chủ dò log gần 30 phút mới thấy `ai_denied:budget_exhausted`) — a turn of the OWNER (1-1) stopped by the AI-permission
// gate gets ONE fixed sentence: what happened, what to do (a verb), the code. No model call (it costs nothing and needs no budget). At most once per
// AI_DENIED_NOTICE_EVERY_MS per number + reason. Customers stay silent as before (their message still reaches CRM); a group never gets it.
import type { API, ThreadType } from "zca-js";
import { isOwnerSender } from "../agent/owner-sender.js";
import { createLogger } from "../shared/logger.js";
import { sendReplyInParts } from "./send-reply-in-parts.js";

const log = createLogger("ai-denied-notice");

export const AI_DENIED_NOTICE_EVERY_MS = 30 * 60_000;
const last = new Map<string, number>();

/** the sentence for a gate reason (`ai_denied:<reason>` or the bare reason). Pure. */
export function aiDeniedNotice(reason: string): string {
  const r = reason.replace(/^ai_denied:/, "").trim();
  if (r === "budget_exhausted" || r === "quota_reached") {
    return `⚠️ Trợ lý đang tạm dừng: gói BizCity của số này đã hết hạn mức AI. Anh nạp thêm hoặc nâng gói ở trang Tài khoản BizCity, em sẽ trả lời lại ngay khi gói được cập nhật. (mã: ${r})`;
  }
  if (r === "snapshot_missing" || r === "snapshot_expired") {
    return `⚠️ Trợ lý đang tạm dừng: em chưa nhận được thông tin gói mới từ máy chủ BizCity. Anh mở Cấu hình Zalo › Tổng quan và bấm "Làm mới"; nếu vẫn vậy, kiểm tra khoá BizCity ở Bước 1. (mã: ${r})`;
  }
  return `⚠️ Trợ lý đang tạm dừng: gói BizCity của số này hiện không cho dùng AI. Anh kiểm tra gói ở trang Tài khoản BizCity rồi nhắn lại cho em. (mã: ${r || "entitlement_denied"})`;
}

export type AiDeniedTarget = {
  api: API;
  accountId: string;
  ownerUserId: string | null | undefined;
  senderId: string;
  threadId: string;
  threadType: ThreadType;
  isGroup: boolean;
};

/** the owner's 1-1 message hit `ai_denied:*` ⇒ say so (throttled). Returns true when a notice went out. Fire-and-forget at the call site. */
export async function maybeNotifyAiDenied(t: AiDeniedTarget, reason: string, now = Date.now()): Promise<boolean> {
  if (!reason.startsWith("ai_denied:") || t.isGroup || !isOwnerSender(t.ownerUserId, t.senderId)) return false;
  const key = `${t.accountId}:${reason}`;
  if (now - (last.get(key) ?? 0) < AI_DENIED_NOTICE_EVERY_MS) return false;
  last.set(key, now); // before the async send: two messages close together send one notice
  log.info({ accountId: t.accountId, reason }, "Lượt chủ bị cổng quyền AI chặn - báo cho chủ");
  const sent = await sendReplyInParts({ api: t.api, threadKey: `${t.accountId}:${t.threadId}`, threadId: t.threadId, threadType: t.threadType }, aiDeniedNotice(reason));
  return sent.sentParts > 0;
}

/** test only */
export function resetAiDeniedNotice(): void {
  last.clear();
}
