/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8 — nhật ký đọc tài liệu `cell_doc_reads` (doc 35 §3, D140-10): MỘT dòng mỗi lần đọc một tệp.
// [2026-10-25 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B32 — nguồn gốc (DR-5: model, prompt_version sha8, contract_version, gates) + cờ ca khó hard_case (DR-8).
// Dữ liệu VẬN HÀNH của cell, không phải bản ghi của chủ (bản ghi của chủ là dòng journal TL-). KHÔNG BAO GIỜ lưu chữ đã đọc: chỉ số đếm, mã, điểm.
// Chuỗi đọc (lane BC) GỌI các hàm ở đây; ghi nhật ký không bao giờ làm hỏng lượt đọc (lỗi ⇒ log warn, trả 0 / bỏ qua).
import { getDb, type SqlParam } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { dayKeyOf } from "../shared/zone-time.js";

const log = createLogger("doc-read-log");

export type DocReadMedia = "image" | "pdf" | "office" | "audio" | "video" | "text";
export type DocReadStatus = "running" | "full" | "partial" | "failed" | "skipped";
export type BookState = "none" | "offered" | "recorded" | "declined" | "expired";
export type DocReadLogRow = {
  tenantId: number;
  accountId: string;
  threadId: string;
  channel: "zalo" | "web" | "group" | "other";
  journalRef: string | null;
  msgId: string | null;
  subjectRef: string;
  media: DocReadMedia;
  mime: string;
  bytes: number;
  pagesTotal: number;
  pagesRead: number;
  pagesFailed: number[];
  method: "text_layer" | "ocr" | "mixed" | "stt" | "video" | "none";
  status: DocReadStatus;
  reason: string | null;
  docType: string | null;
  docTypeConf: number | null;
  sensitive: boolean;
  bookState: BookState;
  bookFamily: string | null;
  bookRefs: string[];
  bookReason: string | null;
  /** book-intent@1 JSON while offered */
  bookIntent: Record<string, unknown> | null;
  /** ISO */
  offeredAt: string | null;
  units: { ocr_page?: number; stt_minute?: number; video_minute?: number };
  model: string;
  promptVersion: string;
  contractVersion: string;
  gates: Record<string, boolean | string>;
  hardCase: boolean;
  ms: number;
  attempt: number;
};
export type DocReadRecord = DocReadLogRow & { id: number; createdAt: string };

export type DocReadsDaily = {
  day: string;
  totals: { files: number; ocr_page: number; stt_minute: number; video_minute: number; median_ms: number; hard_case: number; sensitive: number };
  by_media: Record<string, { files: number; full_pct: number }>;
  by_doc_type: Record<string, { files: number; sure_pct: number }>;
  by_status: Record<string, number>;
  by_book_state: Record<string, number>;
  gate_fail: Record<string, number>;
  last7: { day: string; files: number; full_pct: number }[];
};

/** Một hàng danh sách cho dashboard vận hành — KHÔNG có chữ đã đọc, KHÔNG có thẻ book-intent; số Zalo đã che (•••1234). */
export type DocReadListItem = {
  id: number;
  created_at: string;
  journal_ref: string | null;
  media: string;
  status: string;
  pages_total: number;
  pages_read: number;
  pages_failed: number[];
  units: DocReadLogRow["units"];
  doc_type: string | null;
  book_state: string;
  book_refs: string[];
  reason: string | null;
  model: string;
  ms: number;
  subject_ref: string;
  // thêm cho ngăn bên (chỉ mã / số):
  tenant_id: number;
  account: string;
  channel: string;
  method: string;
  mime: string;
  bytes: number;
  doc_type_conf: number | null;
  sensitive: boolean;
  book_family: string | null;
  book_reason: string | null;
  prompt_version: string;
  contract_version: string;
  gates: Record<string, boolean | string>;
  hard_case: boolean;
  attempt: number;
};

