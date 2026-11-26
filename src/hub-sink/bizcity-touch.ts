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
  thread: { externalThreadId: string; kind: "dm" | "group_thread"; anchor: null; info?: { name: string | null; avatarRef: string | null; memberCount: number | null } };
  sender: { scope: "global"; externalId: string; displayName: string | null; avatarRef: null };
  direction: "inbound" | "outbound";
  content: {
    type: "text" | "image" | "file" | "sticker" | "none";
    text: string | null;
    attachments: { type: "image" | "file" | "audio"; ref: string; name?: string }[];
    // [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-13 — 0.2: trích dẫn + @nhắc (vị trí theo ký tự)
    quote?: { externalMessageId: string; senderExternalId: string | null; text: string | null } | null;
    mentions?: { externalId: string; pos: number; len: number }[];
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

/** [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-13 — trích dẫn + @nhắc từ dữ liệu thô của zca (cùng trường inbound_forward đọc). Không có ⇒ không thêm trường (thân 0.1 giữ nguyên). */
function quoteAndMentions(raw: Record<string, unknown>) {
  const q = raw.quote && typeof raw.quote === "object" ? (raw.quote as Record<string, unknown>) : null;
  const qid = q ? String(q.globalMsgId ?? q.msgId ?? "") : "";
  const ms = Array.isArray(raw.mentions)
    ? (raw.mentions as { pos?: unknown; len?: unknown; uid?: unknown }[]).map((m) => ({ externalId: String(m.uid ?? ""), pos: Number(m.pos ?? 0), len: Number(m.len ?? 0) })).filter((m) => m.externalId && m.len > 0 && m.pos >= 0)
    : [];
  return {
    ...(qid ? { quote: { externalMessageId: qid, senderExternalId: q!.ownerId != null ? String(q!.ownerId) : null, text: typeof q!.msg === "string" ? q!.msg.slice(0, 2000) : null } } : {}),
    ...(ms.length ? { mentions: ms.slice(0, 100) } : {}),
  };
}

export function buildBizcityTouch(
  account: Pick<AccountConfig, "id" | "label" | "zaloUid">,
  msg: ParsedMessage,
  origin: TouchOrigin,
  opts: { eventId?: string; nowMs?: number; groupName?: string } = {},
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
    // [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-13 — tin nhóm mang tên nhóm (cell đã đọc cho inbound_forward); ảnh / số thành viên đi bằng directory.sync
    thread: { externalThreadId: msg.threadId, kind: msg.isGroup ? "group_thread" : "dm", anchor: null, ...(msg.isGroup && opts.groupName ? { info: { name: opts.groupName, avatarRef: null, memberCount: null } } : {}) },
    sender: inbound
      ? { scope: "global", externalId: msg.senderId, displayName: msg.senderName || null, avatarRef: null }
      : { scope: "global", externalId: ownUid, displayName: account.label || null, avatarRef: null },
    direction: inbound ? "inbound" : "outbound",
    content: { type, text: text ? text.slice(0, 20000) : null, attachments, ...quoteAndMentions(raw) },
    hints: { phone: null, email: null, privateReplyOf: null, ...(surrogate ? { surrogate: true as const } : {}) },
    encryption: { e2ee: false, decryptedOnCell: false },
    delivery: null,
    history: { backfill: false, cursor: null },
  };
}

// ── [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-8/13 — touch báo KẾT QUẢ lệnh của Open CRM (bizcity_touch@1 0.2) ──
type Chan = "zalo_personal" | "facebook_personal";
type Own = { ownUid: string; label: string };
const base = (ch: Chan, own: Own, threadId: string, kind: "dm" | "group_thread", key: string, version: number, nowMs = Date.now()) => ({
  contract: "bizcity_touch@1" as const, eventId: newEventId(nowMs), occurredAt: new Date(nowMs).toISOString(), source: `cell:${env.CELL_ID}`,
  docKey: `${ch}|${clean(own.ownUid)}|${clean(threadId)}|${clean(key)}`, version, channel: ch,
  channelAccount: { externalAccountId: own.ownUid, kind: "personal" as const },
  encryption: { e2ee: false, decryptedOnCell: false }, history: { backfill: false, cursor: null },
});
/** Giây unix làm version: luôn lớn hơn version 1 / 2 của cùng tin (hợp đồng: thu hồi / hồ sơ mới hơn mọi bản trước). */
export const versionNow = (nowMs = Date.now()) => Math.max(3, Math.floor(nowMs / 1000));

