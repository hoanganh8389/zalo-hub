import { tool } from "ai";
import { z } from "zod";
import { searchWikipedia } from "../../shared/research-providers/wikipedia-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

export function createSearchWikipediaTool(ctx: ToolContext) {
  return tool({
    description:
      "Tra cứu Wikipedia (API công khai, không cần key). lang=auto ưu tiên tiếng Việt, ghé thêm tiếng Anh nếu ít kết quả.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Từ khóa tra cứu"),
      lang: z.enum(["auto", "vi", "en"]).optional().describe("Mặc định auto"),
      count: z.number().int().min(1).max(12).optional().describe("Số kết quả, mặc định 6"),
    }),
    execute: async ({ query, lang, count }, { toolCallId }) => {
      let results;
      try {
        results = await meterTool(
          { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "search_wikipedia", provider: "wikipedia", unit: "query" },
          async () => ({ value: await searchWikipedia(query, { count: count ?? 6, lang: lang ?? "auto" }), units: 1, providerCostUsd: 0 }),
        );
      } catch {
        return ketQuaLoi("Wikipedia đang lỗi hoặc không phản hồi. Thử lại sau.");
      }
      if (results.length === 0) return ketQuaLoi("Không tìm thấy bài viết nào khớp trên Wikipedia.");
      return wrapUntrustedContent(
        formatResearchResults(`Kết quả Wikipedia cho: "${query}"`, results),
        `Wikipedia: ${query}`,
      );
    },
  });
}
