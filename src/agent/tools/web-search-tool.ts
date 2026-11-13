import { tool } from "ai";
import { z } from "zod";
import { getSearchSettings } from "../../config/runtime-tool-settings.js";
import { searchWebResolved } from "../../shared/web-search-providers.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { wrapUntrustedContent } from "./wrap-untrusted-content.js";
import { getTuning } from "../../config/runtime-tuning-settings.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import type { ToolContext } from "./index.js";
import { coreToolsetOn, mergedToolOff, WEB_SEARCH_SOURCES, type WebSearchSource } from "./core-toolset.js"; // [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (D001-3)
import { createSearchArxivTool } from "./search-arxiv-tool.js";
import { createSearchScholarTool } from "./search-scholar-tool.js";
import { createSearchGithubTool } from "./search-github-tool.js";
import { createSearchStackExchangeTool } from "./search-stackexchange-tool.js";
import { createSearchHackerNewsTool } from "./search-hackernews-tool.js";
import { createSearchWikipediaTool } from "./search-wikipedia-tool.js";
import { guardQuotaAtCall } from "./quota-call-guard.js";
import { toolDecisionForTenant } from "./tenant-tool-policy.js";
import { isOwnerSender } from "../owner-sender.js";
import type { Tool } from "ai";
import { skillTimeRange } from "../../skills/skill-plan.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4/B5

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
// [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (D001-3) — CORE_TOOLSET=on: một tool tìm kiếm, nguồn chuyên biệt chọn bằng `source` (thay 6 tool search_*)
const SOURCE_TOOL: Record<WebSearchSource, (ctx: ToolContext) => unknown> = {
  arxiv: createSearchArxivTool,
  scholar: createSearchScholarTool,
  github: createSearchGithubTool,
  stackexchange: createSearchStackExchangeTool,
  hackernews: createSearchHackerNewsTool,
  wikipedia: createSearchWikipediaTool,
};
const SOURCE_KEYS = Object.keys(WEB_SEARCH_SOURCES) as [WebSearchSource, ...WebSearchSource[]];
const SOURCE_HINT =
  " Nguồn chuyên biệt qua source: arxiv (preprint khoa học), scholar (bài báo có peer-review), github (mã nguồn / repo), stackexchange (lỗi lập trình cụ thể), hackernews (thảo luận công nghệ), wikipedia (bách khoa). Không chắc thì bỏ trống source (tìm web chung).";

type ExecOpts = { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal };

export function createWebSearchTool(ctx: ToolContext) {
  const gop = coreToolsetOn();
  const base = createWebSearchToolBase(ctx, gop);
  if (!gop) return base;
  const chay = base.execute as (input: { query: string; sau?: boolean; source?: WebSearchSource }, opts: ExecOpts) => Promise<unknown>;
  return {
    ...base,
    execute: async (input: { query: string; sau?: boolean; source?: WebSearchSource }, opts: ExecOpts) => {
      if (!input.source) return chay(input, opts);
      // nguồn chuyên biệt giữ ĐÚNG quyền + hạn mức gói của tool cũ (search_scholar…), không mượn quyền của web_search
      const key = WEB_SEARCH_SOURCES[input.source];
      // [2026-11-13 06:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — nguồn bị tắt (số / agent / Guru / người) ⇒ vẫn tắt
      if (mergedToolOff(ctx, key)) return ketQuaLoi(`Nguồn "${input.source}" đang tắt ở trợ lý này. Gọi lại web_search KHÔNG kèm source để tìm web chung.`);
      const tid = ctx.account.tenantId ?? 0;
      const d = tid > 0 ? toolDecisionForTenant(key, tid, ctx.agent) : null;
      if (d && !d.ok && d.reason !== "quota_reached") return ketQuaLoi(`Nguồn "${input.source}" chưa mở cho gói này. Gọi lại web_search KHÔNG kèm source để tìm web chung.`);
      const who = ctx.message?.threadId ? { accountId: ctx.account.id, threadId: ctx.message.threadId, customer: !isOwnerSender(ctx.account.ownerUserId, ctx.message.senderId) && (ctx.axis?.role ? ctx.axis.role === "customer" : true) } : undefined;
      const t = guardQuotaAtCall(key, `Tìm ${input.source}`, SOURCE_TOOL[input.source](ctx) as Tool, tid, ctx.agent, who) as unknown as { execute: (i: { query: string }, o: ExecOpts) => Promise<unknown> };
      return t.execute({ query: input.query.slice(0, 300) }, opts);
    },
  } as typeof base;
}

