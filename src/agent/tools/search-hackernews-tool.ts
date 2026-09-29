import { tool } from "ai";
import { z } from "zod";
import { searchHackerNews } from "../../shared/research-providers/hackernews-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

export function createSearchHackerNewsTool() {
  return tool({
    description: "Tìm thảo luận/công nghệ trên Hacker News (API Algolia công khai, không cần key).",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Từ khóa tìm kiếm"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 10"),
    }),
    execute: async ({ query, count }) => {
      let results;
      try {
        results = await searchHackerNews(query, { count: count ?? 10 });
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
