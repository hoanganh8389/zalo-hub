// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (doc 80 §3.3, Q121-27) — phiên họp của MỘT người trong chat riêng của họ.
import { randomBytes } from "node:crypto";
import { getDb } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { extensionFromFileName, type ParsedMessage } from "../zalo/zalo-message-parser.js";
import { RECORDING_EXTS } from "../voice/recording-transcribe.js";

/**
 * Vòng đời một dòng `meeting_sessions`:
 *   open ──"kết thúc họp" (tool meeting end)──▶ ended ──chủ đồng ý ở tin SAU (meeting save)──▶ saved
 *     │  (quá 3 giờ: thôi GOM tin mới, vẫn kết thúc được trong 24 giờ)
 *     └──"huỷ họp"──▶ cancelled
 * Gom tin chỉ khi phiên còn `open` và chưa quá `expires_at`. Không lưu số điện thoại, không lưu URL Zalo (chỉ đường dẫn bản lưu của cell).
 */

export type MeetingItem = {
  t: "text" | "audio" | "image" | "file";
  msgId: string;
  /** thứ tự ảnh trong tin (ảnh) */
  idx?: number;
  /** bản ảnh cell đã lưu (media-store, đường dẫn tương đối) */
  localPath?: string;
  /** chữ gõ / bản phiên âm thoại / nội dung trích được của file (đã cắt ngắn) */
  text?: string;
  /** tên file */
  name?: string;
  /** [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — "gom lại sau": dòng sổ đã có (mã TL-/JE- trong sổ của người này) - biên bản trỏ thẳng tới nó */
  entryId?: number;
  code?: string;
  at: string;
};
export type MeetingStatus = "open" | "ended" | "saved" | "cancelled";
export type MeetingSession = {
  id: string;
  tenantId: number;
  accountId: string;
  threadId: string;
  userHash: string;
  topic: string;
  tag: string;
  status: MeetingStatus;
  items: MeetingItem[];
  draftAnchor: string;
  coverEntryId: number;
  startedAt: string;
  expiresAt: string;
  updatedAt: string;
};

type Row = {
  id: string;
  tenant_id: number;
  account_id: string;
  thread_id: string;
  user_hash: string;
  topic: string;
  tag: string;
  status: string;
  items_json: string;
  draft_anchor: string;
  cover_entry_id: number;
  started_at: string;
  expires_at: string;
  updated_at: string;
};

const COLS = "id, tenant_id, account_id, thread_id, user_hash, topic, tag, status, items_json, draft_anchor, cover_entry_id, started_at, expires_at, updated_at";
/** Q121-27: một cuộc họp gom tối đa 3 giờ */
export const MEETING_TTL_MIN = 180;
/** sau khi hết giờ gom vẫn "kết thúc họp" được trong ngần này (chủ quên nói kết thúc) */
export const MEETING_END_GRACE_MIN = 24 * 60;
export const MEETING_MAX_ITEMS = 200;
const ITEM_TEXT_MAX = 4000;

function parseItems(raw: string): MeetingItem[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as MeetingItem[]) : [];
  } catch {
    return [];
  }
}

const toSession = (r: Row): MeetingSession => ({
  id: r.id,
  tenantId: Number(r.tenant_id),
  accountId: r.account_id,
  threadId: r.thread_id,
  userHash: r.user_hash,
  topic: r.topic,
  tag: r.tag,
  status: r.status as MeetingStatus,
  items: parseItems(r.items_json),
  draftAnchor: r.draft_anchor,
  coverEntryId: Number(r.cover_entry_id),
  startedAt: r.started_at,
  expiresAt: r.expires_at,
  updatedAt: r.updated_at,
});

/** bỏ dấu, chữ thường, a-z0-9 và "-" (pure) */
export function meetingSlug(topic: string, max = 16): string {
  const s = topic
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.slice(0, max).replace(/-+$/g, "") || "chung";
}

/**
 * Tag gom tài liệu của cuộc họp trên sổ (journal tags: a-z0-9-, journal.find tag ≤ 40): `hop-YYYYMMDD-<chủ đề ≤16>-<4 hex>`.
 * Ngày theo múi giờ của bot. Pure (hex truyền vào để test).
 */
