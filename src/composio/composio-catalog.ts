// @axis twin-agent-axis@1 surface channel
import { z } from "zod";
import { CREATE_SLUG, runBookSetup, type Exec, type SetupArgs, type SetupOutcome } from "../sheets/book-setup.js";
import { runChecklistRevise, APPEND_SLUG, type UpdateArgs } from "../sheets/book-update.js";
import { prepareChecklistUpdates, previewUpdates, type ChecklistUpdate } from "../sheets/checklist.js";
import { FAMILIES, TEMPLATES, SHEET_MAX_ENTRY_VND as BOOK_MAX_ENTRY_VND } from "../sheets/book-templates.js";
import { TEMPLATE_IDS, BOOK_FAMILIES, type TemplateId } from "../sheets/template-ids.js"; // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7
import { extractUpdatedRange, extractValues, keyColumnRange, quoteTab, verifyReadBack, vnDay } from "../sheets/sheet-ledger.js"; // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-X2/S2
import type { ComposioToolkit } from "./composio-client.js";

/**
 * PHASE-0.113 S113-B3 — the WHITELIST. The model, the UI and the Hub never name a Composio tool slug: they name an op of this file,
 * whose input is validated here and mapped to fixed slug + arguments. Anything not listed (delete, permissions, page roles, ads,
 * forward, bulk) cannot run through the cell at all (spec §11). Slugs + argument names checked against docs.composio.dev on
 * 2026-10-15 (doc 20) — not yet against a live account (T113-*).
 *
 *   read ops   run immediately (still tenant-checked: page must be selected by this tenant, account must be this tenant's);
 *   write kinds never run on request: they create a DRAFT (composio_actions 'pending'); only an explicit approve sends it.
 */
// [2026-10-15 02:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B3

const pageId = z.string().regex(/^[0-9]{5,30}$/, "page_id là số");
/** `pageId_postId` or a bare numeric id (comment ids come as `<postId>_<commentId>`) */
const fbObjectId = z.string().regex(/^[0-9]{3,30}(_[0-9]{3,30})?$/, "id Facebook không hợp lệ");

/** fields asked from Graph: never `access_token` (LIST_MANAGED_PAGES returns page tokens by default) */
export const FB_PAGE_FIELDS = "id,name,category,tasks";
const FB_POST_FIELDS = "id,message,created_time,permalink_url";
const FB_COMMENT_FIELDS = "id,message,created_time,from,comment_count,parent";
const FB_CONV_FIELDS = "id,updated_time,unread_count,snippet,participants";
const FB_MSG_FIELDS = "id,created_time,from,to,message";

const sheetId = z.string().regex(/^[A-Za-z0-9_-]{20,80}$/, "spreadsheet_id");

export type ReadOp = {
  toolkit: ComposioToolkit;
  slug: string;
  /** the Facebook page the op touches (must be selected by the tenant); null = Gmail / Drive (any ACTIVE account of the tenant) */
  pageOf: ((input: Record<string, unknown>) => string) | null;
  input: z.ZodType<Record<string, unknown>>;
  args: (input: Record<string, unknown>) => Record<string, unknown>;
  timeoutMs: number;
  label: string;
};

const s = (v: unknown): string => String(v ?? "");

