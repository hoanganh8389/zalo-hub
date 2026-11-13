// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 10:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B4 — nháp gửi thay chủ (cũng là sổ trace cho admin client, D120-18).
import { randomBytes } from "node:crypto";
import { getDb } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

/**
 * Một dòng `outreach_drafts` = một lần chủ nhờ gửi. Vòng đời:
 *   pending ──approve──▶ sending ──▶ sent | partial | failed
 *      │                                   (kết quả từng người trong result_json)
 *      ├──"huỷ"──▶ rejected
 *      └──quá hạn──▶ expired
 *   waiting_first_contact (người nhận chưa từng nhắn với số, D120-16) ──họ nhắn tới──▶ pending (chủ được hỏi lại)
 *
 * `claimDraft` giành nháp bằng MỘT câu UPDATE có điều kiện (pending → sending) nên hai lần "gửi" liền nhau không gửi hai lần.
 */

/** body: nội dung RIÊNG cho người này (cá nhân hoá, PHASE-0.120 S120-B10); vắng ⇒ dùng body chung của nháp */
export type OutreachRecipient = { threadId: string; threadType: 0 | 1; name: string; body?: string };
/** File trong kho chat CHỦ (media-store, tiền tố doc-) - SW2 */
export type OutreachAttachment = { relPath: string; fileName: string };
export type RecipientOutcome = { threadId: string; name: string; status: "sent" | "failed" | "blocked" | "scheduled"; reason?: string; at: string; jobId?: string };
export type DraftStatus = "pending" | "waiting_first_contact" | "sending" | "sent" | "partial" | "failed" | "scheduled" | "rejected" | "expired";

export type OutreachDraft = {
  id: string;
  tenantId: number;
  accountId: string;
  ownerThreadId: string;
  code: string;
  recipients: OutreachRecipient[];
  body: string;
  signature: string;
  attachment: OutreachAttachment | null;
  /** ISO UTC; rỗng = gửi ngay khi duyệt */
  sendAt: string;
  status: DraftStatus;
  createdTurnId: number;
  results: RecipientOutcome[];
  errorCode: string;
  createdAt: string;
  expiresAt: string;
  decidedAt: string;
};

type Row = {
  id: string;
  tenant_id: number;
  account_id: string;
  owner_thread_id: string;
  code: string;
  recipients_json: string;
  body: string;
  signature: string;
  attachment_json: string;
  send_at: string;
  status: string;
  created_turn_id: number;
  result_json: string;
  error_code: string;
  created_at: string;
  expires_at: string;
  decided_at: string;
};

const COLS =
  "id, tenant_id, account_id, owner_thread_id, code, recipients_json, body, signature, attachment_json, send_at, status, created_turn_id, result_json, error_code, created_at, expires_at, decided_at";

function parseArr<T>(raw: string): T[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function parseAttachment(raw: string): OutreachAttachment | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<OutreachAttachment>;
    return typeof v.relPath === "string" && typeof v.fileName === "string" ? { relPath: v.relPath, fileName: v.fileName } : null;
  } catch {
    return null;
  }
}

const toDraft = (r: Row): OutreachDraft => ({
  id: r.id,
  tenantId: Number(r.tenant_id),
  accountId: r.account_id,
  ownerThreadId: r.owner_thread_id,
  code: r.code,
  recipients: parseArr<OutreachRecipient>(r.recipients_json),
  body: r.body,
  signature: r.signature,
  attachment: parseAttachment(r.attachment_json),
  sendAt: r.send_at ?? "",
  status: r.status as DraftStatus,
  createdTurnId: Number(r.created_turn_id),
  results: parseArr<RecipientOutcome>(r.result_json),
  errorCode: r.error_code,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  decidedAt: r.decided_at,
});

/** Mã 4 chữ dễ gõ trên điện thoại (bỏ I/O/0/1 dễ nhầm) */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode(): string {
  const b = randomBytes(4);
  return Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join("");
}

