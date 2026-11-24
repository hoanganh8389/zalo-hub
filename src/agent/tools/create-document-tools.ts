import { tool } from "ai";
import { z } from "zod";
import {
  documentBlockSchema,
  sheetSchema,
  type DocumentBlock,
  type Sheet,
} from "../../documents/document-content-schema.js";
import { checkDocumentRateLimit } from "../../documents/document-rate-limit.js";
import {
  checkDocumentLimits,
  checkSpreadsheetLimits,
  fitSpreadsheet,
  safeFileName,
} from "../../documents/document-limits.js";
import { getTuning } from "../../config/runtime-tuning-settings.js";
import { renderDocx } from "../../documents/render-docx.js";
import { renderXlsx } from "../../documents/render-xlsx.js";
import { withDocumentSemaphore } from "../../documents/document-semaphore.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { deliverFile, guard, type DeliverCtx } from "./deliver-generated-file.js";
import { blocksMarkdown, sheetsMarkdown } from "../../documents/readable-markdown.js"; // [2026-10-25] PHASE-0.134 D134-14
import { filterRowsBySources } from "../../skills/skill-plan.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B5
import type { ToolContext } from "./tool-catalog-types.js";

/**
 * Tool tạo file .docx/.xlsx rồi GỬI LUÔN cho cuộc trò chuyện.
 *
 * Tự gửi thay vì để model gọi tiếp send_file, vì 2 lý do: file nằm ở thư mục tạm
 * (send_file chỉ nhận shared-files hoặc URL), và tách 2 bước tốn thêm một lượt
 * gửi lại toàn bộ hội thoại. Học pattern `deliver` của GoClaw - kể cả câu trả về
 * cũng phải dặn model đừng gửi lại, nếu không nó rất dễ gọi send_file lần nữa và
 * người dùng nhận file 2 lần.
 *
 * An toàn: tool chỉ nhận DỮ LIỆU (tiêu đề, đoạn văn, bảng), không nhận code và
 * không đọc file nào từ đĩa theo yêu cầu của model.
 */

/** Đường gửi + lưới bắt lỗi nằm ở `deliver-generated-file.ts`, dùng chung với
 * nhóm tool file văn bản thuần (.md/.html/.csv/.txt). */
type Ctx = DeliverCtx;

export function createWordDocumentTool(ctx: Ctx) {
  return tool({
    description:
      "Tạo file Word (.docx) chuẩn văn bản Việt Nam (Times New Roman 13pt) rồi gửi luôn cho người dùng. " +
      "Dùng khi người dùng yêu cầu file, hoặc khi nội dung dài/có bảng mà đọc trong chat sẽ rối. " +
      "Văn bản hành chính: mở đầu bằng two_columns (cơ quan bên trái, quốc hiệu **CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM** bên phải), " +
      "dòng địa danh - ngày tháng dùng paragraph align right, kết bằng two_columns (nơi nhận | chức vụ + tên người ký). " +
      "Nội dung ngắn thì trả lời thẳng, đừng tạo file. " +
      `Trần một lần gọi: tối đa ${getTuning("DOCUMENT_MAX_BLOCKS")} phần (mỗi heading/paragraph/bullets/table/two_columns tính 1 phần), ` +
      `tối đa ${getTuning("DOCUMENT_MAX_CHARS")} ký tự cả file, bảng tối đa ${getTuning("DOCUMENT_MAX_ROWS")} dòng. ` +
      "Yêu cầu dễ vượt trần (tài liệu nhiều phần lớn, kịch bản chi tiết theo từng phút...): ước lượng TRƯỚC khi gọi tool, " +
      "nếu có nguy cơ vượt thì tách thành nhiều file theo phần, đừng gọi 1 lần rồi để bị từ chối mất lượt.",
    inputSchema: z.object({
      fileName: z.string().min(1).describe('Tên file, vd "bao-gia-thang-7.docx"'),
      title: z.string().optional().describe("Tiêu đề canh giữa, đậm, ở đầu trang"),
      blocks: z
        .array(documentBlockSchema)
        .min(1)
        .describe("Nội dung theo thứ tự: heading, paragraph, bullets, table, two_columns"),
      caption: z.string().optional().describe("Lời nhắn gửi kèm file"),
    }),
    execute: ({ fileName, title, blocks, caption }) =>
      guard(async () => {
        const limit = checkDocumentLimits(blocks as DocumentBlock[]);
        if (!limit.ok) return ketQuaLoi(limit.reason);

        const rate = checkDocumentRateLimit(`${ctx.account.id}:${ctx.message.threadId}`);
        if (!rate.ok) return ketQuaLoi(rate.reason);

        const data = await withDocumentSemaphore(() => renderDocx(blocks as DocumentBlock[], { title }));
        return deliverFile(ctx, safeFileName(fileName, "docx"), data, caption, blocksMarkdown(title, blocks as DocumentBlock[]));
      }),
  });
}