export const READ_OPS = {
  "facebook.pages": {
    toolkit: "facebook",
    slug: "FACEBOOK_LIST_MANAGED_PAGES",
    pageOf: null,
    input: z.object({}).strict(),
    args: () => ({ fields: FB_PAGE_FIELDS, limit: 100 }),
    timeoutMs: 20_000,
    label: "Liệt kê Fanpage tài khoản quản lý",
  },
  // [2026-10-16 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B7 (T113-6) — executor `fb.page.permissions` (R0): the permissions the login granted
  // (`pages_messaging`, …) are the only honest way to tell "OAuth ok" from "can read / send" (R-CONNECTOR-6). Account-level, not per page.
  // Slug and empty args are from the Composio catalog, NOT yet proven by a live call (see checklist).
  "facebook.permissions": {
    toolkit: "facebook",
    slug: "FACEBOOK_LIST_PERMISSIONS",
    pageOf: null,
    input: z.object({}).strict(),
    args: () => ({}),
    timeoutMs: 20_000,
    label: "Quyền tài khoản Facebook đã cấp (pages_messaging…)",
  },
  "facebook.posts": {
    toolkit: "facebook",
    slug: "FACEBOOK_GET_PAGE_POSTS",
    pageOf: (i) => s(i.page_id),
    input: z.object({ page_id: pageId, limit: z.number().int().min(1).max(25).default(10), since: z.string().max(40).optional() }),
    args: (i) => ({ page_id: s(i.page_id), limit: i.limit, fields: FB_POST_FIELDS, ...(i.since ? { since: i.since } : {}) }),
    timeoutMs: 20_000,
    label: "Bài viết mới của Fanpage",
  },
  "facebook.comments": {
    toolkit: "facebook",
    slug: "FACEBOOK_GET_COMMENTS",
    pageOf: (i) => s(i.page_id),
    input: z.object({ page_id: pageId, object_id: fbObjectId, limit: z.number().int().min(1).max(50).default(25) }),
    args: (i) => ({ object_id: s(i.object_id), limit: i.limit, order: "reverse_chronological", filter: "stream", fields: FB_COMMENT_FIELDS }),
    timeoutMs: 20_000,
    label: "Bình luận của một bài / một bình luận",
  },
  "facebook.conversations": {
    toolkit: "facebook",
    slug: "FACEBOOK_GET_PAGE_CONVERSATIONS",
    pageOf: (i) => s(i.page_id),
    input: z.object({ page_id: pageId, limit: z.number().int().min(1).max(25).default(10) }),
    args: (i) => ({ page_id: s(i.page_id), limit: i.limit, fields: FB_CONV_FIELDS }),
    timeoutMs: 20_000,
    label: "Hội thoại Messenger của Fanpage",
  },
  "facebook.messages": {
    toolkit: "facebook",
    slug: "FACEBOOK_GET_CONVERSATION_MESSAGES",
    pageOf: (i) => s(i.page_id),
    input: z.object({ page_id: pageId, conversation_id: z.string().regex(/^t_[0-9A-Za-z_-]{3,60}$/, "conversation_id dạng t_…"), limit: z.number().int().min(1).max(25).default(15) }),
    args: (i) => ({ page_id: s(i.page_id), conversation_id: s(i.conversation_id), limit: i.limit, fields: FB_MSG_FIELDS }),
    timeoutMs: 20_000,
    label: "Tin nhắn trong một hội thoại Messenger",
  },
  "gmail.list": {
    toolkit: "gmail",
    slug: "GMAIL_FETCH_EMAILS",
    pageOf: null,
    input: z.object({ query: z.string().max(300).default(""), max_results: z.number().int().min(1).max(20).default(5) }),
    // max_results defaults to 1 at Composio — always explicit; metadata only (bodies via gmail.get)
    args: (i) => ({ ...(s(i.query) ? { query: s(i.query) } : {}), max_results: i.max_results, include_payload: false, verbose: false }),
    timeoutMs: 25_000,
    label: "Tìm / liệt kê thư Gmail",
  },
  "gmail.get": {
    toolkit: "gmail",
    slug: "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
    pageOf: null,
    input: z.object({ message_id: z.string().regex(/^[0-9a-zA-Z]{8,40}$/, "message_id Gmail") }),
    args: (i) => ({ message_id: s(i.message_id), format: "full" }),
    timeoutMs: 25_000,
    label: "Đọc một thư Gmail",
  },
  "drive.find": {
    toolkit: "googledrive",
    slug: "GOOGLEDRIVE_FIND_FILE",
    pageOf: null,
    input: z.object({ q: z.string().max(300).default(""), page_size: z.number().int().min(1).max(20).default(10) }),
    args: (i) => ({ ...(s(i.q) ? { q: s(i.q) } : {}), pageSize: i.page_size, orderBy: "modifiedTime desc", fields: "files(id,name,mimeType,modifiedTime,webViewLink)" }),
    timeoutMs: 25_000,
    label: "Tìm tệp Google Drive",
  },
  "drive.meta": {
    toolkit: "googledrive",
    slug: "GOOGLEDRIVE_GET_FILE_METADATA",
    pageOf: null,
    input: z.object({ file_id: z.string().regex(/^[0-9A-Za-z_-]{10,120}$/, "file_id Drive") }),
    args: (i) => ({ fileId: s(i.file_id), fields: "id,name,mimeType,modifiedTime,size,webViewLink,owners(displayName)" }),
    timeoutMs: 20_000,
    label: "Thông tin một tệp Drive",
  },
  // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-X2/S2
  "sheets.info": {
    toolkit: "googlesheets",
    slug: "GOOGLESHEETS_GET_SPREADSHEET_INFO",
    pageOf: null,
    input: z.object({ spreadsheet_id: sheetId }),
    args: (i) => ({ spreadsheet_id: s(i.spreadsheet_id) }),
    timeoutMs: 25_000,
    label: "Xem bảng tính (tên, các tab)",
  },
  "sheets.values": {
    toolkit: "googlesheets",
    slug: "GOOGLESHEETS_BATCH_GET",
    pageOf: null,
    input: z.object({ spreadsheet_id: sheetId, range: z.string().trim().min(1).max(120).regex(/^[^\n\r]+$/, "range A1") }),
    args: (i) => ({ spreadsheet_id: s(i.spreadsheet_id), ranges: [s(i.range)] }),
    timeoutMs: 30_000,
    label: "Đọc ô trong Google Sheets",
  },
  // [2026-10-23 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo ② U9 (Q128-9: Lịch qua Composio) — the owner's own Google Calendar, next `days` days, single events in
  // start order. Slug / argument names are CANDIDATES from the Composio Google Calendar docs (camelCase like the Calendar API) — to be proven on a real account (executor `coded`).
  "calendar.events": {
    toolkit: "googlecalendar",
    slug: "GOOGLECALENDAR_EVENTS_LIST",
    pageOf: null,
    input: z.object({ days: z.number().int().min(1).max(14).default(7), max_results: z.number().int().min(1).max(50).default(25) }),
    args: (i) => calendarWindow(Number(i.days) || 7, Number(i.max_results) || 25, Date.now()),
    timeoutMs: 25_000,
    label: "Lịch Google sắp tới",
  },
} as const satisfies Record<string, ReadOp>;

