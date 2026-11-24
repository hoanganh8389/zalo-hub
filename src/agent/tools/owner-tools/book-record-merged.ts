// [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 — CORE_TOOLSET=on: `book_record(action record | void | export)` thay book_void + book_export.
// Giữ TÊN book_record (thẻ hỏi ghi sổ từ tài liệu, lưới "nói đã ghi mà không ghi", cổng kiểm đều đọc tên này); `action` bỏ trống = record như cũ.
// Ba tool cũ cùng cổng (mode notebook, nhóm journal, R1) ⇒ gộp không đổi quyền; nhánh bị tắt riêng (số / agent / Guru / người) vẫn tắt.
// Hủy trả "Đã hủy…", xuất trả "Đã xuất…" ⇒ lưới unbacked-ledger-claim (chỉ nhận "Đã ghi / Đã gửi / Đã TẠO") không coi đó là đã ghi sổ.
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { mergedToolOff } from "../core-toolset.js";
import { BOOK_RECORD_FAMILIES } from "../../../jobs/book-record-job.js";
import { createBookRecordTool, createBookVoidTool } from "./book-record-tool.js";
import { createBookExportTool, SHEET_KEY } from "./book-export-tool.js";

type ExecOpts = { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal };
type Chay = { execute: (i: unknown, o: ExecOpts) => Promise<unknown> };
const NGAY = /^\d{4}-\d{2}-\d{2}$/;

export function createBookRecordMergedTool(ctx: ToolContext) {
  const ghi = createBookRecordTool(ctx) as unknown as Chay & { description?: string };
  return tool({
    description:
      "Sổ của chính người hỏi (thu / chi, công nợ, tiến độ, việc cần làm, kế hoạch). action record (mặc định) = GHI ngay: " +
      (ghi.description ?? "") +
      ' · action void = HỦY một dòng theo mã người hỏi tự gõ (vd "hủy TC-123"): code (+ reason); dòng vẫn giữ, không tính nữa. ' +
      '· action export = XUẤT sổ ra bảng tính, CHỈ khi người hỏi nhờ rõ: format google_sheet | excel, và đúng MỘT trong book hoặc sheet (mã sổ từ twinsheet_list, vd data.s123 - chỉ excel); from / to YYYY-MM-DD.',
    inputSchema: z.object({
      action: z.enum(["record", "void", "export"]).optional().describe("Bỏ trống = record"),
      book: z.enum(BOOK_RECORD_FAMILIES).optional().describe("record: bắt buộc · export: sổ có sẵn"),
      entries: z.array(z.record(z.string(), z.unknown())).max(20).optional().describe("Chỉ record: 1–20 dòng"),
      code: z.string().trim().max(24).optional().describe("Chỉ void: mã dòng người hỏi tự gõ"),
      reason: z.string().max(200).optional().describe("Chỉ void"),
      sheet: z.string().max(48).optional().describe("Chỉ export: mã sổ tự tạo (vd data.s123)"),
      format: z.enum(["google_sheet", "excel"]).optional().describe("Chỉ export (bắt buộc)"),
      from: z.string().max(10).optional().describe("Chỉ export: YYYY-MM-DD"),
      to: z.string().max(10).optional().describe("Chỉ export: YYYY-MM-DD"),
    }),
    execute: async (input, opts: ExecOpts) => {
      const action = input.action ?? "record";
      if (action === "void") {
        if (mergedToolOff(ctx, "book_void")) return ketQuaLoi("Hủy dòng sổ đang tắt ở trợ lý này.");
        if (!input.code || input.code.length < 3) return ketQuaLoi("action void cần code = mã dòng người hỏi tự gõ (vd TC-123).");
        return (createBookVoidTool(ctx) as unknown as Chay).execute({ code: input.code, reason: input.reason }, opts);
      }
      if (action === "export") {
        if (mergedToolOff(ctx, "book_export")) return ketQuaLoi("Xuất sổ ra bảng tính đang tắt ở trợ lý này.");
        if (!input.format) return ketQuaLoi("action export cần format = google_sheet hoặc excel.");
        if (input.sheet && !SHEET_KEY.test(input.sheet)) return ketQuaLoi("sheet phải là mã sổ lấy từ twinsheet_list (vd data.s123).");
        if ((input.from && !NGAY.test(input.from)) || (input.to && !NGAY.test(input.to))) return ketQuaLoi("from / to theo dạng YYYY-MM-DD.");
        return (createBookExportTool(ctx) as unknown as Chay).execute({ book: input.book, sheet: input.sheet, format: input.format, from: input.from, to: input.to }, opts);
      }
      if (!input.book) return ketQuaLoi("action record cần book: cashbook · debts · progress · checklist · plan.");
      if (!input.entries?.length) return ketQuaLoi("action record cần entries (1–20 dòng).");
      return ghi.execute({ book: input.book, entries: input.entries }, opts);
    },
  });
}