/** Giờ VN cho cột `day` (doc 35 §3) — cố định, không theo múi giờ cấu hình của bot */
export const DOC_READS_TZ = "Asia/Ho_Chi_Minh";
/** DOC_READS_RETENTION_DAYS (mặc định 90). Đọc thẳng process.env — env.ts không khai báo khoá này. */
export const DOC_READS_RETENTION_DAYS = ((): number => {
  const n = Number(process.env.DOC_READS_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 7 && n <= 3650 ? n : 90;
})();
/** thẻ mời ghi sổ chờ trả lời tối đa 15 phút (R-ONE-ASK) */
export const BOOK_OFFER_TTL_MS = 15 * 60_000;
/** doc_type_conf ≥ 0.8 = "chắc" (doc 35 §2 ③) */
export const DOC_TYPE_SURE = 0.8;
/** 18 khoá của contracts/DOC-TYPES-v1.json (test so khớp file) — ngoài danh sách / null ⇒ "unknown" */
export const DOC_TYPE_KEYS = [
  "invoice", "receipt_in", "receipt_out", "bill", "bank_statement", "quote", "order", "contract", "minutes",
  "drawing", "tech_dossier", "handwritten_note", "id_card", "admin_letter", "business_card", "customer_form", "photo", "other",
] as const;
const DOC_TYPE_SET = new Set<string>(DOC_TYPE_KEYS);

const MEDIA = new Set(["image", "pdf", "office", "audio", "video", "text"]);
const STATUS = new Set(["running", "full", "partial", "failed", "skipped"]);
const BOOK = new Set(["none", "offered", "recorded", "declined", "expired"]);
const METHOD = new Set(["text_layer", "ocr", "mixed", "stt", "video", "none"]);
const CHANNEL = new Set(["zalo", "web", "group", "other"]);
const INTENT_MAX_CHARS = 4000;

type DbRow = {
  id: number;
  created_at: string;
  updated_at: string;
  day: string;
  tenant_id: number;
  account_id: string;
  thread_id: string;
  channel: string;
  journal_ref: string | null;
  msg_id: string | null;
  subject_ref: string;
  media: string;
  mime: string;
  bytes: number;
  pages_total: number;
  pages_read: number;
  pages_failed_json: string;
  method: string;
  status: string;
  reason: string | null;
  doc_type: string | null;
  doc_type_conf: number | null;
  is_sensitive: number;
  book_state: string;
  book_family: string | null;
  book_refs_json: string;
  book_reason: string | null;
  book_intent_json: string | null;
  offered_at: string | null;
  units_json: string;
  model: string;
  prompt_version: string;
  contract_version: string;
  gates_json: string;
  hard_case: number;
  ms: number;
  attempt: number;
};

const COLS =
  "id, created_at, updated_at, day, tenant_id, account_id, thread_id, channel, journal_ref, msg_id, subject_ref, media, mime, bytes, pages_total, pages_read, pages_failed_json, method, status, reason, doc_type, doc_type_conf, is_sensitive, book_state, book_family, book_refs_json, book_reason, book_intent_json, offered_at, units_json, model, prompt_version, contract_version, gates_json, hard_case, ms, attempt";

// ---------- làm sạch (thuần) ----------
const str = (v: unknown, max: number): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v)).slice(0, max);
const strOrNull = (v: unknown, max: number): string | null => (v === null || v === undefined || v === "" ? null : str(v, max));
const int = (v: unknown, min = 0): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min ? n : min;
};
const pick = <T extends string>(v: unknown, set: Set<string>, dflt: T): T => (typeof v === "string" && set.has(v) ? (v as T) : dflt);
function parseJson<T>(raw: string | null | undefined, dflt: T): T {
  if (!raw) return dflt;
  try {
    const v: unknown = JSON.parse(raw);
    return (v ?? dflt) as T;
  } catch {
    return dflt;
  }
}
function cleanPages(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => Math.round(Number(x))).filter((x) => Number.isFinite(x) && x >= 0))].sort((a, b) => a - b).slice(0, 2000);
}
function cleanUnits(v: unknown): DocReadLogRow["units"] {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out: DocReadLogRow["units"] = {};
  for (const k of ["ocr_page", "stt_minute", "video_minute"] as const) {
    const n = Number(o[k]);
    if (Number.isFinite(n) && n > 0) out[k] = Math.round(n * 100) / 100;
  }
  return out;
}
function cleanGates(v: unknown): Record<string, boolean | string> {
  const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const out: Record<string, boolean | string> = {};
  for (const [k, x] of Object.entries(o).slice(0, 40)) {
    if (typeof x === "boolean") out[k.slice(0, 40)] = x;
    else if (typeof x === "string") out[k.slice(0, 40)] = x.slice(0, 80);
  }
  return out;
}
const cleanRefs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => str(x, 40)).filter(Boolean).slice(0, 20) : []);
function intentJson(v: unknown): string | null {
  if (!v || typeof v !== "object") return null;
  const s = JSON.stringify(v);
  if (s.length > INTENT_MAX_CHARS) {
    log.warn({ chars: s.length }, "book-intent@1 quá lớn - không lưu");
    return null;
  }
  return s;
}
const conf = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, Math.round(n * 1000) / 1000)) : null;
};