/** [2026-10-23 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 U9 — Calendar API window of `calendar.events` (pure, `now` passed in for tests). */
export function calendarWindow(days: number, maxResults: number, now: number): Record<string, unknown> {
  const d = Math.max(1, Math.min(14, Math.trunc(days)));
  return { calendarId: "primary", timeMin: new Date(now).toISOString(), timeMax: new Date(now + d * 86_400_000).toISOString(), singleEvents: true, orderBy: "startTime", maxResults: Math.max(1, Math.min(50, Math.trunc(maxResults))) };
}

/** Google Calendar event id (base32hex 5–1024 per the API; we accept the usual 5–200 of letters, digits, `_`) */
const calEventId = z.string().regex(/^[A-Za-z0-9_]{5,200}$/, "event_id Lịch Google");
/** RFC 3339 date-time with an offset (what the Calendar API takes for start / end) */
const rfc3339 = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, "giờ dạng 2026-10-24T09:00:00+07:00");

// [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-X2/S2 — Google Sheets: two reads. Slugs / argument names are CANDIDATES from the Composio docs — to be proven on a real account (executors stay `coded`, not `verified`).
export type ReadOpName = keyof typeof READ_OPS;
export const READ_OP_NAMES = Object.keys(READ_OPS) as ReadOpName[];

