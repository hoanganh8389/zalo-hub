/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-18 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2c (R-JOURNAL v1.4 R-JN-23, doc 67) — `book_export`: "gửi google sheet / excel cho anh" ⇒ bảng tính DỰNG TỪ journal
import { tool } from "ai";
import { z } from "zod";
import { callSiteTool, turnSiteScopeOf } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";
import { brainApi, doorOf, JOURNAL_TOOL, type BrainCall } from "../../../brain-api/index.js"; // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2
import { bizcitySheetsExport } from "../../../composio/composio-service.js";
import { renderXlsx } from "../../../documents/render-xlsx.js";
import { sheetSchema } from "../../../documents/document-content-schema.js";
import { withDocumentSemaphore } from "../../../documents/document-semaphore.js";
import { BOOK_RECORD_FAMILIES } from "../../../jobs/book-record-job.js";
import { FAMILIES, TEMPLATES } from "../../../sheets/book-templates.js";
import { CASH_KIND, DEBT_KIND, PLAN_KIND, PROGRESS_KIND, TODO_KIND, journalItemsToTemplateRows } from "../../../sheets/journal-map.js";
import { vnDay } from "../../../sheets/sheet-ledger.js";
import { isAgentRole } from "../../turn-role.js";
import { deliverFile, type DeliverCtx } from "../deliver-generated-file.js";
import { interpretMcpResult } from "../mcp-result.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";

/**
 * Xuất CHỈ khi người hỏi nhờ (R-JN-23): đọc sổ journal của chính họ (`journal.find`, ≤ 600 dòng) → dựng bảng theo mẫu cột của sổ →
 *   google_sheet  bảng tính trong Drive của CHÍNH họ (tạo "Sổ của tôi" / thêm tab nếu chưa có — Q117-K2-4), nối dòng còn thiếu (chống trùng theo mã dòng), đọc lại, gửi LINK
 *   excel         file .xlsx gửi vào chính cuộc trò chuyện
 * Không duyệt: chính người hỏi ra lệnh, đích là Drive / chat của chính họ. Sổ chưa có dòng nào ⇒ nói thật, không tạo bảng rỗng.
 */
// [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B8 (D131-5) — book_export lives in the "journal" group of /tools
export const BOOK_EXPORT_GATE = { mode: "notebook", group: "journal" } as const;
const KIND_OF: Record<(typeof BOOK_RECORD_FAMILIES)[number], string> = { cashbook: CASH_KIND, debts: DEBT_KIND, progress: PROGRESS_KIND, checklist: TODO_KIND, plan: PLAN_KIND };
const PAGE = 20;
const MAX_PAGES = 30;
// [2026-10-21 02:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.123 W4 (B15, doc 36) — ANY Twin Sheet (incl. the person's own, free columns) exports to Excel from the site's twinsheet.* tools; columns come from twinsheet.describe, not from a hand-written template.
export const SHEET_KEY = /^[a-z][a-z0-9_]{0,23}\.[a-z0-9_]{1,23}$/; // [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 — book_record(action export) kiểm cùng mẫu
const SHEET_PAGE = 100;
const SHEET_MAX_PAGES = 30;

type SheetField = { key: string; label: string; type: string; hidden?: boolean; options?: { v: string; label: string }[] };
type SheetRow = { ref_code?: string; values?: Record<string, unknown> };

/** One cell of a Twin Sheet row for a spreadsheet: numbers stay numbers, a choice shows its label, yes/no in words. Pure. */
export function sheetCell(f: SheetField, v: unknown): string | number {
  if (v === null || v === undefined || v === "") return "";
  if (f.type === "boolean") return Number(v) === 1 || v === true || v === "1" ? "Có" : "Không";
  if (f.type === "select") return f.options?.find((o) => o.v === String(v))?.label ?? String(v);
  if (["money", "integer", "percent"].includes(f.type)) {
    const n = Number(v);
    return Number.isFinite(n) ? n : String(v);
  }
  return String(v);
}