/** Một gate "trượt": false, hoặc chuỗi không phải ok/pass/skip */
export function gateFailed(v: boolean | string): boolean {
  return v === false || (typeof v === "string" && !/^(ok|pass|passed|true|skip|skipped)$/i.test(v.trim()));
}

/** khoá loại tài liệu cho thống kê: ngoài 18 khoá ⇒ unknown */
export const docTypeKey = (t: string | null | undefined): string => (t && DOC_TYPE_SET.has(t) ? t : "unknown");

function toRecord(r: DbRow): DocReadRecord {
  return {
    id: Number(r.id),
    createdAt: r.created_at,
    tenantId: Number(r.tenant_id),
    accountId: r.account_id,
    threadId: r.thread_id,
    channel: pick(r.channel, CHANNEL, "other"),
    journalRef: r.journal_ref,
    msgId: r.msg_id,
    subjectRef: r.subject_ref,
    media: pick(r.media, MEDIA, "text"),
    mime: r.mime,
    bytes: Number(r.bytes),
    pagesTotal: Number(r.pages_total),
    pagesRead: Number(r.pages_read),
    pagesFailed: cleanPages(parseJson(r.pages_failed_json, [])),
    method: pick(r.method, METHOD, "none"),
    status: pick(r.status, STATUS, "running"),
    reason: r.reason,
    docType: r.doc_type,
    docTypeConf: r.doc_type_conf === null || r.doc_type_conf === undefined ? null : Number(r.doc_type_conf),
    sensitive: Number(r.is_sensitive) === 1,
    bookState: pick(r.book_state, BOOK, "none"),
    bookFamily: r.book_family,
    bookRefs: cleanRefs(parseJson(r.book_refs_json, [])),
    bookReason: r.book_reason,
    bookIntent: parseJson<Record<string, unknown> | null>(r.book_intent_json, null),
    offeredAt: r.offered_at,
    units: cleanUnits(parseJson(r.units_json, {})),
    model: r.model,
    promptVersion: r.prompt_version,
    contractVersion: r.contract_version,
    gates: cleanGates(parseJson(r.gates_json, {})),
    hardCase: Number(r.hard_case) === 1,
    ms: Number(r.ms),
    attempt: Number(r.attempt),
  };
}

/** "9876543210123" → "•••0123" (như outreach/ui-shape) */
const maskAccount = (id: string): string => {
  const s = id.replace(/[^0-9A-Za-z]/g, "");
  return s.length > 4 ? `•••${s.slice(-4)}` : s;
};

function toListItem(r: DocReadRecord): DocReadListItem {
  return {
    id: r.id,
    created_at: r.createdAt,
    journal_ref: r.journalRef,
    media: r.media,
    status: r.status,
    pages_total: r.pagesTotal,
    pages_read: r.pagesRead,
    pages_failed: r.pagesFailed,
    units: r.units,
    doc_type: r.docType,
    book_state: r.bookState,
    book_refs: r.bookRefs,
    reason: r.reason,
    model: r.model,
    ms: r.ms,
    subject_ref: r.subjectRef,
    tenant_id: r.tenantId,
    account: maskAccount(r.accountId),
    channel: r.channel,
    method: r.method,
    mime: r.mime,
    bytes: r.bytes,
    doc_type_conf: r.docTypeConf,
    sensitive: r.sensitive,
    book_family: r.bookFamily,
    book_reason: r.bookReason,
    prompt_version: r.promptVersion,
    contract_version: r.contractVersion,
    gates: r.gates,
    hard_case: r.hardCase,
    attempt: r.attempt,
  };
}