export async function createDraft(p: {
  accountId: string;
  ownerThreadId: string;
  recipients: OutreachRecipient[];
  body: string;
  signature: string;
  attachment?: OutreachAttachment | null;
  sendAt?: string;
  status: "pending" | "waiting_first_contact";
  createdTurnId?: number;
  ttlMinutes: number;
  now: Date;
}): Promise<OutreachDraft> {
  const id = `od_${randomBytes(8).toString("hex")}`;
  const createdAt = p.now.toISOString();
  const expiresAt = new Date(p.now.getTime() + p.ttlMinutes * 60_000).toISOString();
  const code = newCode();
  await getDb().run(
    `INSERT INTO outreach_drafts (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, tenantIdOf(p.accountId), p.accountId, p.ownerThreadId, code, JSON.stringify(p.recipients), p.body, p.signature, p.attachment ? JSON.stringify(p.attachment) : "", p.sendAt ?? "", p.status, p.createdTurnId ?? 0, "[]", "", createdAt, expiresAt, ""],
  );
  return (await getDraft(id)) as OutreachDraft;
}

export async function getDraft(id: string): Promise<OutreachDraft | null> {
  const r = await getDb().get<Row>(`SELECT ${COLS} FROM outreach_drafts WHERE id = ?`, [id]);
  return r ? toDraft(r) : null;
}

/** Nháp quá hạn ⇒ expired (gọi trước mọi lần đọc nháp mở, để "gửi" không bao giờ đi theo nháp đã hết hạn) */
export async function expireStaleDrafts(accountId: string, now: Date): Promise<number> {
  const r = await getDb().run(
    "UPDATE outreach_drafts SET status = 'expired', decided_at = ? WHERE account_id = ? AND status IN ('pending', 'waiting_first_contact') AND expires_at <= ?",
    [now.toISOString(), accountId, now.toISOString()],
  );
  return r.changes;
}

/** Nháp ĐANG CHỜ chủ duyệt trong chat riêng của chủ, mới nhất trước */
export async function listOpenDrafts(accountId: string, ownerThreadId: string, now: Date): Promise<OutreachDraft[]> {
  await expireStaleDrafts(accountId, now);
  const rows = await getDb().all<Row>(
    `SELECT ${COLS} FROM outreach_drafts WHERE account_id = ? AND owner_thread_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 20`,
    [accountId, ownerThreadId],
  );
  return rows.map(toDraft);
}

/** NGUYÊN TỬ: pending → sending. false = đã có lượt khác giành (hoặc đã huỷ/hết hạn) */
export async function claimDraft(id: string, now: Date): Promise<boolean> {
  const r = await getDb().run(
    "UPDATE outreach_drafts SET status = 'sending', decided_at = ? WHERE id = ? AND status = 'pending' AND expires_at > ?",
    [now.toISOString(), id, now.toISOString()],
  );
  return r.changes === 1;
}

export async function finishDraft(id: string, status: "sent" | "partial" | "failed" | "scheduled", results: RecipientOutcome[], errorCode = ""): Promise<void> {
  await getDb().run("UPDATE outreach_drafts SET status = ?, result_json = ?, error_code = ? WHERE id = ? AND status = 'sending'", [
    status,
    JSON.stringify(results),
    errorCode,
    id,
  ]);
}

export async function rejectDraft(id: string, now: Date): Promise<boolean> {
  const r = await getDb().run(
    "UPDATE outreach_drafts SET status = 'rejected', decided_at = ? WHERE id = ? AND status IN ('pending', 'waiting_first_contact')",
    [now.toISOString(), id],
  );
  return r.changes === 1;
}

/** Nháp đang đợi một người nhắn tới lần đầu (D120-16) - so trong JSON người nhận */
export async function listWaitingDrafts(accountId: string, now: Date): Promise<OutreachDraft[]> {
  await expireStaleDrafts(accountId, now);
  const rows = await getDb().all<Row>(
    `SELECT ${COLS} FROM outreach_drafts WHERE account_id = ? AND status = 'waiting_first_contact' ORDER BY created_at ASC LIMIT 50`,
    [accountId],
  );
  return rows.map(toDraft);
}

/** waiting_first_contact → pending, hạn mới tính từ lúc người đó nhắn tới (chủ cần thời gian đọc câu hỏi lại) */
export async function reopenWaitingDraft(id: string, ttlMinutes: number, now: Date): Promise<boolean> {
  const r = await getDb().run(
    "UPDATE outreach_drafts SET status = 'pending', expires_at = ? WHERE id = ? AND status = 'waiting_first_contact'",
    [new Date(now.getTime() + ttlMinutes * 60_000).toISOString(), id],
  );
  return r.changes === 1;
}

/** Sổ gửi thay cho admin trace (D120-18) - mới nhất trước */
export async function listDraftsForAccount(accountId: string, limit: number, sinceIso = ""): Promise<OutreachDraft[]> {
  const rows = await getDb().all<Row>(
    `SELECT ${COLS} FROM outreach_drafts WHERE account_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?`,
    [accountId, sinceIso, Math.max(1, Math.min(500, Math.floor(limit)))],
  );
  return rows.map(toDraft);
}

/**
 * D120-16 - người nhận HỢP LỆ: cuộc trò chuyện đã có ÍT NHẤT MỘT tin từ phía họ (role 'user').
 * Chỉ có tin bot gửi đi mà họ chưa từng trả lời ⇒ vẫn là "chưa từng nhắn".
 */
export async function hasInboundFrom(accountId: string, threadId: string): Promise<boolean> {
  const r = await getDb().get<{ n: number }>(
    "SELECT 1 AS n FROM messages WHERE account_id = ? AND thread_id = ? AND role = 'user' LIMIT 1",
    [accountId, threadId],
  );
  return r !== undefined;
}
