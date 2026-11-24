// [2026-11-13 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 4 — CORE_TOOLSET=on: send_document nhận MỘT mã (doc_code) hoặc NHIỀU mã (doc_codes + thẻ hỏi);
// send_documents rời schema. Tệp riêng để không tạo vòng import send-document ↔ send-documents (send-documents đọc SEND_DOCUMENT_GATE lúc nạp).
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../tool-catalog-types.js";
import { ketQuaLoi } from "../tool-failure-result.js";
import { mergedToolOff } from "../core-toolset.js";
import { createSendDocumentTool } from "./send-document-tool.js";
import { createSendDocumentsTool, SEND_DOCUMENTS_MAX } from "./send-documents-tool.js";

type ExecOpts = { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal };
type Chay = { execute: (i: unknown, o: ExecOpts) => Promise<unknown> };
type Input = { doc_code?: string; doc_codes?: string[]; confirm_token?: string; to?: string };

export function createSendDocumentMergedTool(ctx: ToolContext) {
  const mot = createSendDocumentTool(ctx) as unknown as Chay;
  const nhieu = createSendDocumentsTool(ctx) as unknown as Chay;
  return tool({
    description:
      "Gửi lại FILE GỐC tài liệu đã lưu vào chính cuộc trò chuyện này, theo mã TL-…. Chưa biết mã thì tìm bằng journal_find (mã ở đầu mỗi dòng). " +
      `MỘT tệp: doc_code (gửi ngay). NHIỀU tệp (2–${SEND_DOCUMENTS_MAX}): doc_codes — lần gọi đầu chỉ trả thẻ hỏi, CHƯA gửi; người dùng trả "ok" / "1" ở tin sau thì gọi lại kèm confirm_token của thẻ. ` +
      "Chỉ gửi cho người đang hỏi; gửi cho người khác thì dùng send_to_contact. Không bao giờ dán link.",
    inputSchema: z.object({
      doc_code: z.string().trim().max(24).optional().describe("MỘT mã tài liệu dạng TL-123"),
      doc_codes: z.array(z.string().trim().min(1).max(24)).max(50).optional().describe(`NHIỀU mã (tối đa ${SEND_DOCUMENTS_MAX} một đợt)`),
      confirm_token: z.string().trim().max(64).optional().describe("Chỉ với doc_codes: mã trên thẻ hỏi (hoặc \"ok\"), khi người dùng đã đồng ý ở tin sau"),
      to: z.string().trim().max(40).optional().describe("Bỏ trống = chính cuộc trò chuyện này"),
    }),
    execute: async (input: Input, opts: ExecOpts) => {
      const codes = (input.doc_codes ?? []).filter((c) => c.trim());
      if (codes.length >= 2 || (codes.length === 1 && input.confirm_token)) {
        if (mergedToolOff(ctx, "send_documents")) return ketQuaLoi("Gửi nhiều tài liệu một lượt đang tắt ở trợ lý này. Gửi từng tệp bằng doc_code.");
        return nhieu.execute({ doc_codes: codes, confirm_token: input.confirm_token, to: input.to }, opts);
      }
      const code = input.doc_code?.trim() || codes[0];
      if (!code) return ketQuaLoi("Thiếu mã tài liệu: doc_code (một tệp) hoặc doc_codes (nhiều tệp). Tìm mã bằng journal_find.");
      return mot.execute({ doc_code: code }, opts);
    },
  });
}