function createWebSearchToolBase(ctx: ToolContext, gop: boolean) {
  return tool({
    description:
      "Tìm kiếm trên web (tin tức, giá cả, sự kiện, thông tin mới sau thời điểm huấn luyện). Trả về danh sách tiêu đề + URL + mô tả ngắn. Muốn đọc chi tiết 1 trang thì gọi tiếp tool web_fetch với URL." + (gop ? SOURCE_HINT : ""),
    inputSchema: z.object({
      ...(gop ? { source: z.enum(SOURCE_KEYS).optional().describe("Nguồn chuyên biệt; bỏ trống = tìm web chung") } : {}),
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
      // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4/B5 — K3: skill ghim có nguồn ⇒ ĐÈ allowlist của vertical (cell đặt, không phải model); prefer ⇒ thử nguồn trước, trống mới tìm rộng
      const pin = ctx.axis?.skillPinned && ctx.axis.skillPinned.sources.length > 0 ? ctx.axis.skillPinned : null;
      const domains = pin ? pin.sources : ctx.axis?.vertical?.search?.domains;
      const timeRange = (pin ? skillTimeRange(pin.window) : undefined) ?? ctx.axis?.vertical?.search?.time;
      let widened = false;
      const { results } = await meterTool(
        { tenantId: ctx.account.tenantId, accountId: ctx.account.id, threadId: ctx.message.threadId, turnId: ctx.turnId, callId: toolCallId, tool: "web_search", provider: "web_search_chain", unit: "query" },
        async () => {
          const base = {
            maxResults: getTuning("WEB_SEARCH_MAX_RESULTS"),
            braveApiKey: settings.provider === "brave" ? settings.braveApiKey : undefined,
            tavilyApiKey: settings.tavilyApiKey || undefined,
            exaApiKey: settings.exaApiKey || undefined,
            linkupApiKey: settings.linkupApiKey || undefined,
            // PHASE-0.89 S89-B3: a vertical's domains / freshness / depth come from its recipe, never from the model
            sau: sau || ctx.axis?.vertical?.search?.deep === true,
            ...(timeRange ? { timeRange } : {}),
          };
          let resolved = await searchWebResolved(query, { ...base, ...(domains?.length ? { includeDomains: domains } : {}) });
          if (pin?.mode === "prefer" && resolved.results.length === 0) {
            resolved = await searchWebResolved(query, base);
            widened = resolved.results.length > 0;
          }
          return { value: resolved, units: resolved.results.length > 0 ? 1 : 0, providerCostUsd: null, provider: resolved.provider || undefined };
        },
      );

      if (results.length === 0) {
        return ketQuaLoi(
          pin
            ? `Không tìm thấy kết quả nào trong các nguồn của skill (${pin.sources.join(", ")}). Thử từ khóa khác; vẫn không có thì nói thẳng là không tìm thấy.`
            : "Không tìm thấy kết quả nào (hoặc dịch vụ tìm kiếm đang lỗi). Thử từ khóa khác.",
        );
      }

      const lines = results.map(
        (r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ""}`,
      );
      // Tiêu đề và mô tả trong kết quả tìm kiếm cũng do bên ngoài viết ra - một
      // trang đặt tiêu đề thành chỉ thị là đủ để thử điều khiển model
      const head = widened ? "(Không có trong nguồn của skill — kết quả dưới đây từ NGUỒN NGOÀI DANH SÁCH, ghi rõ khi dùng.)\n" : "";
      return wrapUntrustedContent(head + lines.join("\n"), `kết quả tìm kiếm: ${query}`);
    },
  });
}