/** patch (camelCase) ⇒ cặp cột / giá trị đã làm sạch. Thuần. */
function columnsOf(p: Partial<DocReadLogRow>): [string, SqlParam][] {
  const out: [string, SqlParam][] = [];
  const has = (k: keyof DocReadLogRow): boolean => Object.prototype.hasOwnProperty.call(p, k) && p[k] !== undefined;
  if (has("tenantId")) out.push(["tenant_id", int(p.tenantId)]);
  if (has("accountId")) out.push(["account_id", str(p.accountId, 64)]);
  if (has("threadId")) out.push(["thread_id", str(p.threadId, 64)]);
  if (has("channel")) out.push(["channel", pick(p.channel, CHANNEL, "other")]);
  if (has("journalRef")) out.push(["journal_ref", strOrNull(p.journalRef, 40)]);
  if (has("msgId")) out.push(["msg_id", strOrNull(p.msgId, 64)]);
  if (has("subjectRef")) out.push(["subject_ref", str(p.subjectRef, 96)]);
  if (has("media")) out.push(["media", pick(p.media, MEDIA, "text")]);
  if (has("mime")) out.push(["mime", str(p.mime, 128)]);
  if (has("bytes")) out.push(["bytes", int(p.bytes)]);
  if (has("pagesTotal")) out.push(["pages_total", int(p.pagesTotal)]);
  if (has("pagesRead")) out.push(["pages_read", int(p.pagesRead)]);
  if (has("pagesFailed")) out.push(["pages_failed_json", JSON.stringify(cleanPages(p.pagesFailed))]);
  if (has("method")) out.push(["method", pick(p.method, METHOD, "none")]);
  if (has("status")) out.push(["status", pick(p.status, STATUS, "running")]);
  if (has("reason")) out.push(["reason", strOrNull(p.reason, 300)]);
  if (has("docType")) out.push(["doc_type", strOrNull(p.docType, 40)]);
  if (has("docTypeConf")) out.push(["doc_type_conf", conf(p.docTypeConf)]);
  if (has("sensitive")) out.push(["is_sensitive", p.sensitive ? 1 : 0]);
  if (has("bookState")) out.push(["book_state", pick(p.bookState, BOOK, "none")]);
  if (has("bookFamily")) out.push(["book_family", strOrNull(p.bookFamily, 40)]);
  if (has("bookRefs")) out.push(["book_refs_json", JSON.stringify(cleanRefs(p.bookRefs))]);
  if (has("bookReason")) out.push(["book_reason", strOrNull(p.bookReason, 300)]);
  if (has("bookIntent")) out.push(["book_intent_json", intentJson(p.bookIntent)]);
  if (has("offeredAt")) out.push(["offered_at", strOrNull(p.offeredAt, 32)]);
  if (has("units")) out.push(["units_json", JSON.stringify(cleanUnits(p.units))]);
  if (has("model")) out.push(["model", str(p.model, 128)]);
  if (has("promptVersion")) out.push(["prompt_version", str(p.promptVersion, 40)]);
  if (has("contractVersion")) out.push(["contract_version", str(p.contractVersion, 40)]);
  if (has("gates")) out.push(["gates_json", JSON.stringify(cleanGates(p.gates))]);
  if (has("hardCase")) out.push(["hard_case", p.hardCase ? 1 : 0]);
  if (has("ms")) out.push(["ms", int(p.ms)]);
  if (has("attempt")) out.push(["attempt", int(p.attempt, 1)]);
  // DR-8: đọc dở luôn là ca khó (dù chuỗi đọc quên đặt cờ)
  if (p.status === "partial" && !has("hardCase")) out.push(["hard_case", 1]);
  return out;
}

// ---------- dọn theo hạn giữ (lười: tối đa 1 lần / 6 giờ, nền, không chờ) ----------
let lastPrune = 0;
function maybePrune(): void {
  const now = Date.now();
  if (now - lastPrune < 6 * 3600_000) return;
  lastPrune = now;
  void bizcityPruneDocReads(now).catch(() => undefined);
}

