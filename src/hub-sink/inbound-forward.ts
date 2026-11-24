import type { AccountConfig } from "../config/account-store.js";
import { env } from "../config/env.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { InboundForwardEvent } from "./events.js";
import { hashIdentifier } from "./hub-client.js";

/**
 * Dựng payload `inbound_forward` (01 §5.3) từ tin đã parse - hình dạng chép
 * từ `wpSink.ts:160–200` của zca-bridge để WP nhận không phân biệt được zca
 * hay zalo-hub, cộng 🆕 `bot_skipped_reason`. Module THUẦN để test fixture.
 *
 * `origin` (parity zca): `customer` = người khác nhắn; `crm` = tin nhân viên
 * gửi qua `/wp/outbound` vọng về; `native_zalo` = chủ nick gõ trên điện thoại.
 * `from_user_id` của tin isSelf = threadId (chép đúng zca: "selfFromUserId: threadId").
 */
export function buildInboundForward(
  account: Pick<AccountConfig, "id" | "label">,
  msg: ParsedMessage,
  origin: InboundForwardEvent["origin"],
  botSkippedReason: string,
  /** [2026-10-20 08:43 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 — tên nhóm đã đọc ở cell (rỗng ⇒ không gửi trường) */
  groupName = "",
): InboundForwardEvent {
  const raw = msg.rawData ?? {};
  // Inbox CRM không được hiện tin trống: tin thoại/nhãn dán không có chữ nên cần nhãn thay thế
  const messageType: InboundForwardEvent["message_type"] =
    msg.voiceUrl || msg.documentUrl ? "file" : msg.images.length > 0 && !msg.stickerRef ? "image" : "text";
  const text = msg.text ?? "";
  const messageText = text.trim() ? text : msg.voiceUrl ? "[Tin nhắn thoại]" : msg.stickerRef ? "[Nhãn dán]" : text;
  const mentions = Array.isArray(raw.mentions)
    ? (raw.mentions as { pos?: unknown; len?: unknown; uid?: unknown }[])
        .map((m) => ({ pos: Number(m.pos ?? 0), len: Number(m.len ?? 0), uid: String(m.uid ?? "") }))
        .filter((m) => m.uid)
    : [];
  const quote = raw.quote && typeof raw.quote === "object" ? (raw.quote as Record<string, unknown>) : null;
  const ts = Number(raw.ts);

  return {
    event: "inbound_forward",
    account_id: account.id,
    bridge_instance_id: env.CELL_ID,
    bridge_region: "vn",
    account_name: account.label,
    kind: "personal",
    thread_kind: msg.isGroup ? "group" : "user",
    thread_id: msg.threadId,
    is_group: msg.isGroup,
    ...(msg.isGroup && groupName ? { group_name: groupName } : {}),
    from_user_id: msg.isSelf ? msg.threadId : msg.senderId,
    from_user_name: msg.senderName,
    conversation_id: msg.threadId,
    message_id: msg.msgId,
    message_text: messageText,
    message_type: messageType,
    message_time: Number.isFinite(ts) && ts > 0 ? Math.floor(ts / 1000) : Math.floor(Date.now() / 1000),
    image_url: messageType === "image" ? (msg.images[0]?.url ?? "") : "",
    file_url: messageType === "file" ? (msg.voiceUrl ?? msg.documentUrl ?? "") : "",
    file_name: messageType === "file" ? (msg.voiceUrl ? "tin-nhan-thoai" : (msg.documentFileName ?? "")) : "",
    quote_msg_id: quote ? String(quote.globalMsgId ?? quote.msgId ?? "") : "",
    quote_src: quote,
    is_self: msg.isSelf ? 1 : 0,
    mentions,
    mentions_me: msg.mentionsMe ? 1 : 0,
    origin,
    trace_id: hashIdentifier(`${account.id}:${msg.msgId}`),
    bot_skipped_reason: botSkippedReason,
  };
}
