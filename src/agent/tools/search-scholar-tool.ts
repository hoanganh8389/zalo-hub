import { tool } from "ai";
import { z } from "zod";
import { searchScholar } from "../../shared/research-providers/scholar-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

/**
 * `searchScholar` đã tự failover 3 nguồn nội bộ và không ném - trả mảng rỗng
 * là "cả 3 nguồn đều không có" (đủ để coi là hỏng theo luật của `ketQuaLoi`),
 * nên tool này không cần try/catch riêng.
 */
export function createSearchScholarTool(ctx: ToolContext) {
  return tool({
    description:
      "Tìm bài báo học thuật có peer-review (Semantic Scholar, Crossref, PubMed - tự chuyển nguồn). Phù hợp nghiên cứu chính thức, có tác giả/năm/tạp chí.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Chủ đề nghiên cứu"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }, { toolCallId }) => {
      // PHASE-0.85 §Z4.6 (S85-A6): search_free - units:1 mỗi lần tìm, provider_cost_usd:0 (API công khai)
      const results = await meterTool(
        { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "search_scholar", provider: "scholar_chain", unit: "query" },
        async () => ({ value: await searchScholar(query, { count: count ?? 8 }), units: 1, providerCostUsd: 0 }),
      );
      if (results.length === 0) {
        return ketQuaLoi("Không tìm thấy bài báo học thuật nào (đã thử cả 3 nguồn: Semantic Scholar, Crossref, PubMed).");
      }
      return wrapUntrustedContent(
        formatResearchResults(`Kết quả nghiên cứu học thuật cho: "${query}"`, results),
        `Nghiên cứu học thuật: ${query}`,
      );
    },
  });
}
