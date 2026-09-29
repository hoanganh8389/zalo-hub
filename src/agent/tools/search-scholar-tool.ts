import { tool } from "ai";
import { z } from "zod";
import { searchScholar } from "../../shared/research-providers/scholar-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

/**
 * `searchScholar` đã tự failover 3 nguồn nội bộ và không ném - trả mảng rỗng
 * là "cả 3 nguồn đều không có" (đủ để coi là hỏng theo luật của `ketQuaLoi`),
 * nên tool này không cần try/catch riêng.
 */
export function createSearchScholarTool() {
  return tool({
    description:
      "Tìm bài báo học thuật có peer-review (Semantic Scholar, Crossref, PubMed - tự chuyển nguồn). Phù hợp nghiên cứu chính thức, có tác giả/năm/tạp chí.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Chủ đề nghiên cứu"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }) => {
      const results = await searchScholar(query, { count: count ?? 8 });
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
