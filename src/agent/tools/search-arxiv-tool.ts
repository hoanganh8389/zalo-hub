import { tool } from "ai";
import { z } from "zod";
import { searchArxiv } from "../../shared/research-providers/arxiv-search.js";
import { formatResearchResults } from "../../shared/research-providers/research-result.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";

export function createSearchArxivTool() {
  return tool({
    description:
      "Tìm bài báo preprint/khoa học trên arXiv (vật lý, machine learning, toán, khoa học máy tính...). Hỗ trợ truyền thẳng ID dạng 2401.12345 để tra đúng bài.",
    inputSchema: z.object({
      query: z.string().min(1).max(300).describe("Chủ đề nghiên cứu, hoặc ID arXiv"),
      count: z.number().int().min(1).max(15).optional().describe("Số kết quả, mặc định 8"),
    }),
    execute: async ({ query, count }) => {
      let results;
      try {
        results = await searchArxiv(query, { count: count ?? 8 });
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
