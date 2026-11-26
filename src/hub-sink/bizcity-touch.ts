import { createHash, randomBytes } from "node:crypto";
import type { AccountConfig } from "../config/account-store.js";
import { env } from "../config/env.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { InboundForwardEvent } from "./events.js";

/**
 * [2026-11-26 03:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-4 — dựng `bizcity_touch@1` (Open Cake, hợp đồng chủ: open-cake docs/contracts/BIZCITY-TOUCH-v1.md)
 * từ một tin Zalo đã parse. Module THUẦN như `buildInboundForward` (cùng đầu vào) để test bằng ví dụ; ánh xạ ở docs/phases/PHASE-018-CAKE-TOUCH/20-KIEN-TRUC.md §1.
 * Thân KHÔNG mang `account_id` nội bộ, tenant, khoá, cookie (hợp đồng §2 cấm); `contactId` / `tenantId` do Cake tự suy.
 * Tin vọng của chính lệnh Cake (origin `cake`, D018-4) KHÔNG phát — người gọi lọc trước.
 */
export type TouchOrigin = "customer" | "native_zalo" | "crm";

export type BizcityTouchBody = {
  contract: "bizcity_touch@1";
  eventId: string;
  type: "message.received" | "message.sent";
  occurredAt: string;
  source: string;
  docKey: string;
  version: number;
  channel: "zalo_personal" | "facebook_personal";
  channelAccount: { externalAccountId: string; kind: "personal" };
  thread: { externalThreadId: string; kind: "dm" | "group_thread"; anchor: null };
  sender: { scope: "global"; externalId: string; displayName: string | null; avatarRef: null };
  direction: "inbound" | "outbound";
  content: {
    type: "text" | "image" | "file" | "sticker" | "none";
    text: string | null;
    attachments: { type: "image" | "file" | "audio"; ref: string; name?: string }[];
  };
  hints: { phone: null; email: null; privateReplyOf: null; surrogate?: true };
  encryption: { e2ee: boolean; decryptedOnCell: boolean };
  delivery: null;
  history: { backfill: false; cursor: null };
};

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** ULID 26 ký tự (48 bit giờ + 80 bit ngẫu nhiên). `eventId` do outbox giữ nguyên qua mọi lần thử lại. */
export function newEventId(nowMs = Date.now(), rnd: Buffer = randomBytes(10)): string {
  let t = nowMs, time = "";
  for (let i = 0; i < 10; i++) { time = CROCKFORD[t % 32] + time; t = Math.floor(t / 32); }
  let r = 0n;
  for (const b of rnd) r = (r << 8n) | BigInt(b);
  let rand = "";
  for (let i = 0; i < 16; i++) { rand = CROCKFORD[Number(r & 31n)] + rand; r >>= 5n; }
  return time + rand;
}

const clean = (s: string) => s.replace(/\|/g, "_"); // docKey dùng `|` làm dấu ngăn

/**
 * [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-11 — Facebook cá nhân: dựng touch từ `inbound_forward` FB đã chuẩn hoá (`buildFbInboundForward`, chỉ chat 1-1).
 * `externalAccountId` = `fbUid` của nick; tin E2EE được giải ở Cell (khoá không rời Cell) ⇒ `encryption {e2ee, decryptedOnCell}` theo cờ.
 * Tệp của tin E2EE không có URL (đã thành nhãn "[Ảnh — mở Messenger để xem]") nên chỉ có chữ.
 */
