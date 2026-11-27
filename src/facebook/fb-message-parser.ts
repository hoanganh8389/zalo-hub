// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5 — sự kiện tin của bridge fbchat-v2 (struct Message / E2EEMessage ở
// bridge-e2ee/bridge/events.go) ⇒ `inbound_forward` (zalo-hub-bridge/1.3, thêm `platform` + `e2ee`). Hàm THUẦN, test được không cần binary.
// P1 (D017-7): chỉ tin 1-1; tin nhóm ⇒ null. Ảnh / tệp E2EE đang mã hoá ⇒ chỉ nhãn chữ (tải giải mã để P2).
// @axis twin-agent-axis@1 seam fb-message-parser
import type { InboundForwardEvent } from "../hub-sink/events.js";
import type { FbBridgeEvent } from "./fb-rpc-process.js";

export interface FbAttachment { type?: string; url?: string; fileName?: string; mimeType?: string }
/** Số int64 đã qua fb-json-bigint ⇒ chuỗi khi ≥ 16 chữ số, số khi nhỏ hơn. */
type Id = string | number;
export interface FbMessageData {
  id?: string;
  threadId?: Id;
  threadName?: string;
  threadType?: number;
  chatJid?: string;
  senderId?: Id;
  text?: string;
  timestampMs?: Id;
  attachments?: FbAttachment[];
  replyTo?: { messageId?: string } | null;
}

/** messagix table/enums.go ThreadType.IsOneToOne(): ONE_TO_ONE, TINCAN_*, CARRIER_*, ENCRYPTED_OVER_WA_ONE_TO_ONE, AI_BOT. */
const MOT_MOT = new Set([1, 7, 10, 13, 15]);

const s = (v: unknown) => (v === undefined || v === null ? "" : String(v));

/**
 * Tin 1-1? Tin thường: theo `threadType`; bridge chưa biết thread (0) ⇒ 1-1 khi thread = người gửi (người khác nhắn)
 * hoặc người gửi là chính nick (thread = người kia). Tin E2EE: JID 1-1 của Messenger là `<uid>@msgr`.
 */
export function laMotMot(type: string, d: FbMessageData, selfUid: string): boolean {
  if (type === "e2eeMessage") return /@msgr$/.test(s(d.chatJid));
  const t = Number(d.threadType ?? 0);
  if (t !== 0) return MOT_MOT.has(t);
  return s(d.threadId) !== "" && (s(d.threadId) === s(d.senderId) || (selfUid !== "" && s(d.senderId) === selfUid));
}

function loaiTin(e2ee: boolean, atts: FbAttachment[]): { type: InboundForwardEvent["message_type"]; image: string; file: string; name: string; nhan: string } {
  const a = atts[0];
  if (!a) return { type: "text", image: "", file: "", name: "", nhan: "" };
  const t = s(a.type);
  if (e2ee) {
    const nhan = t === "image" || t === "gif" ? "[Ảnh — mở Messenger để xem]" : t === "sticker" ? "[Nhãn dán]" : `[Tệp ${t || "đính kèm"} — mở Messenger để xem]`;
    return { type: "text", image: "", file: "", name: "", nhan };
  }
  if ((t === "image" || t === "gif") && a.url) return { type: "image", image: a.url, file: "", name: "", nhan: "" };
  if (t === "sticker") return { type: "text", image: "", file: "", name: "", nhan: "[Nhãn dán]" };
  if (a.url && ["video", "audio", "voice", "file"].includes(t)) {
    return { type: "file", image: "", file: a.url, name: s(a.fileName) || (t === "voice" ? "tin-nhan-thoai" : t), nhan: "" };
  }
  return { type: "text", image: "", file: "", name: "", nhan: t ? `[${t}]` : "" };
}

/**
 * @param account  id + label + fbUid của nick trên Cell
 * @param bridgeInstanceId env.CELL_ID (tham số để hàm thuần)
 * @returns null khi không phải tin, tin nhóm, hoặc thiếu id
 */
export function buildFbInboundForward(
  account: { id: string; label: string; fbUid?: string },
  e: FbBridgeEvent,
  bridgeInstanceId: string,
  traceId: string,
): InboundForwardEvent | null {
  if (e.type !== "message" && e.type !== "e2eeMessage") return null;
  const d = (e.data ?? {}) as FbMessageData;
  const msgId = s(d.id);
  const self = s(account.fbUid);
  if (!msgId || !laMotMot(e.type, d, self)) return null;
  const e2ee = e.type === "e2eeMessage";
  const sender = s(d.senderId);
  const laMinh = self !== "" && sender === self;
  // Thread 1-1 = uid người kia (tin của mình: threadId là người kia; tin E2EE: phần trước @msgr)
  const peer = e2ee ? s(d.chatJid).replace(/@msgr$/, "") || s(d.threadId) : s(d.threadId) || sender;
  const k = loaiTin(e2ee, Array.isArray(d.attachments) ? d.attachments : []);
  const text = s(d.text);
  const ts = Number(d.timestampMs);
  return {
    event: "inbound_forward",
    account_id: account.id,
    bridge_instance_id: bridgeInstanceId,
    bridge_region: "vn",
    account_name: account.label,
    kind: "personal",
    platform: "facebook_personal",
    e2ee,
    thread_kind: "user",
    thread_id: peer,
    is_group: false,
    from_user_id: laMinh ? peer : sender,
    // [2026-11-26 Johnny Chu - Chu Hoàng Anh] chạy thật: tin vào hộp thư hiện "Zalo 982373" vì tên để trống. Tin THƯỜNG có `threadName` (bridge điền từ bộ nhớ đệm thread);
    // chat 1-1 ⇒ đó là tên người đối diện. Chỉ dùng cho tin ĐẾN (không phải tin mình gửi) và không E2EE (sự kiện E2EE không có trường này). Chưa có tên ⇒ rỗng, site tự đặt nhãn dự phòng.
    from_user_name: !laMinh && !e2ee ? s(d.threadName).trim().slice(0, 120) : "",
    conversation_id: peer,
    message_id: msgId,
    message_text: text.trim() ? text : k.nhan,
    message_type: k.type,
    message_time: Number.isFinite(ts) && ts > 0 ? Math.floor(ts / 1000) : Math.floor(Date.now() / 1000),
    image_url: k.image,
    file_url: k.file,
    file_name: k.name,
    quote_msg_id: s(d.replyTo?.messageId),
    quote_src: null,
    is_self: laMinh ? 1 : 0,
    mentions: [],
    mentions_me: 0,
    // Tin chủ nick tự gõ trên điện thoại: cùng nhãn Zalo Brain đang dùng cho "chủ gõ trên app" (ghi thành tin gửi đi)
    origin: laMinh ? "native_zalo" : "customer",
    trace_id: traceId,
    // P1 (D017-7): AI không trả lời Facebook
    bot_skipped_reason: "facebook_personal_manual",
    // [2026-11-26] tên người đối diện: chỉ khi bridge biết (tin thường; E2EE không có). Không có thì BỎ khoá để fixture hợp đồng cũ không đổi.
    ...(!e2ee && s(d.threadName).trim() ? { thread_name: s(d.threadName).trim().slice(0, 120) } : {}),
  };
}
