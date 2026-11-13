/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B10 — tool chủ/nhân sự `document_ocr`: chép nguyên văn chữ trong MỘT ảnh của lượt
import { tool } from "ai";
import { z } from "zod";
import { loadStoredImage } from "../../../conversation/media-store.js";
import { downloadImageAsBase64 } from "../../../shared/download-image.js";
import { askAboutImage } from "../../vision-sidecar.js";
import { isAgentRole } from "../../turn-role.js";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";

/**
 * PHASE-0.100 S100-B10 (R-JN-3 doc 92 §2) — OCR một ảnh của lượt qua "mắt thuê" sẵn có (vision-sidecar.ts, cùng đường
 * read_image/mô tả ảnh dùng), KHÔNG thêm abstraction provider mới. Model gọi tool này MỘT lần/ảnh khi cần chữ chính xác
 * (không phải mô tả chung) - vd đọc hoá đơn, chứng từ, bài tập chụp ảnh. Đây là một trong số ÍT chỗ gọi model THỨ HAI
 * trong một lượt - được phép vì tool do MODEL TỰ CHỌN gọi (R-BCB-1 "one thinking loop" chỉ cấm cell tự mở thêm vòng
 * nghĩ, không cấm tool riêng lẻ gọi một model phụ việc). Chỉ ảnh (PDF trang/tài liệu khác chưa hỗ trợ ở bản này - trả
 * lỗi trung thực, không bịa). Chỉ chủ/nhân sự.
 */
// [2026-10-16 06:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B8 (doc 30 §3.4): chỉ đọc chữ trong ảnh, không tác dụng phụ ⇒ R0 / group "read" (trước đây "action", dùng chung cổng với tool ghi)
export const DOCUMENT_OCR_GATE = { mode: "notebook", group: "read" } as const;

const DESC =
  "Chép NGUYÊN VĂN chữ và số trong MỘT ảnh chủ/nhân sự vừa gửi (hoá đơn, chứng từ, bài tập, văn bản chụp ảnh) - dùng khi cần đọc đúng chữ/số, không phải mô tả chung. Chỉ gọi khi lượt này có ảnh.";

const OCR_PROMPT =
  "Đây là ảnh TÀI LIỆU/CHỨNG TỪ. Chép lại NGUYÊN VĂN, ĐẦY ĐỦ mọi chữ và con số nhìn thấy, giữ đúng thứ tự dòng/cột, " +
  "không tóm tắt, không bỏ sót, không diễn giải thêm. Nếu có bảng thì giữ cấu trúc hàng/cột bằng dấu | hoặc xuống dòng rõ ràng.";

export function createDocumentOcrTool(ctx: Pick<ToolContext, "axis" | "batch" | "turnId">) {
  return tool({
    description: DESC,
    inputSchema: z.object({
      msg_id: z.string().max(200).optional().describe("ID tin nhắn mang ảnh cần đọc (bỏ trống = tin mới nhất có ảnh)"),
      image_index: z.number().int().min(0).max(19).optional().describe("Thứ tự ảnh trong tin đó nếu tin có nhiều ảnh (bỏ trống = ảnh đầu)"),
    }),
    execute: async ({ msg_id, image_index }) => {
      const axis = ctx.axis;
      if (!axis || !isAgentRole(axis.role)) return ketQuaLoi("Chỉ chủ tài khoản hoặc nhân sự mới đọc chữ trong ảnh bằng công cụ này được.");
      const batch = ctx.batch ?? [];
      const msgs = msg_id ? batch.filter((m) => m.msgId === msg_id) : batch;
      const msg = msgs.find((m) => m.images.length > 0);
      const image = msg?.images[image_index ?? 0];
      if (!msg || !image) return ketQuaLoi("Không tìm thấy ảnh phù hợp trong lượt này (msg_id/image_index sai, hoặc tin đó không có ảnh - tool này chưa đọc được file PDF/tài liệu khác).");
      try {
        const downloaded = image.localPath ? loadStoredImage(image.localPath) : null;
        const data = downloaded ?? (await downloadImageAsBase64(image.url));
        if (!data) return ketQuaLoi("Không tải được ảnh để đọc chữ (ảnh có thể đã hết hạn trên Zalo) - báo thật với người dùng, đừng bịa nội dung.");
        const text = await askAboutImage({ ...data, cacheKey: image.localPath }, OCR_PROMPT, undefined, { tenantId: axis.tenantId, accountId: axis.accountId, turnId: ctx.turnId });
        if (!text.trim()) return ketQuaLoi("Không đọc được chữ nào trong ảnh này (có thể ảnh mờ/không có chữ).");
        return { text: text.trim(), pages: [{ page: 1, text: text.trim() }] };
      } catch (err) {
        return ketQuaLoi(`Đọc chữ trong ảnh lỗi: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