export function buildFbTouch(
  account: { id: string; label: string; fbUid?: string },
  ev: InboundForwardEvent,
  opts: { eventId?: string; nowMs?: number } = {},
): BizcityTouchBody {
  const ownUid = account.fbUid || account.id;
  const inbound = ev.origin === "customer";
  const e2ee = ev.e2ee === true;
  const attachments: BizcityTouchBody["content"]["attachments"] = [
    ...(ev.image_url ? [{ type: "image" as const, ref: ev.image_url }] : []),
    ...(ev.file_url ? [{ type: "file" as const, ref: ev.file_url, ...(ev.file_name ? { name: ev.file_name } : {}) }] : []),
  ];
  const text = ev.message_text;
  const type: BizcityTouchBody["content"]["type"] = ev.message_type === "image" ? "image" : ev.message_type === "file" ? "file" : text ? "text" : "none";
  const atMs = ev.message_time > 0 ? ev.message_time * 1000 : (opts.nowMs ?? Date.now());
  return {
    contract: "bizcity_touch@1",
    eventId: opts.eventId ?? newEventId(opts.nowMs),
    type: inbound ? "message.received" : "message.sent",
    occurredAt: new Date(atMs).toISOString(),
    source: `cell:${env.CELL_ID}`,
    docKey: `facebook_personal|${clean(ownUid)}|${clean(ev.thread_id)}|${clean(ev.message_id)}`,
    version: 1,
    channel: "facebook_personal",
    channelAccount: { externalAccountId: ownUid, kind: "personal" },
    thread: { externalThreadId: ev.thread_id, kind: "dm", anchor: null },
    sender: inbound
      ? { scope: "global", externalId: ev.from_user_id, displayName: ev.from_user_name || null, avatarRef: null }
      : { scope: "global", externalId: ownUid, displayName: account.label || null, avatarRef: null },
    direction: inbound ? "inbound" : "outbound",
    content: { type, text: text ? text.slice(0, 20000) : null, attachments },
    hints: { phone: null, email: null, privateReplyOf: null },
    encryption: { e2ee, decryptedOnCell: e2ee },
    delivery: null,
    history: { backfill: false, cursor: null },
  };
}

export function buildBizcityTouch(
  account: Pick<AccountConfig, "id" | "label" | "zaloUid">,
  msg: ParsedMessage,
  origin: TouchOrigin,
  opts: { eventId?: string; nowMs?: number } = {},
): BizcityTouchBody {
  const ownUid = account.zaloUid || account.id; // uid Zalo của nick (D018-3); chưa đăng nhập lần nào ⇒ id cell, vẫn ổn định
  const raw = (msg.rawData ?? {}) as Record<string, unknown>;
  const ts = Number(raw.ts);
  const at = Number.isFinite(ts) && ts > 0 ? ts : (opts.nowMs ?? Date.now());
  const inbound = origin === "customer";

  const attachments: BizcityTouchBody["content"]["attachments"] = [
    ...msg.images.map((i) => ({ type: "image" as const, ref: i.url })),
    ...(msg.voiceUrl ? [{ type: "audio" as const, ref: msg.voiceUrl }] : []),
    ...(msg.documentUrl ? [{ type: "file" as const, ref: msg.documentUrl, ...(msg.documentFileName ? { name: msg.documentFileName } : {}) }] : []),
  ];
  // nhãn thay thế như inbound_forward: tin không chữ vẫn có dòng đọc được trong hộp thư
  const text = msg.text.trim() ? msg.text : msg.voiceUrl ? "[Tin nhắn thoại]" : msg.stickerRef ? "[Nhãn dán]" : msg.text;
  const type: BizcityTouchBody["content"]["type"] = msg.stickerRef && !msg.images.length ? "sticker" : msg.voiceUrl || msg.documentUrl ? "file" : msg.images.length ? "image" : text ? "text" : "none";

  const surrogate = !msg.msgId;
  const msgKey = surrogate ? `s_${createHash("sha256").update(`${account.id}|${msg.threadId}|${at}|${msg.senderId}|${msg.text}`).digest("hex").slice(0, 16)}` : msg.msgId;

  return {
    contract: "bizcity_touch@1",
    eventId: opts.eventId ?? newEventId(opts.nowMs),
    type: inbound ? "message.received" : "message.sent",
    occurredAt: new Date(at).toISOString(),
    source: `cell:${env.CELL_ID}`,
    docKey: `zalo_personal|${clean(ownUid)}|${clean(msg.threadId)}|${clean(msgKey)}`,
    version: 1,
    channel: "zalo_personal",
    channelAccount: { externalAccountId: ownUid, kind: "personal" },
    thread: { externalThreadId: msg.threadId, kind: msg.isGroup ? "group_thread" : "dm", anchor: null },
    sender: inbound
      ? { scope: "global", externalId: msg.senderId, displayName: msg.senderName || null, avatarRef: null }
      : { scope: "global", externalId: ownUid, displayName: account.label || null, avatarRef: null },
    direction: inbound ? "inbound" : "outbound",
    content: { type, text: text ? text.slice(0, 20000) : null, attachments },
    hints: { phone: null, email: null, privateReplyOf: null, ...(surrogate ? { surrogate: true as const } : {}) },
    encryption: { e2ee: false, decryptedOnCell: false },
    delivery: null,
    history: { backfill: false, cursor: null },
  };
}
