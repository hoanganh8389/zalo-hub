import { tool } from "ai";
import { z } from "zod";
import { searchGithub } from "../../shared/research-providers/github-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

export function createSearchGithubTool(ctx: ToolContext) {
  return tool({
    description:
      "Tìm repository/issue trên GitHub (API công khai, không cần key). Phù hợp khi cần mã nguồn, thư viện, dự án tham khảo.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Từ khóa tìm kiếm"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }, { toolCallId }) => {
      let results;
      try {
        results = await meterTool(
          { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "search_github", provider: "github", unit: "query" },
          async () => ({ value: await searchGithub(query, { count: count ?? 8 }), units: 1, providerCostUsd: 0 }),
        );
      } catch {
        return ketQuaLoi("GitHub API đang lỗi hoặc quá trần lượt gọi (10 lượt/phút không key). Thử lại sau.");
      }
      if (results.length === 0) return ketQuaLoi("Không tìm thấy repository/issue nào khớp trên GitHub.");
      return wrapUntrustedContent(
        formatResearchResults(`Kết quả GitHub cho: "${query}"`, results),
        `GitHub: ${query}`,
      );
    },
  });
}