/** Columns a person sees (visible, no system code in the middle) + the code last. Pure. */
export function sheetColumns(fields: SheetField[]): SheetField[] {
  const shown = fields.filter((f) => !f.hidden && f.type !== "ref_code");
  const code = fields.find((f) => f.type === "ref_code");
  return code ? [...shown, { ...code, label: code.label || "Mã" }] : shown;
}

const fileSafe = (t: string): string => t.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "so";

const HEADER_VI: Record<string, string> = {
  record_id: "Mã dòng", occurred_at: "Ngày", type: "Loại", amount: "Số tiền", currency: "Tiền tệ", category: "Nhóm", description: "Mô tả", counterparty: "Người nộp / nhận",
  direction: "Chiều", party: "Người", due_date: "Hạn", note: "Ghi chú", percent: "%", status: "Trạng thái", subject: "Việc / dự án", assignee: "Người làm", done: "Xong",
  title: "Việc", priority: "Ưu tiên", version: "Phiên bản", target: "Mục tiêu", metric: "Chỉ tiêu", name: "Tên kế hoạch", period_start: "Từ ngày", period_end: "Đến ngày",
  source: "Nguồn", source_ref: "Mã nguồn", job_id: "Mã việc", created_by: "Người ghi", created_at: "Lúc ghi", updated_at: "Cập nhật", reverses: "Đảo dòng", settles: "Trừ vào",
};

const DESC =
  "XUẤT sổ ra bảng tính — CHỈ khi người hỏi nhờ rõ (\"gửi google sheet cho anh\", \"gửi file excel sổ thu chi\"). book: cashbook · debts · progress · checklist · plan — HOẶC sheet = mã một sổ bất kỳ (lấy từ twinsheet_list, vd data.s123 là sổ người ấy tự tạo; chỉ format = excel, google_sheet chưa có cho sổ tự tạo); đúng MỘT trong book / sheet; format: google_sheet (trả link bảng tính trong Google Drive của chính họ) hoặc excel (gửi file .xlsx vào chat); from / to (YYYY-MM-DD) tuỳ chọn. Bảng dựng từ sổ journal (số liệu thật), không phải nơi ghi. Việc GHI một khoản đi book_record.";