export function meetingTag(topic: string, now: Date, timeZone: string, hex: string): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const v = (k: string) => p.find((x) => x.type === k)?.value ?? "";
  return `hop-${v("year")}${v("month")}${v("day")}-${meetingSlug(topic)}-${hex.slice(0, 4)}`.slice(0, 40);
}

/** Câu điều khiển cuộc họp ("bắt đầu họp", "kết thúc họp", "lưu biên bản"…) không phải nội dung họp */
const CONTROL_RE = /^\s*(bắt đầu|bat dau|mở|kết thúc|ket thuc|xong|dừng|dung|huỷ|hủy|huy|lưu|luu)\s+(cuộc\s+|cuoc\s+)?(họp|hop|biên bản|bien ban)\b/i;

/**
 * Mục của một batch gom vào cuộc họp (pure): chữ gõ; thoại (kèm bản phiên âm đã gộp vào `text`); từng ảnh đã lưu; file (kèm
 * nội dung trích được). Tin của chính bot và câu điều khiển cuộc họp bị bỏ.
 */
export function meetingItemsOf(batch: readonly ParsedMessage[], now: Date): MeetingItem[] {
  const at = now.toISOString();
  const out: MeetingItem[] = [];
  for (const m of batch) {
    if (m.isSelf) continue;
    const text = (m.text ?? "").trim();
    if (m.voiceUrl) {
      out.push({ t: "audio", msgId: m.msgId, ...(text ? { text: text.slice(0, ITEM_TEXT_MAX) } : {}), at });
      continue;
    }
    if (m.documentUrl) {
      const rec = RECORDING_EXTS.has(extensionFromFileName(m.documentFileName ?? "")); // [2026-10-18 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M1
      out.push({ t: rec ? "audio" : "file", msgId: m.msgId, name: (m.documentFileName ?? "").slice(0, 120), ...(text ? { text: text.slice(0, ITEM_TEXT_MAX) } : {}), at });
      continue;
    }
    if (!m.stickerRef) {
      m.images.forEach((img, idx) => {
        if (img.localPath) out.push({ t: "image", msgId: m.msgId, idx, localPath: img.localPath, at });
      });
    }
    if (text && !m.stickerRef && !CONTROL_RE.test(text)) out.push({ t: "text", msgId: m.msgId, text: text.slice(0, ITEM_TEXT_MAX), at });
  }
  return out;
}

export async function getMeeting(id: string): Promise<MeetingSession | null> {
  const r = await getDb().get<Row>(`SELECT ${COLS} FROM meeting_sessions WHERE id = ?`, [id]);
  return r ? toSession(r) : null;
}

/** Phiên đang GOM tin của chat này (open, chưa quá 3 giờ) */
export async function collectingMeeting(accountId: string, threadId: string, now: Date): Promise<MeetingSession | null> {
  const r = await getDb().get<Row>(
    `SELECT ${COLS} FROM meeting_sessions WHERE account_id = ? AND thread_id = ? AND status = 'open' AND expires_at > ? ORDER BY started_at DESC LIMIT 1`,
    [accountId, threadId, now.toISOString()],
  );
  return r ? toSession(r) : null;
}

/** Phiên còn KẾT THÚC được (open, bắt đầu trong 24 giờ + 3 giờ gần đây) - kể cả đã hết giờ gom */
export async function endableMeeting(accountId: string, threadId: string, now: Date): Promise<MeetingSession | null> {
  const since = new Date(now.getTime() - (MEETING_TTL_MIN + MEETING_END_GRACE_MIN) * 60_000).toISOString();
  const r = await getDb().get<Row>(
    `SELECT ${COLS} FROM meeting_sessions WHERE account_id = ? AND thread_id = ? AND status = 'open' AND started_at > ? ORDER BY started_at DESC LIMIT 1`,
    [accountId, threadId, since],
  );
  return r ? toSession(r) : null;
}

/** Phiên đã kết thúc, đang chờ chủ đồng ý biên bản (trong 24 giờ) */
export async function awaitingSaveMeeting(accountId: string, threadId: string, now: Date): Promise<MeetingSession | null> {
  const since = new Date(now.getTime() - MEETING_END_GRACE_MIN * 60_000).toISOString();
  const r = await getDb().get<Row>(
    `SELECT ${COLS} FROM meeting_sessions WHERE account_id = ? AND thread_id = ? AND status = 'ended' AND updated_at > ? ORDER BY updated_at DESC LIMIT 1`,
    [accountId, threadId, since],
  );
  return r ? toSession(r) : null;
}

