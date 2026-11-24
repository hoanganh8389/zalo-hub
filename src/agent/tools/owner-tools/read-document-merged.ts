// [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 6 (chủ duyệt 2026-11-13) — CORE_TOOLSET=on: read_document đọc MỌI thứ trong sổ của người hỏi:
// source document (mặc định, mã TL- / JE-) · image (chép chữ trong ảnh vừa gửi, thay document_ocr) · notebooks (tóm lược các sổ, thay notebook_digest).
// read_file (tệp đã gửi trong chat) GIỮ RIÊNG: nó mở cho mọi người kể cả khách (channel-audience ALL), ba tool này chỉ phía chủ / nhân sự (BACK, mode notebook) —
// gộp khác đối tượng vào một tên làm mọi sổ đăng ký theo tên tool sai một bên. Tệp riêng để không tạo vòng import giữa ba tệp tool.
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { mergedToolOff } from "../core-toolset.js";
import { notebookDigestOn } from "../../notebook-freshness.js";
import { createReadDocumentTool } from "./read-document-tool.js";
import { createDocumentOcrTool } from "./document-ocr-tool.js";
import { createNotebookDigestTool } from "./notebook-digest-tool.js";

type ExecOpts = { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal };
type Chay = { execute: (i: unknown, o: ExecOpts) => Promise<unknown> };
type Input = { source?: "document" | "image" | "notebooks"; doc_code?: string; offset?: number; msg_id?: string; image_index?: number; period?: "notebooks" | "week" };

export function createReadDocumentMergedTool(ctx: ToolContext) {
  return tool({
    description:
      "ĐỌC trong sổ của người hỏi (chủ / nhân sự). source document (mặc định): NGUYÊN VĂN một tài liệu theo mã TL-123 / JE-45, từng trang ≤ 6000 ký tự, tài liệu dài gọi lại với offset=next_offset; không đoán mã, chưa có mã thì tìm bằng notebook_search / journal_find trước. " +
      "source image: CHÉP NGUYÊN VĂN chữ và số trong MỘT ảnh vừa gửi ở lượt này (hoá đơn, chứng từ, văn bản chụp) — chỉ khi lượt có ảnh. " +
      "source notebooks: TÓM LƯỢC các sổ ghi chú gần đây (\"sổ ghi chú của anh có gì\"); period week = tổng quan 7 ngày của sổ tài liệu. Hỏi nội dung chi tiết thì dùng notebook_search.",
    inputSchema: z.object({
      source: z.enum(["document", "image", "notebooks"]).optional().describe("document (mặc định) · image · notebooks"),
      doc_code: z.string().trim().max(24).optional().describe("document: mã tài liệu dạng TL-123 hoặc JE-45"),
      offset: z.number().int().min(0).max(5_000_000).optional().describe("document: vị trí ký tự bắt đầu (next_offset của lần trước)"),
      msg_id: z.string().max(200).optional().describe("image: ID tin mang ảnh (bỏ trống = tin mới nhất có ảnh)"),
      image_index: z.number().int().min(0).max(19).optional().describe("image: thứ tự ảnh trong tin (bỏ trống = ảnh đầu)"),
      period: z.enum(["notebooks", "week"]).optional().describe("notebooks: week = tổng quan 7 ngày của sổ tài liệu; bỏ trống = liệt kê các sổ ghi chú"),
    }),
    execute: async (input: Input, opts: ExecOpts) => {
      const source = input.source ?? "document";
      if (source === "image") {
        if (mergedToolOff(ctx, "document_ocr")) return ketQuaLoi("Đọc chữ trong ảnh đang tắt ở trợ lý này.");
        return (createDocumentOcrTool(ctx) as unknown as Chay).execute({ msg_id: input.msg_id, image_index: input.image_index }, opts);
      }
      if (source === "notebooks") {
        if (mergedToolOff(ctx, "notebook_digest") || !notebookDigestOn()) return ketQuaLoi("Tổng hợp sổ ghi chú đang tắt ở trợ lý này. Dùng notebook_search để tra nội dung.");
        return (createNotebookDigestTool(ctx) as unknown as Chay).execute({ period: input.period }, opts);
      }
      if ((input.doc_code ?? "").length < 2) return ketQuaLoi("Thiếu doc_code (mã TL-… / JE-…). Không đoán mã: tìm bằng notebook_search / journal_find trước.");
      return (createReadDocumentTool(ctx) as unknown as Chay).execute({ doc_code: input.doc_code, offset: input.offset }, opts);
    },
  });
}