export type WriteKind = {
  toolkit: ComposioToolkit;
  slug: string;
  pageOf: (input: Record<string, unknown>) => string;
  input: z.ZodType<Record<string, unknown>>;
  args: (input: Record<string, unknown>) => Record<string, unknown>;
  /** the one field a reviewer may edit on approve (the text), mapped to its argument name */
  textArg: string;
  /** what the trail and the review card point at */
  targetOf: (input: Record<string, unknown>) => string;
  /** false = refused at draft time (feature flag) */
  enabled: () => boolean;
  label: string;
  /** [2026-10-16 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB4 — runs on the CALLER's own login (Gmail…), not on a selected Fanpage: no page, the action is owned by the person who drafted it and only they approve */
  personal?: boolean;
  /** [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-X2/S2 — false = the reviewer cannot retype the content on approve (structured rows) */
  editable?: boolean;
  /** run at APPROVAL time, before the send: a non-empty string = do not send, the work is already done (e.g. the row already exists) */
  preflight?: (io: WriteIo, args: Record<string, unknown>) => Promise<string>;
  /** run right after a successful send: false = the result could not be proven (read-back) */
  verify?: (io: WriteIo, args: Record<string, unknown>, result: unknown) => Promise<boolean>;
  /** [2026-10-17 02:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J2 — what the trail keeps as the result id (default: provider id / message_id / post_id) */
  resultRefOf?: (result: unknown) => string;
  /** longest text a reviewer may type on approve */
  textMax?: number;
  /** [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — a MULTI-STEP executor (create a file, write the header, read it back, bind it, write the first rows): replaces the single Composio call at approval; it does its own read-backs */
  custom?: (c: { tenantId: number; userRef: string; args: Record<string, unknown>; exec: Exec; beforeAppend?: (rows: string[][]) => Promise<string> }) => Promise<SetupOutcome>;
  /** [2026-10-17 08:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1b (R-JN-15): the journal row is made BEFORE the Sheet is touched and the mirror is reported AFTER (jobs/journal-first.ts) */
  journalFirst?: boolean;
};

/** what a write kind may do besides its own send: read through the SAME login (the service binds tenant + account) */
export type WriteIo = { read: (slug: string, args: Record<string, unknown>) => Promise<unknown | null> };

export const TEXT_MAX = { comment: 8000, message: 1900, post: 20_000, mail: 20_000 } as const;

/** the largest single entry the cell writes without asking again (doc 65 §2 JOB_MAX_AMOUNT) */
export const SHEET_MAX_ENTRY_VND = BOOK_MAX_ENTRY_VND;

type SheetsAppendParsed = { spreadsheet_id: string; tab: string; template: TemplateId; rows: string[][]; source_ref: string; source: string; by: string };
type SheetsCreateParsed = { title: string; template: TemplateId; tab: string; rows: string[][]; source_ref: string; source: string; by: string; add_to?: string };

/** [2026-10-17 03:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W1 — the words → rows step of EVERY book comes from the template registry: an amount / date we are not sure of is refused at DRAFT time (the assistant asks again), never guessed */
function prepareFor(template: TemplateId, entries: readonly unknown[], by: string, sourceRef: string, source: string, ctx: z.RefinementCtx): string[][] {
  const prep = TEMPLATES[template].prepare(entries, { ownerUserRef: by, sourceRef, source, nowIso: new Date().toISOString(), today: vnDay(new Date()) });
  if (!prep.ok) {
    for (const x of prep.issues) ctx.addIssue({ code: "custom", message: `entries.${x.path.join(".")}: ${x.message}`, path: ["entries", ...x.path] });
    return [];
  }
  return prep.rows;
}

