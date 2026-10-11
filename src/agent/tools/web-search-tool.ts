import { tool } from "ai";
import { z } from "zod";
import { getSearchSettings } from "../../config/runtime-tool-settings.js";
import { searchWebResolved } from "../../shared/web-search-providers.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { getTuning } from "../../config/runtime-tuning-settings.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";

/**
 * Tìm kiếm web cho agent. Không cần cấu hình gì: DuckDuckGo chạy không key;
 * có key Tavily/Exa/Linkup/Brave thì tự ưu tiên dùng trước theo đúng thứ tự
 * đó (xem `searchWeb()`) - Tavily/Exa/Linkup dùng ngay khi có key (không cần
 * chọn provider như Brave).
 *
 * **`sau` - chế độ nghiên cứu sâu (2026-09-17)**: phản hồi thật từ nhóm người
 * dùng thật ("câu hỏi chuyên sâu nên chậm lại mới ra kết quả đúng nhất") lộ ra
 * KHÔNG có cách nào yêu cầu tìm sâu hơn - Tavily/Linkup luôn chạy chế độ
 * nhanh/nông mặc định. Để MODEL TỰ QUYẾT ĐỊNH bật hay không (đúng tinh thần
 * đã dùng cho việc đoán giới tính giọng đọc/hỏi lại 12-Factor #7 trong repo
 * này) thay vì code tự dò từ khóa "nghiên cứu"/"research" trong câu hỏi -
 * cách dò chữ cứng dễ trật khi người dùng diễn đạt khác đi mà ý vẫn là muốn
 * sâu. Chỉ có tác dụng thật với Tavily (`search_depth`) và Linkup (`depth`) -
 * xem `web-search-providers.ts`.
 *
 * Kết quả web là DỮ LIỆU không tin cậy - persona đã có quy tắc chung, nhưng
 * vẫn nhắc lại trong khung kết quả vì nội dung trang lạ hoàn toàn có thể chứa
 * chỉ thị prompt injection.
 */
export function createWebSearchTool(ctx: ToolContext) {
  return tool({
    description:
      "Tìm kiếm trên web (tin tức, giá cả, sự kiện, thông tin mới sau thời điểm huấn luyện). Trả về danh sách tiêu đề + URL + mô tả ngắn. Muốn đọc chi tiết 1 trang thì gọi tiếp tool web_fetch với URL.",
    inputSchema: z.object({
      query: z.string().min(1).max(400).describe("Từ khóa tìm kiếm, giữ ngắn gọn"),
      sau: z
        .boolean()
        .optional()
        .describe(
          "true nếu người dùng yêu cầu nghiên cứu sâu/kỹ/toàn diện (research, phân tích chuyên sâu, đào sâu...) và CHẤP NHẬN đợi lâu hơn để đổi lấy kết quả đầy đủ/đáng tin hơn. false hoặc bỏ trống cho câu hỏi tra cứu nhanh thông thường.",
        ),
    }),
    execute: async ({ query, sau }, { toolCallId }) => {
      // Cấu hình đọc lại mỗi lượt - đổi provider trên dashboard có hiệu lực ngay.
      // Provider duckduckgo thì không truyền key Brave để chain bỏ qua nó luôn.
      const settings = getSearchSettings();
      // PHASE-0.85 §Z4.6 (S85-A6): units:1 mỗi lần THÀNH CÔNG (có kết quả); `provider` = nguồn THẬT
      // đã trả kết quả trong chuỗi fallback, không phải provider cấu hình (khớp bảng giá C85-3).
      const { results } = await meterTool(
        { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "web_search", provider: "web_search_chain", unit: "query" },
        async () => {
          const resolved = await searchWebResolved(query, {
            maxResults: getTuning("WEB_SEARCH_MAX_RESULTS"),
            braveApiKey: settings.provider === "brave" ? settings.braveApiKey : undefined,
            tavilyApiKey: settings.tavilyApiKey || undefined,
            exaApiKey: settings.exaApiKey || undefined,
            linkupApiKey: settings.linkupApiKey || undefined,
            sau,
          });
          return { value: resolved, units: resolved.results.length > 0 ? 1 : 0, providerCostUsd: null, provider: resolved.provider || undefined };
        },
      );

      if (results.length === 0) {
        return ketQuaLoi(
          "Không tìm thấy kết quả nào (hoặc dịch vụ tìm kiếm đang lỗi). Thử từ khóa khác.",
        );
      }

      const lines = results.map(
        (r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ""}`,
      );
      // Tiêu đề và mô tả trong kết quả tìm kiếm cũng do bên ngoài viết ra - một
      // trang đặt tiêu đề thành chỉ thị là đủ để thử điều khiển model
      return wrapUntrustedContent(lines.join("\n"), `kết quả tìm kiếm: ${query}`);
    },
  });
}