export function createExcelFileTool(ctx: Ctx & Partial<Pick<ToolContext, "axis">>) {
  return tool({
    description:
      "Tạo file Excel (.xlsx) trình bày sẵn đẹp (banner, header nổi, sọc xen kẽ, số liệu tô màu) rồi gửi luôn cho người dùng. " +
      "Hợp với báo giá, danh sách, bảng số liệu, báo cáo tổng hợp.\n" +
      'Ô trong rows: chuỗi, số, hoặc công thức dạng chuỗi "=B2*C2" (nhân 2 ô cùng dòng) / "=SUM(D2:D9)" (cộng 1 cột, đánh số coi header là dòng 1). ' +
      "Dùng công thức cho ô tính toán để người nhận sửa số là tự tính lại.\n" +
      "VIẾT ĐẦY ĐỦ như một báo cáo thật, đừng tóm tắt cụt lủn: báo cáo tổng hợp nên tách nhiều sheet " +
      "(tổng quan, chi tiết từng mục, số liệu, rủi ro/kết luận, nguồn tham khảo), mỗi sheet có title + subtitle + note, " +
      "mỗi ô mô tả trọn ý chứ không phải vài chữ. Đã bỏ công tạo file thì nội dung phải đáng để mở ra đọc.\n" +
      'MỌI chữ (tên sheet, tên file, header, nội dung) GIỮ NGUYÊN dấu tiếng Việt - viết "Tổng quan" chứ không "Tong quan".\n' +
      `Trần một lần gọi: tối đa ${getTuning("DOCUMENT_MAX_SHEETS")} sheet, mỗi sheet tối đa ${getTuning("DOCUMENT_MAX_ROWS")} dòng, ` +
      `tổng tối đa ${getTuning("DOCUMENT_MAX_CHARS")} ký tự. Dữ liệu lớn hơn trần thì tách nhiều file.`,
    inputSchema: z.object({
      fileName: z.string().min(1).describe('Tên file, vd "bao-gia.xlsx"'),
      sheets: z.array(sheetSchema).min(1).describe("Danh sách sheet, mỗi sheet có tên + cột + dòng"),
      caption: z.string().optional().describe("Lời nhắn gửi kèm file"),
    }),
    execute: ({ fileName, sheets: input, caption }) =>
      guard(async () => {
        // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B5 — K4 kiểm link: lượt có skill ghim (chặn cứng) ⇒ bỏ dòng có link ngoài nguồn của skill (chống link bịa, Q102-5 C)
        let sheets = input as Sheet[];
        let dropped = 0;
        const pin = ctx.axis?.skillPinned;
        if (pin && pin.mode === "strict" && pin.sources.length > 0) {
          const f = filterRowsBySources(sheets, pin);
          sheets = f.sheets.filter((sh) => sh.rows.length > 0);
          dropped = f.dropped;
          pin.droppedRows += dropped;
          if (sheets.length === 0) {
            return ketQuaLoi(`Mọi dòng đều có link ngoài nguồn của skill "${pin.name}" (${pin.sources.join(", ")}) nên đã bị bỏ. Chỉ đưa dòng lấy từ các trang trên; không có thì tạo file một dòng "Không tìm thấy kết quả phù hợp".`);
          }
        }
        // [2026-10-24 12:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-19 — fit to the limits instead of refusing (owner case 12:3x: no file at all)
        const fit = fitSpreadsheet(sheets);
        sheets = fit.sheets;
        const limit = checkSpreadsheetLimits(sheets);
        if (!limit.ok) return ketQuaLoi(limit.reason);

        const rate = checkDocumentRateLimit(`${ctx.account.id}:${ctx.message.threadId}`);
        if (!rate.ok) return ketQuaLoi(rate.reason);

        const data = await withDocumentSemaphore(() => renderXlsx(sheets));
        const sent0 = await deliverFile(ctx, safeFileName(fileName, "xlsx"), data, caption, sheetsMarkdown(sheets));
        const sent = fit.cut
          ? `${sent0}\n(Bảng dài hơn trần nên em đã rút gọn: ${[fit.cut.sheets ? `bỏ ${fit.cut.sheets} sheet cuối` : "", fit.cut.rows ? `bỏ ${fit.cut.rows} dòng cuối` : "", fit.cut.cells ? `rút gọn ${fit.cut.cells} ô chữ dài` : ""].filter(Boolean).join(", ")}. Nói ngắn với người dùng: file là bản gọn, nội dung đầy đủ nằm trong câu trả lời ở chat.)`
          : sent0;
        return dropped > 0 ? `${sent}
(Đã bỏ ${dropped} dòng có link ngoài nguồn của skill — nói ngắn với người dùng là đã lọc.)` : sent;
      }),
  });
}