/** delivery.updated cho lệnh message.send: \`hints.commandKey\` = khoá lệnh của Cake; gửi hỏng ⇒ docKey theo khoá lệnh. */
export function buildDeliveryTouch(ch: Chan, own: Own, threadId: string, kind: "dm" | "group_thread", commandKey: string, r: { status: "sent" | "failed"; msgId?: string | null; errorCode?: string }, nowMs?: number) {
  return {
    ...base(ch, own, threadId, kind, r.msgId || commandKey, 2, nowMs), type: "delivery.updated" as const,
    thread: { externalThreadId: threadId, kind, anchor: null }, sender: { scope: "global" as const, externalId: own.ownUid, displayName: own.label || null, avatarRef: null },
    direction: "outbound" as const, content: { type: "none" as const, text: null, attachments: [] }, hints: { commandKey },
    delivery: { status: r.status, ...(r.msgId ? { externalMessageId: r.msgId } : {}), ...(r.errorCode ? { errorCode: r.errorCode.slice(0, 64) } : {}) },
  };
}
/** Thu hồi xong: phiên bản mới của tin (content.type revoked); Cake xoá nội dung, sổ giữ nguyên. */
export function buildRevokeTouch(ch: Chan, own: Own, threadId: string, kind: "dm" | "group_thread", msgId: string, nowMs?: number) {
  return {
    ...base(ch, own, threadId, kind, msgId, versionNow(nowMs), nowMs), type: "message.sent" as const,
    thread: { externalThreadId: threadId, kind, anchor: null }, sender: { scope: "global" as const, externalId: own.ownUid, displayName: own.label || null, avatarRef: null },
    direction: "outbound" as const, content: { type: "revoked" as const, text: null, attachments: [] }, hints: {}, delivery: null,
  };
}
/** Hồ sơ một người (đồng bộ danh bạ / tìm theo SĐT): backfill ⇒ Cake không bắn thông báo; \`phone\` chỉ khi tìm theo SĐT ra đúng người. */
export function buildProfileTouch(ch: Chan, own: Own, p: { uid: string; name: string; avatar?: string | null; phone?: string | null }, nowMs?: number) {
  const b = base(ch, own, p.uid, "dm", "profile", versionNow(nowMs), nowMs);
  return {
    ...b, type: "profile.updated" as const, history: { backfill: true, cursor: null },
    thread: { externalThreadId: p.uid, kind: "dm" as const, anchor: null }, sender: { scope: "global" as const, externalId: p.uid, displayName: p.name || null, avatarRef: p.avatar || null },
    direction: "inbound" as const, content: { type: "none" as const, text: null, attachments: [] }, hints: p.phone ? { phone: p.phone } : {}, delivery: null,
  };
}
/** Tên / ảnh / số thành viên một nhóm. */
export function buildThreadInfoTouch(ch: Chan, own: Own, g: { gid: string; name: string; avatar?: string | null; members: number | null }, nowMs?: number) {
  const b = base(ch, own, g.gid, "group_thread", "info", versionNow(nowMs), nowMs);
  return {
    ...b, type: "thread.updated" as const, history: { backfill: true, cursor: null },
    thread: { externalThreadId: g.gid, kind: "group_thread" as const, anchor: null, info: { name: g.name || null, avatarRef: g.avatar || null, memberCount: g.members } },
    sender: null, direction: "inbound" as const, content: { type: "none" as const, text: null, attachments: [] }, hints: {}, delivery: null,
  };
}

/** Mọi thân bizcity_touch@1 cell phát (tin + kết quả lệnh) — dùng cho HubEvent `bizcity_touch`. */
export type BizcityTouchWire = BizcityTouchBody | ReturnType<typeof buildDeliveryTouch> | ReturnType<typeof buildRevokeTouch> | ReturnType<typeof buildProfileTouch> | ReturnType<typeof buildThreadInfoTouch>;