export type BookExportDeps = {
  scopeOf?: typeof turnSiteScopeOf;
  callSite?: (scope: NonNullable<ReturnType<typeof turnSiteScopeOf>>, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  sheetsExport?: typeof bizcitySheetsExport;
  deliver?: (ctx: DeliverCtx, fileName: string, data: Buffer, caption: string | undefined) => Promise<string>;
};
type Ctx = Pick<ToolContext, "axis" | "isolated" | "port" | "account" | "message" | "ghiNhanDaGui">;

async function exportSheet(ctx: Ctx, deps: BookExportDeps, sheet: string, format: "google_sheet" | "excel", from: string | undefined, to: string | undefined): Promise<string | ReturnType<typeof ketQuaLoi>> {
  const axis = ctx.axis!;
  if (format === "google_sheet") return ketQuaLoi("Gương Google Sheet cho sổ này chưa có — nói thật với người hỏi và đề nghị gửi file Excel (format = excel).");
  const names = new Set((axis.siteTools ?? []).map((d) => d.name));
  if (!names.has("twinsheet.describe") || !names.has("twinsheet.rows")) return ketQuaLoi("Website chưa mở công cụ đọc sổ (twinsheet) cho trợ lý — chưa xuất được.");
  const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, "twinsheet.rows");
  if (!scope) return ketQuaLoi("Website chưa mở sổ cho trợ lý — chưa xuất được.");
  const call = deps.callSite ?? ((sc, n, a) => callSiteTool(sc, n, a, { readOnly: true }));
  const d = interpretMcpResult(await call(scope, "twinsheet.describe", { sheet }));
  if (d.kind !== "ok") return ketQuaLoi("Không đọc được cấu trúc của sổ này (mã sổ sai hoặc không phải sổ của người hỏi) — gọi twinsheet_list để lấy đúng mã.");
  const fields = (Array.isArray(d.data.fields) ? d.data.fields : []) as SheetField[];
  const name = typeof d.data.display_name === "string" && d.data.display_name ? d.data.display_name : sheet;
  const cols = sheetColumns(fields);
  if (cols.length === 0) return ketQuaLoi("Sổ này chưa có cột nào để xuất.");
  const rows: (string | number)[][] = [];
  for (let page = 0; page < SHEET_MAX_PAGES; page++) {
    const o = interpretMcpResult(await call(scope, "twinsheet.rows", { sheet, ...(from ? { from } : {}), ...(to ? { to } : {}), limit: SHEET_PAGE, offset: page * SHEET_PAGE }));
    if (o.kind !== "ok") return ketQuaLoi("Chưa đọc được các dòng của sổ — chưa xuất được. Nói thật với người hỏi.");
    const got = (Array.isArray(o.data.rows) ? o.data.rows : []) as SheetRow[];
    for (const r of got) rows.push(cols.map((c) => (c.type === "ref_code" ? (r.ref_code ?? "") : sheetCell(c, r.values?.[c.key]))));
    const total = typeof o.data.total === "number" ? o.data.total : rows.length;
    if (got.length < SHEET_PAGE || rows.length >= total) break;
    if (page === SHEET_MAX_PAGES - 1) return ketQuaLoi(`Sổ có hơn ${SHEET_PAGE * SHEET_MAX_PAGES} dòng trong khoảng này — nhờ người hỏi chọn khoảng ngày ngắn hơn (from / to).`);
  }
  if (rows.length === 0) return `${name} chưa có dòng nào${from || to ? " trong khoảng này" : ""} — không tạo bảng rỗng. Nói thật với người hỏi.`;
  const data = await withDocumentSemaphore(() => renderXlsx([sheetSchema.parse({ name: name.slice(0, 31), title: name.toUpperCase(), subtitle: `${from ?? "đầu sổ"} → ${to ?? vnDay(new Date())} · ${rows.length} dòng (dựng từ sổ ghi chép)`, headers: cols.map((c) => c.label), rows })]));
  const file = `${fileSafe(name)} ${vnDay(new Date())}.xlsx`;
  const sent = await (deps.deliver ?? deliverFile)(ctx, file, data, `📊 ${name} — ${rows.length} dòng`);
  return `${sent} Đây là bản xuất ${name} dựng từ sổ ghi chép (${rows.length} dòng) — không phải nơi ghi; muốn sửa thì nhắn trợ lý ghi / hủy theo mã.`;
}