const templateEnum = z.enum(TEMPLATE_IDS);
const sourceRefField = z.string().trim().min(3).max(120).regex(/^[A-Za-z0-9_:.#-]+$/, "source_ref");
const tabField = z.string().trim().min(1).max(60).regex(/^[^\[\]*?:\\/!']+$/, "tên tab");

/** [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-X2/S2 (+W1: any book) */
const sheetsAppendInput = z
  .object({
    spreadsheet_id: sheetId,
    tab: tabField,
    template: templateEnum.default("cashbook_v1"),
    entries: z.array(z.unknown()).min(1).max(20),
    source_ref: sourceRefField,
    source: z.string().max(20).default("chat"),
    /** filled by the cell from the caller's user_ref (never by the model): the full ref seeds the record ids */
    _by: z.string().regex(/^[0-9a-f]{64}$/, "user_ref"),
  })
  .transform((v, ctx): SheetsAppendParsed => ({ spreadsheet_id: v.spreadsheet_id, tab: v.tab, template: v.template, rows: prepareFor(v.template, v.entries, v._by, v.source_ref, v.source, ctx), source_ref: v.source_ref, source: v.source, by: v._by }));

/** [2026-10-17 03:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1 — edit checklist rows in place: each item names the row (record_id), the VERSION the editor saw and the changes */
const sheetsUpdateInput = z
  .object({
    spreadsheet_id: sheetId,
    tab: tabField,
    template: z.literal("checklist_v1").default("checklist_v1"),
    items: z.array(z.unknown()).min(1).max(20),
    source_ref: sourceRefField,
    source: z.string().max(20).default("chat"),
    _by: z.string().regex(/^[0-9a-f]{64}$/, "user_ref"),
  })
  .transform((v, ctx): { spreadsheet_id: string; tab: string; items: ChecklistUpdate[]; source_ref: string } => {
    const p = prepareChecklistUpdates(v.items);
    if (!p.ok) {
      for (const x of p.issues) ctx.addIssue({ code: "custom", message: `items.${x.path.join(".")}: ${x.message}`, path: ["items", ...x.path] });
      return { spreadsheet_id: v.spreadsheet_id, tab: v.tab, items: [], source_ref: v.source_ref };
    }
    return { spreadsheet_id: v.spreadsheet_id, tab: v.tab, items: p.items, source_ref: v.source_ref };
  });

/** a first book gets its own name; the workbook of a person who keeps several books is called "Sổ của tôi" */
const workbookTitleOf = (book: (typeof BOOK_FAMILIES)[number]): string => (book === "cashbook" ? "Sổ thu chi" : "Sổ của tôi");

/** [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — "no book yet": the draft the assistant makes to CREATE one (a new file, or a new TAB of the workbook the person already has) and write the first entries */
const sheetsCreateInput = z
  .object({
    book: z.enum(BOOK_FAMILIES).default("cashbook"),
    title: z.string().trim().min(1).max(100).optional(),
    entries: z.array(z.unknown()).max(20).default([]),
    source_ref: sourceRefField,
    source: z.string().max(20).default("chat"),
    /** filled by the cell, never the model: the workbook the person already has (⇒ the book becomes a tab of it) */
    add_to_spreadsheet_id: sheetId.optional(),
    _by: z.string().regex(/^[0-9a-f]{64}$/, "user_ref"),
  })
  .transform((v, ctx): SheetsCreateParsed => {
    const template = FAMILIES[v.book].newTemplate;
    return { title: v.title ?? workbookTitleOf(v.book), template, tab: TEMPLATES[template].tab, rows: v.entries.length ? prepareFor(template, v.entries, v._by, v.source_ref, v.source, ctx) : [], source_ref: v.source_ref, source: v.source, by: v._by, ...(v.add_to_spreadsheet_id ? { add_to: v.add_to_spreadsheet_id } : {}) };
  });

const tabOfRange = (range: string): string => {
  const i = range.lastIndexOf("!");
  const t = i >= 0 ? range.slice(0, i) : range;
  return t.startsWith("'") && t.endsWith("'") ? t.slice(1, -1).replace(/''/g, "'") : t;
};

export function bizcityWriteKinds(flags: { fbPublish: boolean }): Record<string, WriteKind> {
  return {
    "facebook.reply_comment": {
      toolkit: "facebook",
      slug: "FACEBOOK_CREATE_COMMENT",
      pageOf: (i) => s(i.page_id),
      // replying to a comment = commenting ON the comment id (Composio: no separate reply argument)
      input: z.object({ page_id: pageId, comment_id: fbObjectId, text: z.string().trim().min(1).max(TEXT_MAX.comment) }),
      args: (i) => ({ object_id: s(i.comment_id), message: s(i.text) }),
      textArg: "message",
      targetOf: (i) => `comment:${s(i.comment_id)}`,
      enabled: () => true,
      label: "Trả lời bình luận",
    },
    "facebook.send_message": {
      toolkit: "facebook",
      slug: "FACEBOOK_SEND_MESSAGE",
      pageOf: (i) => s(i.page_id),
      input: z.object({ page_id: pageId, recipient_id: z.string().regex(/^[0-9]{5,30}$/, "recipient_id là PSID số"), text: z.string().trim().min(1).max(TEXT_MAX.message) }),
      // RESPONSE only: inside Meta's 24 h window. Outside it Meta refuses (no tag tricks — spec §4.4)
      args: (i) => ({ page_id: s(i.page_id), recipient_id: s(i.recipient_id), message_text: s(i.text), messaging_type: "RESPONSE" }),
      textArg: "message_text",
      targetOf: (i) => `psid:${s(i.recipient_id)}`,
      enabled: () => true,
      label: "Gửi tin Messenger",
    },
    // [2026-10-15 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B23: product photo / QR of a polled page. Internal to the cell (cards + payment); not offered to the agent as a draft kind.
    "facebook.send_media": {
      toolkit: "facebook",
      slug: "FACEBOOK_SEND_MEDIA_MESSAGE",
      pageOf: (i) => s(i.page_id),
      input: z.object({ page_id: pageId, recipient_id: z.string().regex(/^[0-9]{5,30}$/, "recipient_id là PSID số"), media_url: z.string().regex(/^https:\/\/[^\s]{4,990}$/i, "media_url phải là https"), media_type: z.literal("image").default("image") }),
      args: (i) => ({ page_id: s(i.page_id), recipient_id: s(i.recipient_id), media_url: s(i.media_url), media_type: "image", messaging_type: "RESPONSE" }),
      textArg: "media_url",
      targetOf: (i) => `psid:${s(i.recipient_id)}`,
      enabled: () => true,
      label: "Gửi ảnh Messenger",
    },
    "facebook.create_post": {
      toolkit: "facebook",
      slug: "FACEBOOK_CREATE_POST",
      pageOf: (i) => s(i.page_id),
      input: z.object({ page_id: pageId, text: z.string().trim().min(1).max(TEXT_MAX.post), link: z.string().url().max(500).optional() }),
      args: (i) => ({ page_id: s(i.page_id), message: s(i.text), published: true, ...(i.link ? { link: i.link } : {}) }),
      textArg: "message",
      targetOf: (i) => `page:${s(i.page_id)}`,
      enabled: () => flags.fbPublish,
      label: "Đăng bài lên Fanpage",
    },
    // [2026-10-17 15:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — Fanpage post WITH a picture. The picture is the cell's own link on the tenant's site (…/wp-json/bizcity-twin/v1/outputs/cm_…/go); the service swaps it for the final media URL at approval
    "facebook.create_photo_post": {
      toolkit: "facebook",
      slug: "FACEBOOK_CREATE_PHOTO_POST",
      pageOf: (i) => s(i.page_id),
      input: z.object({ page_id: pageId, text: z.string().trim().min(1).max(TEXT_MAX.post), image_url: z.string().regex(OUTPUT_LINK_RE, "image_url phải là link ảnh do công cụ vẽ ảnh trả về") }),
      args: (i) => ({ page_id: s(i.page_id), message: s(i.text), url: s(i.image_url), published: true }),
      textArg: "message",
      targetOf: (i) => `page:${s(i.page_id)}`,
      enabled: () => flags.fbPublish,
      label: "Đăng bài kèm ảnh lên Fanpage",
    },
    // [2026-10-16 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB4 (Q-TOS-3: có · nháp trước · luôn duyệt · không theo lịch) — gửi thư bằng Gmail CỦA CHÍNH người soạn. Chưa kiểm slug/đối số trên Gmail thật ⇒ executor ở trạng thái `coded`, chưa `verified`
    // [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-X2/S2 (D117-N1/N2) — ghi sổ thu chi: lời nói → dòng CHUẨN (zod ép tiền / ngày / loại), nháp xem trước, duyệt ⇒ chống trùng theo nguồn → ghi → ĐỌC LẠI. Không update / delete.
    "sheets.append": {
      toolkit: "googlesheets",
      slug: "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND",
      pageOf: () => "",
      input: sheetsAppendInput,
      args: (i) => {
        const e = i as unknown as SheetsAppendParsed;
        return { spreadsheet_id: e.spreadsheet_id, range: `${quoteTab(e.tab)}!A1`, values: e.rows, value_input_option: "RAW", insert_data_option: "INSERT_ROWS" };
      },
      textArg: "values",
      editable: false,
      targetOf: (i) => `sheet:${s(i.spreadsheet_id).slice(0, 12)}…!${s(i.tab)}`,
      enabled: () => true,
      label: "Ghi sổ (Google Sheets)",
      personal: true,
      journalFirst: true,
      preflight: async (io, args) => {
        const rows = (args.values as string[][]) ?? [];
        const ids = new Set(rows.map((r) => r[0] ?? ""));
        const tab = tabOfRange(s(args.range));
        const sourceRef = rows[0]?.[9] ?? "";
        if (sourceRef === "") return "";
        for (let from = 2, page = 0; page < 4; page++, from += 5000) {
          const got = await io.read("GOOGLESHEETS_BATCH_GET", { spreadsheet_id: s(args.spreadsheet_id), ranges: [keyColumnRange(tab, from, 5000)] });
          if (got === null) return ""; // cannot read ⇒ let the append decide; the read-back below still proves it
          const col = extractValues(got).map((r) => r[0] ?? "");
          if (col.includes(sourceRef)) return "already_recorded";
          if (col.length < 5000) break;
        }
        void ids;
        return "";
      },
      resultRefOf: (result) => extractUpdatedRange(result), // the range the rows landed in = the Job's evidence ref
      verify: async (io, args, result) => {
        const rows = (args.values as string[][]) ?? [];
        const range = extractUpdatedRange(result);
        if (range === "") return false;
        const got = await io.read("GOOGLESHEETS_BATCH_GET", { spreadsheet_id: s(args.spreadsheet_id), ranges: [range] });
        return got !== null && verifyReadBack(rows, extractValues(got));
      },
    },
    // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — chưa có sổ ⇒ trợ lý TẠO giúp: một bản nháp duyệt MỘT lần gồm tạo bảng tính trong Drive của người dùng + dòng tiêu đề + (tuỳ chọn) khoản đầu tiên. Slug tạo bảng là ỨNG VIÊN, chưa chạy trên tài khoản thật
    "sheets.create_book": {
      toolkit: "googlesheets",
      slug: CREATE_SLUG,
      pageOf: () => "",
      input: sheetsCreateInput,
      args: (i) => {
        const e = i as unknown as SheetsCreateParsed;
        const label = FAMILIES[TEMPLATES[e.template].family].label;
        const head = e.add_to ? `THÊM tab “${e.tab}” (${label}) vào bảng tính bạn đang có, có sẵn dòng tiêu đề` : `TẠO bảng tính “${e.title}” trong Google Drive của bạn (${label}, có sẵn dòng tiêu đề)`;
        return { title: e.title, template: e.template, tab: e.tab, values: e.rows, source_ref: e.source_ref, ...(e.add_to ? { add_to: { spreadsheet_id: e.add_to } } : {}), preview: `${head}${e.rows.length ? `\nvà GHI:\n${TEMPLATES[e.template].preview(e.rows)}` : ""}` };
      },
      textArg: "preview",
      editable: false,
      targetOf: () => "sheet:new",
      enabled: () => true,
      label: "Tạo sổ (Google Sheets)",
      personal: true,
      journalFirst: true,
      custom: (cx) => runBookSetup({ tenantId: cx.tenantId, userRef: cx.userRef, args: cx.args as unknown as SetupArgs, exec: cx.exec }),
      resultRefOf: (result) => { const d = result as { updatedRange?: string; already?: boolean } | null; return d?.already ? "already_recorded" : d?.updatedRange ?? ""; },
    },
    // [2026-10-17 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1 — change a checklist item = APPEND a new version of its row (R-JN-15: the Sheet is only appended to), version-checked, read back. Same append slug as the cash book
    "sheets.update_items": {
      toolkit: "googlesheets",
      slug: APPEND_SLUG,
      pageOf: () => "",
      input: sheetsUpdateInput,
      args: (i) => {
        const e = i as unknown as { spreadsheet_id: string; tab: string; items: ChecklistUpdate[]; source_ref: string };
        return { spreadsheet_id: e.spreadsheet_id, tab: e.tab, items: e.items, source_ref: e.source_ref, preview: previewUpdates(e.items) };
      },
      textArg: "preview",
      editable: false,
      targetOf: (i) => `sheet:${s(i.spreadsheet_id).slice(0, 12)}…!${s(i.tab)}`,
      enabled: () => true,
      label: "Cập nhật việc trong sổ việc (Google Sheets)",
      personal: true,
      journalFirst: true,
      custom: (cx) => runChecklistRevise({ args: cx.args as unknown as UpdateArgs, exec: cx.exec, ...(cx.beforeAppend ? { beforeAppend: cx.beforeAppend } : {}) }),
      resultRefOf: (result) => { const d = result as { updatedRange?: string; already?: boolean } | null; return d?.already ? "already_recorded" : d?.updatedRange ?? ""; },
    },
    "gmail.send": {
      toolkit: "gmail",
      slug: "GMAIL_SEND_EMAIL",
      pageOf: () => "",
      input: z.object({ to: z.string().trim().email().max(200), subject: z.string().trim().min(1).max(300), text: z.string().trim().min(1).max(TEXT_MAX.mail) }),
      args: (i) => ({ recipient_email: s(i.to), subject: s(i.subject), body: s(i.text), is_html: false }),
      textArg: "body",
      targetOf: (i) => `mail:${s(i.to)}`,
      enabled: () => true,
      label: "Gửi thư Gmail",
      personal: true,
      textMax: TEXT_MAX.mail,
    },
    // [2026-10-23 07:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo ② U9 / ⑤ (mockup "Huỷ họp" · "Dời cuộc gọi") — R2 drafts on the owner's OWN Google Calendar: the
    // card shows WHICH event (title + when, in `target`), nothing to retype (editable false); approve = the only call. Slugs / argument names are CANDIDATES (executor `coded`).
    "calendar.delete_event": {
      toolkit: "googlecalendar",
      slug: "GOOGLECALENDAR_DELETE_EVENT",
      pageOf: () => "",
      input: z.object({ event_id: calEventId, title: z.string().trim().min(1).max(200), when: z.string().trim().max(60).default("") }),
      args: (i) => ({ calendar_id: "primary", event_id: s(i.event_id) }),
      textArg: "event_id",
      targetOf: (i) => `event:${s(i.title).slice(0, 80)}${s(i.when) ? ` (${s(i.when).slice(0, 40)})` : ""}`,
      enabled: () => true,
      label: "Huỷ sự kiện Lịch Google",
      personal: true,
      editable: false,
    },
    "calendar.move_event": {
      toolkit: "googlecalendar",
      slug: "GOOGLECALENDAR_PATCH_EVENT",
      pageOf: () => "",
      input: z.object({ event_id: calEventId, title: z.string().trim().min(1).max(200), start: rfc3339, end: rfc3339 }).refine((i) => Date.parse(String(i.end)) > Date.parse(String(i.start)), { message: "giờ kết thúc phải sau giờ bắt đầu", path: ["end"] }),
      args: (i) => ({ calendar_id: "primary", event_id: s(i.event_id), start_time: s(i.start), end_time: s(i.end) }),
      textArg: "start_time",
      targetOf: (i) => `event:${s(i.title).slice(0, 80)} → ${s(i.start).slice(0, 16).replace("T", " ")}`,
      enabled: () => true,
      label: "Dời sự kiện Lịch Google",
      personal: true,
      editable: false,
    },
  };
}

export const WRITE_KIND_NAMES = ["facebook.reply_comment", "facebook.send_message", "facebook.create_post", "facebook.create_photo_post", "gmail.send", "sheets.append", "sheets.create_book", "sheets.update_items", "calendar.delete_event", "calendar.move_event"] as const;

// [2026-10-17 15:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6
/** the ONLY shape of picture link a draft may carry: the tenant site's own cell-output link (the service re-builds the host from the tenant row, so this never makes the cell fetch an arbitrary address) */
export const OUTPUT_LINK_RE = /^https:\/\/[a-z0-9.-]+\/wp-json\/bizcity-twin\/v1\/outputs\/cm_[0-9a-f]{24}\/go$/i;