/** Mở họp; chat này đang có cuộc họp gom tin ⇒ trả lại chính nó (`existed`) chứ không mở cuộc thứ hai */
export async function startMeeting(p: { accountId: string; threadId: string; userHash: string; topic: string; now: Date; timeZone: string }): Promise<{ session: MeetingSession; existed: boolean }> {
  const had = await collectingMeeting(p.accountId, p.threadId, p.now);
  if (had) return { session: had, existed: true };
  const hex = randomBytes(8).toString("hex");
  const id = `mtg_${hex}`;
  const at = p.now.toISOString();
  const topic = p.topic.trim().slice(0, 180);
  await getDb().run(`INSERT INTO meeting_sessions (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    id,
    tenantIdOf(p.accountId),
    p.accountId,
    p.threadId,
    p.userHash,
    topic,
    meetingTag(topic, p.now, p.timeZone, hex),
    "open",
    "[]",
    "",
    0,
    at,
    new Date(p.now.getTime() + MEETING_TTL_MIN * 60_000).toISOString(),
    at,
  ]);
  return { session: (await getMeeting(id)) as MeetingSession, existed: false };
}

/** Thêm mục (trùng msgId+loại+idx ⇒ bỏ - một batch xử lý lại không ghi hai lần); trả về tổng số mục */
export async function addMeetingItems(id: string, items: readonly MeetingItem[], now: Date): Promise<number> {
  const s = await getMeeting(id);
  if (!s || s.status !== "open") return 0;
  const key = (x: MeetingItem) => `${x.t}:${x.msgId}:${x.idx ?? 0}`;
  const seen = new Set(s.items.map(key));
  const merged = [...s.items];
  for (const it of items) {
    if (merged.length >= MEETING_MAX_ITEMS) break;
    if (seen.has(key(it))) continue;
    seen.add(key(it));
    merged.push(it);
  }
  if (merged.length === s.items.length) return merged.length;
  await getDb().run("UPDATE meeting_sessions SET items_json = ?, updated_at = ? WHERE id = ? AND status = 'open'", [JSON.stringify(merged), now.toISOString(), id]);
  return merged.length;
}

/** NGUYÊN TỬ open → ended, nhớ tin đã soạn nháp biên bản (lưu chỉ được ở tin SAU tin này) */
export async function endMeeting(id: string, draftAnchor: string, now: Date): Promise<boolean> {
  const r = await getDb().run("UPDATE meeting_sessions SET status = 'ended', draft_anchor = ?, updated_at = ? WHERE id = ? AND status = 'open'", [draftAnchor.slice(0, 190), now.toISOString(), id]);
  return r.changes === 1;
}

/** Soạn lại nháp (chủ sửa biên bản) - vẫn ended, tin neo mới */
export async function redraftMeeting(id: string, draftAnchor: string, now: Date): Promise<void> {
  await getDb().run("UPDATE meeting_sessions SET draft_anchor = ?, updated_at = ? WHERE id = ? AND status = 'ended'", [draftAnchor.slice(0, 190), now.toISOString(), id]);
}

export async function markMeetingSaved(id: string, coverEntryId: number, now: Date): Promise<boolean> {
  const r = await getDb().run("UPDATE meeting_sessions SET status = 'saved', cover_entry_id = ?, updated_at = ? WHERE id = ? AND status = 'ended'", [coverEntryId, now.toISOString(), id]);
  return r.changes === 1;
}

export async function cancelMeeting(id: string, now: Date): Promise<boolean> {
  const r = await getDb().run("UPDATE meeting_sessions SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('open', 'ended')", [now.toISOString(), id]);
  return r.changes === 1;
}

/** Các cuộc họp đã lưu trong khoảng (cho bản tóm tắt tuần, S121-M6) */
export async function savedMeetingsBetween(accountId: string, threadId: string, fromIso: string, toIso: string): Promise<MeetingSession[]> {
  const rows = await getDb().all<Row>(
    `SELECT ${COLS} FROM meeting_sessions WHERE account_id = ? AND thread_id = ? AND status = 'saved' AND started_at >= ? AND started_at < ? ORDER BY started_at ASC LIMIT 50`,
    [accountId, threadId, fromIso, toIso],
  );
  return rows.map(toSession);
}