export function createBookExportTool(ctx: Ctx, deps: BookExportDeps = {}) {
  return tool({
    description: DESC,
    inputSchema: z.object({
      book: z.enum(BOOK_RECORD_FAMILIES).optional(),
      sheet: z.string().regex(SHEET_KEY).optional(),
      format: z.enum(["google_sheet", "excel"]),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    execute: async ({ book, sheet, format, from, to }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role) || !/^[0-9a-f]{64}$/.test(axis.userHash ?? "")) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới xuất sổ được.");
      if (!book === !sheet) return ketQuaLoi("Chọn đúng MỘT trong hai: book (sổ có sẵn của trợ lý) hoặc sheet (mã sổ lấy từ twinsheet_list, vd data.s123).");
      if (sheet) return exportSheet(ctx, deps, sheet, format, from, to);
      if (!book) return ketQuaLoi("Thiếu book.");
      const scope = (deps.scopeOf ?? turnSiteScopeOf)(axis, ctx.isolated === true, JOURNAL_TOOL.find);
      if (!scope || doorOf(axis.siteTools, null, JOURNAL_TOOL.find).state !== "ready") return ketQuaLoi("Website chưa mở sổ ghi chép cho trợ lý — chưa xuất được.");
      // [2026-10-24 12:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 — journal.find through brain-api (site only: an export must not be built from a stale pack)
      const call: BrainCall | undefined = deps.callSite ? (s, n, a) => deps.callSite!(s, n, a) : undefined;
      const items: unknown[] = [];
      for (let page = 0; page < MAX_PAGES; page++) {
        const o = await brainApi.find(scope, { kind: KIND_OF[book], ...(from ? { from } : {}), ...(to ? { to } : {}), limit: PAGE, offset: page * PAGE }, { call, axis, seq: page + 1 });
        if (!o.ok || o.source !== "site") return ketQuaLoi("Chưa đọc được sổ của website — chưa xuất được. Nói thật với người hỏi.");
        const got = o.items as unknown[];
        items.push(...got);
        const total = o.total;
        if (got.length < PAGE || items.length >= total) break;
        if (page === MAX_PAGES - 1) return ketQuaLoi(`Sổ có hơn ${PAGE * MAX_PAGES} dòng trong khoảng này — nhờ người hỏi chọn khoảng ngày ngắn hơn (from / to).`);
      }
      const label = FAMILIES[book].label;
      if (items.length === 0) return `${label[0]!.toUpperCase()}${label.slice(1)} chưa có dòng nào${from || to ? " trong khoảng này" : ""} — không tạo bảng rỗng. Nói thật với người hỏi; muốn ghi thì dùng book_record.`;

      if (format === "excel") {
        const template = FAMILIES[book].newTemplate;
        const cols = TEMPLATES[template].columns.filter((c) => !["source", "created_by", "job_id"].includes(c));
        const rows = journalItemsToTemplateRows(items, cols, template).map((r) => r.map((v, i) => (["amount", "target", "percent"].includes(cols[i]!) && /^\d+$/.test(v) ? Number(v) : v)));
        const data = await withDocumentSemaphore(() => renderXlsx([sheetSchema.parse({ name: label.replace(/^sổ /, "Sổ "), title: label.toUpperCase(), subtitle: `${from ?? "đầu sổ"} → ${to ?? vnDay(new Date())} · ${rows.length} dòng (dựng từ sổ ghi chép)`, headers: cols.map((c) => HEADER_VI[c] ?? c), rows })]));
        const file = `${book}-${vnDay(new Date())}.xlsx`;
        const sent = await (deps.deliver ?? deliverFile)(ctx, file, data, `📊 ${label} — ${rows.length} dòng`);
        return `${sent} Đây là bản xuất ${label} dựng từ sổ ghi chép (${rows.length} dòng) — không phải nơi ghi; muốn sửa thì nhắn trợ lý ghi / hủy theo mã.`;
      }

      const who = { tenantId: axis.tenantId, userRef: axis.userHash as string, admin: false, interactive: true };
      const r = await (deps.sheetsExport ?? bizcitySheetsExport)(axis.tenantId, who, book, (columns, template) => journalItemsToTemplateRows(items, columns, template));
      if (!r.ok) return ketQuaLoi(`Chưa xuất được lên Google Sheet: ${r.message}${r.hint ? ` (${r.hint})` : ""}. Nói đúng lý do; KHÔNG tạo file khác thay thế trừ khi người hỏi nhờ.`);
      const d = r.data;
      return `Đã xuất ${label} lên Google Sheet${d.created ? " (vừa tạo bảng tính trong Drive của người hỏi)" : ""}: ${d.appended} dòng mới${d.already ? `, ${d.already} dòng đã có sẵn` : ""}, tab "${d.tab}". Link: ${d.link} — GỬI NGUYÊN link này cho người hỏi. Bảng tính là bản xuất từ sổ; sửa trên đó không đổi sổ.`;
    },
  });
}
