import { tool } from "ai";
import { z } from "zod";
import { searchArxiv } from "../../shared/research-providers/arxiv-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

export function createSearchArxivTool(ctx: ToolContext) {
  return tool({
    description:
      "Tìm bài báo preprint/khoa học trên arXiv (vật lý, machine learning, toán, khoa học máy tính...). Hỗ trợ truyền thẳng ID dạng 2401.12345 để tra đúng bài.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Chủ đề nghiên cứu, hoặc ID arXiv"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }, { toolCallId }) => {
      let results;
      try {
        // PHASE-0.85 §Z4.6 (S85-A6): search_free (API công khai, miễn phí) - units:1 mỗi LẦN TÌM
        // (kể cả rỗng, khác web_search chỉ đếm lần THÀNH CÔNG), chỉ để chặn lạm dụng theo quota.
        results = await meterTool(
          { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "search_arxiv", provider: "arxiv", unit: "query" },
          async () => ({ value: await searchArxiv(query, { count: count ?? 8 }), units: 1, providerCostUsd: 0 }),
        );
      } catch {
        return ketQuaLoi("arXiv đang lỗi hoặc không phản hồi. Thử lại sau hoặc đổi từ khóa.");
      }
      if (results.length === 0) return ketQuaLoi("Không tìm thấy bài báo nào khớp trên arXiv.");
      return wrapUntrustedContent(
        formatResearchResults(`Kết quả arXiv cho: "${query}"`, results),
        `arXiv: ${query}`,
      );
    },
  });
}
