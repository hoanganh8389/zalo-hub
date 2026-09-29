import { tool } from "ai";
import { z } from "zod";
import { searchGithub } from "../../shared/research-providers/github-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

export function createSearchGithubTool() {
  return tool({
    description:
      "Tìm repository/issue trên GitHub (API công khai, không cần key). Phù hợp khi cần mã nguồn, thư viện, dự án tham khảo.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Từ khóa tìm kiếm"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }) => {
      let results;
      try {
        results = await searchGithub(query, { count: count ?? 8 });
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
