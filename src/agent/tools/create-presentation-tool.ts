import { tool } from "ai";
import { z } from "zod";
import {
  presentationSlideSchema,
  type PresentationSlide,
} from "../../documents/document-content-schema.js";
import { checkDocumentRateLimit } from "../../documents/document-rate-limit.js";
import { checkPresentationLimits, safeFileName } from "../../documents/document-limits.js";
import { getTuning } from "../../config/runtime-tuning-settings.js";
import { renderPptx } from "../../documents/render-pptx.js";
import { withDocumentSemaphore } from "../../documents/document-semaphore.js";
import { PDF_THEME_NAMES } from "../../documents/pdf-themes.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { deliverFile, guard, type DeliverCtx } from "./deliver-generated-file.js";
import { slidesMarkdown } from "../../documents/readable-markdown.js"; // [2026-10-25] PHASE-0.134 D134-14

/**
 * Tool tạo file PowerPoint (.pptx) rồi GỬI LUÔN - dựng bằng `pptxgenjs`
 * (thuần JS/TS, không phụ thuộc native hay Python).
 *
 * Quyết định 2026-09-17: người dùng hỏi tích hợp repo Python "PPTMaster" (AI
 * coding-agent tool chạy trong Claude Code/Cursor, không phải library gọi
 * được) - bị đánh giá không ổn định/không an toàn vì đi ngược "100%
 * Node.js/TypeScript" và phải lồng thêm 1 tầng LLM riêng không kiểm soát được.
 * Tool này là hướng thay thế: nhận DỮ LIỆU slide qua schema, không nhận code.
 *
 * Slide chỉ có 4 loại (title/bullets/table/two_content, xem
 * `document-content-schema.ts`) - đủ cho phần lớn slide thuyết trình mà không
 * bắt model học API shape/text-box thủ công của pptxgenjs.
 */

type Ctx = DeliverCtx;

export function createPowerpointFileTool(ctx: Ctx) {
  return tool({
    description:
      "Tạo file PowerPoint (.pptx) từ danh sách slide rồi gửi luôn cho người dùng. " +
      'Slide đầu nên là type "title" (tiêu đề mở đầu, có thể kèm subtitle). "bullets" cho nội dung chính ' +
      "(tối đa 8 dòng/slide - nhiều ý hơn thì tách thêm slide, đừng nhồi chữ nhỏ). " +
      '"table" cho số liệu. "two_content" cho so sánh 2 vế (trước/sau, ưu/nhược, phương án A/B). ' +
      "Bôi **đậm** cụm quan trọng trong dòng bullet để nhấn. " +
      "Nội dung ngắn thì trả lời thẳng trong chat, đừng tạo file. " +
      `Trần một lần gọi: tối đa ${getTuning("DOCUMENT_MAX_SLIDES")} slide, tổng tối đa ${getTuning("DOCUMENT_MAX_CHARS")} ký tự, ` +
      `bảng trong slide tối đa ${getTuning("DOCUMENT_MAX_ROWS")} dòng. Bài lớn hơn trần thì tách nhiều file theo phần.`,
    inputSchema: z.object({
      fileName: z.string().min(1).describe('Tên file, vd "bao-cao-quy-3.pptx"'),
      theme: z
        .enum(PDF_THEME_NAMES)
        .optional()
        .describe(
          "Tông màu hợp nội dung: navy (trang trọng, mặc định) · blue (tài chính, báo giá) · " +
            "green (tăng trưởng, nông nghiệp, môi trường) · burgundy (rủi ro, pháp lý, sự cố) · " +
            "slate (kỹ thuật, vận hành) · teal (y tế, giáo dục, dịch vụ)",
        ),
      slides: z
        .array(presentationSlideSchema)
        .min(1)
        .describe("Danh sách slide theo đúng thứ tự sẽ xuất hiện trong file"),
      caption: z.string().optional().describe("Lời nhắn gửi kèm file"),
    }),
    execute: ({ fileName, theme, slides, caption }) =>
      guard(async () => {
        const limit = checkPresentationLimits(slides as PresentationSlide[]);
        if (!limit.ok) return ketQuaLoi(limit.reason);

        const rate = checkDocumentRateLimit(`${ctx.account.id}:${ctx.message.threadId}`);
        if (!rate.ok) return ketQuaLoi(rate.reason);

        const data = await withDocumentSemaphore(() => renderPptx(slides as PresentationSlide[], { theme }));
        return deliverFile(ctx, safeFileName(fileName, "pptx"), data, caption, slidesMarkdown(slides as PresentationSlide[]));
      }),
  });
}
