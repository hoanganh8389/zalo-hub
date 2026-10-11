import { tool } from "ai";
import { z } from "zod";
import { searchStackExchange } from "../../shared/research-providers/stackexchange-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

export function createSearchStackExchangeTool(ctx: ToolContext) {
  return tool({
    description:
      "Tìm câu hỏi/lời giải trên Stack Overflow / StackExchange (API công khai, không cần key). Phù hợp khi gặp lỗi/bug hoặc thông báo lỗi cụ thể.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Vấn đề gặp phải hoặc từ khóa tìm kiếm"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }, { toolCallId }) => {
      let results;
      try {
        results = await meterTool(
          { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "search_stackexchange", provider: "stackexchange", unit: "query" },
          async () => ({ value: await searchStackExchange(query, { count: count ?? 8 }), units: 1, providerCostUsd: 0 }),
        );
      } catch {
        return ketQuaLoi("StackExchange API đang lỗi hoặc không phản hồi. Thử lại sau.");
      }
      if (results.length === 0) return ketQuaLoi("Không tìm thấy câu hỏi nào khớp trên StackExchange.");
      return wrapUntrustedContent(
        formatResearchResults(`Kết quả StackExchange cho: "${query}"`, results),
        `StackExchange: ${query}`,
      );
    },
  });
}
