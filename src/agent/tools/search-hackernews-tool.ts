import { tool } from "ai";
import { z } from "zod";
import { searchHackerNews } from "../../shared/research-providers/hackernews-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

export function createSearchHackerNewsTool(ctx: ToolContext) {
  return tool({
    description: "Tìm thảo luận/công nghệ trên Hacker News (API Algolia công khai, không cần key).",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Từ khóa tìm kiếm"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 10"),
    }),
    execute: async ({ query, count }, { toolCallId }) => {
      let results;
      try {
        results = await meterTool(
          { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "search_hackernews", provider: "hackernews", unit: "query" },
          async () => ({ value: await searchHackerNews(query, { count: count ?? 10 }), units: 1, providerCostUsd: 0 }),
        );
      } catch {
        return ketQuaLoi("Hacker News API đang lỗi hoặc không phản hồi. Thử lại sau.");
      }
      if (results.length === 0) return ketQuaLoi("Không tìm thấy thảo luận nào khớp trên Hacker News.");
      return wrapUntrustedContent(
        formatResearchResults(`Kết quả Hacker News cho: "${query}"`, results),
        `Hacker News: ${query}`,
      );
    },
  });
}
