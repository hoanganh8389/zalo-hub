// [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9/10 (D001-3) — bộ tool lõi: tool đã gộp vào một tool có tham số rời khỏi schema lượt chat khi CORE_TOOLSET=on
import { contextOfTurn, ctxEntry } from "./tool-context.js"; // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B2
import { flowOfTurn } from "./tool-scope.js";
/**
 * `CORE_TOOLSET` (env): `off` (mặc định) = schema như cũ · `on` = tool trong `CORE_MERGED` vắng khỏi schema
 * VÀ persona (cổng `core` trong `listAvailableTools`), việc của chúng đi qua tool gộp. Danh sách đầy đủ:
 * `docs/phases/PHASE-001-CELL-DIEU-PHOI-GON/20-KIEN-TRUC.md` §3b. Mỗi đợt gộp thêm dòng vào đây.
 */
export function coreToolsetOn(): boolean {
  return (process.env.CORE_TOOLSET ?? "off").trim().toLowerCase() === "on";
}

/** nguồn chuyên biệt của `web_search(source)` ⇒ tool cũ thực thi */
export const WEB_SEARCH_SOURCES = {
  arxiv: "search_arxiv",
  scholar: "search_scholar",
  github: "search_github",
  stackexchange: "search_stackexchange",
  hackernews: "search_hackernews",
  wikipedia: "search_wikipedia",
} as const;
export type WebSearchSource = keyof typeof WEB_SEARCH_SOURCES;

// [2026-11-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 2 — `create_text_file(format)` thay .md / .html / .csv
/** định dạng của `create_text_file(format)` ⇒ tool cũ thực thi (`txt` là chính nó) */
export const TEXT_FILE_FORMATS = {
  md: "create_markdown_file",
  html: "create_html_file",
  csv: "create_csv_file",
} as const;
export type TextFileFormat = "txt" | keyof typeof TEXT_FILE_FORMATS;

// [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — `biz_query(kind)`: mỗi tool cũ một mode riêng (sales · orders · customers · stock)
/** kind của `biz_query` ⇒ tool cũ thực thi */
export const BIZ_QUERY_KINDS = {
  sales: "biz_sales",
  orders: "biz_orders",
  customers: "biz_customer_find",
  stock: "biz_stock",
} as const;
export type BizQueryKind = keyof typeof BIZ_QUERY_KINDS;

/**
 * Tool gộp mang TÊN MỚI: chỉ có khi CORE_TOOLSET=on, và chỉ khi người của lượt còn ≥ 1 tool cũ qua đủ mọi cổng
 * (`listAvailableTools` tính `coreMergedOk`). Tool gộp giữ tên cũ (web_search…) không nằm ở đây.
 */
export const CORE_NEW_HOSTS: ReadonlySet<string> = new Set(["biz_query"]);

/** tool cũ ⇒ tool gộp thay nó */
export const CORE_MERGED: ReadonlyMap<string, string> = new Map([
  ...Object.values(BIZ_QUERY_KINDS).map((k) => [k, "biz_query"] as const),
  ...Object.values(WEB_SEARCH_SOURCES).map((k) => [k, "web_search"] as const),
  ...Object.values(TEXT_FILE_FORMATS).map((k) => [k, "create_text_file"] as const),
  ["lock_poll", "create_poll"],
  ["book_void", "book_record"], // [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 — book_record(action record|void|export), giữ tên
  ["book_export", "book_record"],
  ["send_documents", "send_document"],
  ["group_compile", "group_save"], // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 5 (chủ duyệt 2026-11-13) — group_save(action)
  ["group_track", "group_save"],
  ["document_ocr", "read_document"], // [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 — read_document(source); read_file giữ riêng (mở cho cả khách)
  ["notebook_digest", "read_document"], // [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — send_document(doc_code | doc_codes) // [2026-11-13 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 3 — create_poll(action)
]);

/** Tool cũ coi như "có" trong lượt khi chính nó có, hoặc (CORE_TOOLSET=on) tool gộp thay nó có — cho persona / gợi ý skill gate theo tên cũ */
export function hasOrMerged(available: ReadonlySet<string>, key: string): boolean {
  if (available.has(key)) return true;
  const thay = coreToolsetOn() ? CORE_MERGED.get(key) : undefined;
  return !!thay && available.has(thay);
}

type TatCtx = {
  agent?: { disabledTools?: readonly string[] };
  account?: { disabledTools?: readonly string[] };
  axis?: { policy?: { guruToolsOff?: readonly string[] }; personToolsOff?: readonly string[]; toolsOff?: readonly string[]; surface?: string; role?: string; jobDue?: unknown; quest?: unknown };
  message?: { isGroup?: boolean };
};

// [2026-11-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — tool cũ bị TẮT (số / agent / Guru / người) thì nhánh gộp của nó cũng tắt: gộp không được mở lại thứ người dùng đã tắt
export function mergedToolOff(ctx: TatCtx, key: string): boolean {
  const lists = [ctx.agent?.disabledTools, ctx.account?.disabledTools, ctx.axis?.policy?.guruToolsOff, ctx.axis?.personToolsOff, ctx.axis?.toolsOff];
  if (lists.some((l) => l?.includes(key) === true)) return true;
  // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B2 — mục tắt có tiền tố ngữ cảnh (vd zalo.customer:search_github) cũng tắt nhánh gộp ở đúng ngữ cảnh đó
  const ax = ctx.axis;
  if (!ax) return false;
  const turnCtx = contextOfTurn({ surface: ax.surface, flow: flowOfTurn({ role: ax.role, surface: ax.surface, isGroup: ctx.message?.isGroup === true, jobDue: !!ax.jobDue, quest: !!ax.quest }) });
  return turnCtx !== null && [ctx.agent?.disabledTools, ctx.account?.disabledTools].some((l) => l?.includes(ctxEntry(turnCtx, key)) === true);
}

// [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — tên tool gửi NHIỀU tài liệu đang có thật trong schema: câu dặn model (thẻ hỏi, luật persona) phải nêu đúng tên này
export function sendManyDocsTool(): "send_document" | "send_documents" {
  return coreToolsetOn() ? "send_document" : "send_documents";
}

// [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 — câu dặn model nêu đúng cách gọi đang có thật trong schema
export function ocrToolHint(): string {
  return coreToolsetOn() ? 'read_document (source "image")' : "document_ocr";
}
// [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 — hủy / xuất sổ: tên đang có thật trong schema
export function bookToolHint(action: "void" | "export"): string {
  return coreToolsetOn() ? `book_record (action "${action}")` : action === "void" ? "book_void" : "book_export";
}
export function digestToolHint(): string {
  return coreToolsetOn() ? 'read_document (source "notebooks")' : "notebook_digest";
}