/** Ghi một lần đọc (mặc định cho mọi trường còn thiếu). Trả id; lỗi DB ⇒ 0 (không bao giờ ném — nhật ký không được làm hỏng lượt đọc). */
export async function bizcityLogDocRead(row: Partial<DocReadLogRow> & Pick<DocReadLogRow, "tenantId" | "accountId" | "subjectRef" | "media">): Promise<number> {
  try {
    const at = new Date().toISOString();
    const full: Partial<DocReadLogRow> = {
      threadId: "",
      channel: "other",
      journalRef: null,
      msgId: null,
      mime: "",
      bytes: 0,
      pagesTotal: 0,
      pagesRead: 0,
      pagesFailed: [],
      method: "none",
      status: "running",
      reason: null,
      docType: null,
      docTypeConf: null,
      sensitive: false,
      bookState: "none",
      bookFamily: null,
      bookRefs: [],
      bookReason: null,
      bookIntent: null,
      offeredAt: null,
      units: {},
      model: "",
      promptVersion: "",
      contractVersion: "",
      gates: {},
      ms: 0,
      attempt: 1,
      ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined)),
    };
    if (full.bookState === "offered" && !full.offeredAt) full.offeredAt = at;
    const cols = columnsOf(full);
    if (!cols.some(([c]) => c === "hard_case")) cols.push(["hard_case", 0]);
    cols.push(["created_at", at], ["updated_at", at], ["day", dayKeyOf(at, DOC_READS_TZ)]);
    const r = await getDb().run(`INSERT INTO cell_doc_reads (${cols.map(([c]) => c).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, cols.map(([, v]) => v));
    maybePrune();
    return Number(r.lastInsertId) || 0;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), subject: String(row.subjectRef).slice(0, 40) }, "Không ghi được nhật ký đọc - bỏ qua");
    return 0;
  }
}

/** Sửa một dòng (chỉ trường có trong patch). Không bao giờ ném. */
export async function bizcityUpdateDocRead(id: number, patch: Partial<DocReadLogRow>): Promise<void> {
  if (!Number.isInteger(id) || id <= 0) return;
  try {
    const p: Partial<DocReadLogRow> = { ...patch };
    if (p.bookState === "offered" && p.offeredAt === undefined) p.offeredAt = new Date().toISOString();
    if (p.bookState !== undefined && p.bookState !== "offered" && p.bookIntent === undefined) p.bookIntent = null;
    const cols = columnsOf(p).filter(([c]) => c !== "created_at" && c !== "day");
    if (cols.length === 0) return;
    cols.push(["updated_at", new Date().toISOString()]);
    await getDb().run(`UPDATE cell_doc_reads SET ${cols.map(([c]) => `${c} = ?`).join(", ")} WHERE id = ?`, [...cols.map(([, v]) => v), id]);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), id }, "Không sửa được nhật ký đọc - bỏ qua");
  }
}

/** Một dòng theo id (route Đọc lại); null nếu không có */
export async function bizcityGetDocRead(id: number): Promise<DocReadRecord | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const r = await getDb().get<DbRow>(`SELECT ${COLS} FROM cell_doc_reads WHERE id = ?`, [id]);
  return r ? toRecord(r) : null;
}

/** Lần đọc mới nhất của một tệp trong một tenant */
export async function bizcityLatestDocRead(tenantId: number, subjectRef: string): Promise<DocReadRecord | null> {
  const r = await getDb().get<DbRow>(`SELECT ${COLS} FROM cell_doc_reads WHERE tenant_id = ? AND subject_ref = ? ORDER BY id DESC LIMIT 1`, [int(tenantId), str(subjectRef, 96)]);
  return r ? toRecord(r) : null;
}

/** Thẻ mời ghi sổ còn hiệu lực (≤ 15 phút) mới nhất của một chat; không có ⇒ null */
export async function bizcityPendingBookOffer(accountId: string, threadId: string, nowMs: number = Date.now()): Promise<DocReadRecord | null> {
  const since = new Date(nowMs - BOOK_OFFER_TTL_MS).toISOString();
  const r = await getDb().get<DbRow>(
    `SELECT ${COLS} FROM cell_doc_reads WHERE account_id = ? AND thread_id = ? AND book_state = 'offered' AND offered_at >= ? ORDER BY offered_at DESC, id DESC LIMIT 1`,
    [str(accountId, 64), str(threadId, 64), since],
  );
  return r ? toRecord(r) : null;
}

/** Thẻ đã mời (còn chờ hoặc đã hết hạn chưa trả lời) của một số từ một thời điểm — cho tin cuối ngày (doc 35 §5) */
export async function bizcityOffersWaiting(accountId: string, sinceIso: string): Promise<DocReadRecord[]> {
  const rows = await getDb().all<DbRow>(
    `SELECT ${COLS} FROM cell_doc_reads WHERE account_id = ? AND book_state IN ('offered', 'expired') AND COALESCE(offered_at, created_at) >= ? ORDER BY id ASC LIMIT 200`,
    [str(accountId, 64), str(sinceIso, 32)],
  );
  return rows.map(toRecord);
}

/** Đổi trạng thái ghi sổ trên dòng MỚI NHẤT của tệp; khác `offered` ⇒ xoá thẻ book-intent@1. Không bao giờ ném. */
export async function bizcitySetBookState(tenantId: number, subjectRef: string, state: BookState, extra?: { family?: string; refs?: string[]; reason?: string }): Promise<void> {
  try {
    const last = await getDb().get<{ id: number }>("SELECT id FROM cell_doc_reads WHERE tenant_id = ? AND subject_ref = ? ORDER BY id DESC LIMIT 1", [int(tenantId), str(subjectRef, 96)]);
    if (!last) return;
    const patch: Partial<DocReadLogRow> = { bookState: state };
    if (extra?.family !== undefined) patch.bookFamily = extra.family;
    if (extra?.refs !== undefined) patch.bookRefs = extra.refs;
    if (extra?.reason !== undefined) patch.bookReason = extra.reason;
    if (state !== "offered") patch.bookIntent = null;
    await bizcityUpdateDocRead(Number(last.id), patch);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không đổi được trạng thái ghi sổ - bỏ qua");
  }
}

const pct = (a: number, b: number): number => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const prevDayKey = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAILY_ROW_CAP = 20_000;

/** Khóa ngày VN của "bây giờ" */
export const docReadsToday = (now: Date = new Date()): string => dayKeyOf(now.toISOString(), DOC_READS_TZ);

/** Khoá nhóm "theo loại tệp": PDF tách "pdf" (lớp chữ) / "pdf_scan" (phải OCR) như doc 35 §2 ② */
export const mediaKey = (media: string, method: string): string => (media === "pdf" && (method === "ocr" || method === "mixed") ? "pdf_scan" : media);

/** Thuần: gom một ngày từ các dòng (test dùng trực tiếp) */
export function bizcityAggregateDocReads(day: string, rows: readonly DocReadRecord[], last7: DocReadsDaily["last7"] = []): DocReadsDaily {
  const out: DocReadsDaily = {
    day,
    totals: { files: rows.length, ocr_page: 0, stt_minute: 0, video_minute: 0, median_ms: 0, hard_case: 0, sensitive: 0 },
    by_media: {},
    by_doc_type: {},
    by_status: {},
    by_book_state: {},
    gate_fail: {},
    last7,
  };
  const mediaFull: Record<string, number> = {};
  const typeSure: Record<string, number> = {};
  const ms: number[] = [];
  for (const r of rows) {
    out.totals.ocr_page += r.units.ocr_page ?? 0;
    out.totals.stt_minute += r.units.stt_minute ?? 0;
    out.totals.video_minute += r.units.video_minute ?? 0;
    if (r.hardCase) out.totals.hard_case++;
    if (r.sensitive) out.totals.sensitive++;
    if (r.ms > 0 && r.status !== "running") ms.push(r.ms);
    const mk = mediaKey(r.media, r.method);
    out.by_media[mk] = { files: (out.by_media[mk]?.files ?? 0) + 1, full_pct: 0 };
    if (r.status === "full") mediaFull[mk] = (mediaFull[mk] ?? 0) + 1;
    const tk = docTypeKey(r.docType);
    out.by_doc_type[tk] = { files: (out.by_doc_type[tk]?.files ?? 0) + 1, sure_pct: 0 };
    if (tk !== "unknown" && (r.docTypeConf ?? 0) >= DOC_TYPE_SURE) typeSure[tk] = (typeSure[tk] ?? 0) + 1;
    out.by_status[r.status] = (out.by_status[r.status] ?? 0) + 1;
    out.by_book_state[r.bookState] = (out.by_book_state[r.bookState] ?? 0) + 1;
    for (const [g, v] of Object.entries(r.gates)) if (gateFailed(v)) out.gate_fail[g] = (out.gate_fail[g] ?? 0) + 1;
  }
  for (const [k, v] of Object.entries(out.by_media)) v.full_pct = pct(mediaFull[k] ?? 0, v.files);
  for (const [k, v] of Object.entries(out.by_doc_type)) v.sure_pct = pct(typeSure[k] ?? 0, v.files);
  for (const k of ["ocr_page", "stt_minute", "video_minute"] as const) out.totals[k] = Math.round(out.totals[k] * 100) / 100;
  ms.sort((a, b) => a - b);
  out.totals.median_ms = ms.length === 0 ? 0 : ms.length % 2 ? ms[(ms.length - 1) / 2]! : Math.round((ms[ms.length / 2 - 1]! + ms[ms.length / 2]!) / 2);
  return out;
}

/** Tổng hợp một ngày (giờ VN) cho màn "📄 Đọc tài liệu" (khối ①–⑤, ⑦) */
export async function bizcityDocReadsDaily(q: { day: string; tenantId?: number; accountId?: string }): Promise<DocReadsDaily> {
  const day = DAY_RE.test(q.day) ? q.day : docReadsToday();
  const where: string[] = [];
  const args: SqlParam[] = [];
  if (q.tenantId !== undefined) {
    where.push("tenant_id = ?");
    args.push(int(q.tenantId));
  }
  if (q.accountId) {
    where.push("account_id = ?");
    args.push(str(q.accountId, 64));
  }
  const extra = where.length ? ` AND ${where.join(" AND ")}` : "";
  const rows = await getDb().all<DbRow>(`SELECT ${COLS} FROM cell_doc_reads WHERE day = ?${extra} ORDER BY id DESC LIMIT ${DAILY_ROW_CAP}`, [day, ...args]);
  const from = prevDayKey(day, 6);
  const g = await getDb().all<{ day: string; status: string; n: number }>(
    `SELECT day, status, COUNT(*) AS n FROM cell_doc_reads WHERE day >= ? AND day <= ?${extra} GROUP BY day, status`,
    [from, day, ...args],
  );
  const last7: DocReadsDaily["last7"] = [];
  for (let i = 6; i >= 0; i--) {
    const d = prevDayKey(day, i);
    const of = g.filter((x) => x.day === d);
    const files = of.reduce((a, x) => a + Number(x.n), 0);
    const full = of.filter((x) => x.status === "full").reduce((a, x) => a + Number(x.n), 0);
    last7.push({ day: d, files, full_pct: pct(full, files) });
  }
  return bizcityAggregateDocReads(day, rows.map(toRecord), last7);
}

/** Danh sách các lần đọc (mới nhất trước), phân trang bằng id; KHÔNG có chữ đã đọc */
export async function bizcityListDocReads(q: {
  day?: string;
  tenantId?: number;
  accountId?: string;
  status?: string;
  docType?: string;
  bookState?: string;
  cursor?: number;
  limit?: number;
}): Promise<{ items: DocReadListItem[]; next_cursor: number | null }> {
  const where: string[] = [];
  const args: SqlParam[] = [];
  if (q.day && DAY_RE.test(q.day)) {
    where.push("day = ?");
    args.push(q.day);
  }
  if (q.tenantId !== undefined) {
    where.push("tenant_id = ?");
    args.push(int(q.tenantId));
  }
  if (q.accountId) {
    where.push("account_id = ?");
    args.push(str(q.accountId, 64));
  }
  if (q.status) {
    // "problem" = dở + lỗi (danh sách chất lượng ④)
    if (q.status === "problem") where.push("status IN ('partial', 'failed')");
    else {
      where.push("status = ?");
      args.push(str(q.status, 16));
    }
  }
  if (q.docType) {
    if (q.docType === "unknown") {
      where.push(`(doc_type IS NULL OR doc_type NOT IN (${DOC_TYPE_KEYS.map(() => "?").join(", ")}))`);
      args.push(...DOC_TYPE_KEYS);
    } else {
      where.push("doc_type = ?");
      args.push(str(q.docType, 40));
    }
  }
  if (q.bookState) {
    where.push("book_state = ?");
    args.push(str(q.bookState, 16));
  }
  if (q.cursor !== undefined && Number.isInteger(q.cursor) && q.cursor > 0) {
    where.push("id < ?");
    args.push(q.cursor);
  }
  const limit = Math.max(1, Math.min(200, Math.round(Number(q.limit) || 50)));
  const rows = await getDb().all<DbRow>(
    `SELECT ${COLS} FROM cell_doc_reads${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ${limit + 1}`,
    args,
  );
  const page = rows.slice(0, limit).map(toRecord).map(toListItem);
  return { items: page, next_cursor: rows.length > limit && page.length ? page[page.length - 1]!.id : null };
}

/** Xoá dòng quá hạn giữ (DOC_READS_RETENTION_DAYS, mặc định 90 ngày). Trả số dòng đã xoá. */
export async function bizcityPruneDocReads(nowMs: number = Date.now()): Promise<number> {
  const cutoff = new Date(nowMs - DOC_READS_RETENTION_DAYS * 86_400_000).toISOString();
  const r = await getDb().run("DELETE FROM cell_doc_reads WHERE created_at < ?", [cutoff]);
  return r.changes;
}
