import { isSidecarConfigured } from "../../config/runtime-vision-settings.js";
import { createGetDatetimeTool } from "./get-datetime-tool.js";
import { createGetGroupInfoTool } from "./get-group-info-tool.js";
import { createListThreadsTool } from "./list-threads-tool.js";
import { createProductLookupTool } from "./product-lookup-tool.js";
import { createReadImageTool } from "./read-image-tool.js";
import { createReadThreadTool } from "./read-thread-tool.js";
import { createSearchArxivTool } from "./search-arxiv-tool.js";
import { createSearchGithubTool } from "./search-github-tool.js";
import { createSearchHackerNewsTool } from "./search-hackernews-tool.js";
import { createSearchScholarTool } from "./search-scholar-tool.js";
import { createSearchStackExchangeTool } from "./search-stackexchange-tool.js";
import { createSearchWikipediaTool } from "./search-wikipedia-tool.js";
import { agentCoApify, createScrapeSocialTool } from "./scrape-social-tool.js";
import type { ToolDefinition } from "./tool-catalog-types.js";
import { bizcitySiteSearchOffered } from "./site-search-gate.js"; // [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix
import { createWebFetchTool } from "./web-fetch-tool.js";
import { createWebSearchTool } from "./web-search-tool.js";

/**
 * Nhóm "read" của catalog tool - tra cứu, không tác động ra ngoài. Tách khỏi
 * `tool-catalog.ts` (đúng nếp tách theo NHÓM đã bàn ở phase 04) để không file
 * catalog nào vượt ngưỡng 200 dòng khi thêm tool mới.
 */
export const READ_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    key: "get_datetime",
    label: "Ngày giờ hiện tại",
    description: "Cho bot biết chính xác ngày, giờ, thứ trong tuần theo múi giờ Việt Nam",
    group: "read",
    // Không khoe: người dùng tự xem giờ được, đưa vào danh sách năng lực chỉ
    // làm cả danh sách trông nghiệp dư. Model vẫn gọi tool này bình thường.
    keTrongKhaNang: false,
    build: () => createGetDatetimeTool(),
  },
  {
    key: "web_search",
    label: "Tìm kiếm web",
    description: "Tìm thông tin mới trên web theo chuỗi nguồn, DuckDuckGo luôn đứng cuối",
    group: "read",
    hasSettings: true,
    build: (ctx) => createWebSearchTool(ctx),
  },
  {
    key: "web_fetch",
    label: "Đọc trang web",
    description: "Đọc nội dung 1 URL công khai (đã chặn IP nội bộ chống SSRF)",
    group: "read",
    hasSettings: true,
    build: (ctx) => createWebFetchTool(ctx), // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B4 — cổng nguồn skill
  },
  {
    key: "read_image",
    label: "Nhìn kỹ ảnh",
    description:
      "Hỏi model đọc ảnh (sidecar) một câu cụ thể về ảnh đã nhận - đếm, đọc chữ nhỏ, soi chi tiết",
    group: "read",
    // Cấu hình đọc ảnh (chế độ vision + sidecar) nằm trong modal Settings của
    // chính dòng này - gom về một chỗ thay vì tách sang trang Providers
    hasSettings: true,
    available: () => isSidecarConfigured(),
    unavailableHint: "Bấm Settings để cấu hình model sidecar đọc ảnh",
    // Lượt theo lịch không có ảnh nào để mà nhìn kỹ lại
    runsInScheduledTurn: false,
    build: (ctx) => createReadImageTool(ctx),
  },
  {
    // PHASE-0.88 L2-6: giá/còn hàng từ gói `catalog` tại cell (audience base) - mọi vai, chỉ khi số có bản catalog; không gọi Hub
    key: "product_lookup",
    label: "Tra giá sản phẩm",
    description: "Tra giá, tình trạng còn hàng và link sản phẩm trong danh mục của shop",
    group: "read",
    // [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix — có tool tìm của website thì rút tool cũ (đòi đúng tên món, nói "không có" sai)
    turnAvailable: (t) => t.catalog === true && !bizcitySiteSearchOffered(t),
    build: (ctx) => createProductLookupTool(ctx),
  },
  {
    key: "get_group_info",
    platform: "zalo",
    label: "Thông tin nhóm",
    description: "Xem tên nhóm, số thành viên, danh sách thành viên của nhóm hiện tại",
    group: "read",
    build: (ctx) => createGetGroupInfoTool(ctx),
  },
  {
    key: "list_threads",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Danh sách cuộc trò chuyện",
    description: "Liệt kê các nhóm/chat riêng bot đang tham gia - chỉ chủ tài khoản dùng được, chỉ trong chat riêng",
    group: "read",
    // Không khoe: đây là năng lực riêng của chủ tài khoản, khoe ra cho model
    // kể với người lạ là tự tố "bot có thể moi dữ liệu nhóm khác"
    keTrongKhaNang: false,
    build: (ctx) => createListThreadsTool(ctx),
  },
  {
    key: "read_thread",
    ownerGate: "owner_dm",
    platform: "zalo",
    label: "Đọc nội dung nhóm khác",
    description: "Đọc tóm tắt + tin gần đây của một nhóm/chat khác - chỉ chủ tài khoản dùng được, chỉ trong chat riêng",
    group: "read",
    keTrongKhaNang: false,
    build: (ctx) => createReadThreadTool(ctx),
  },
  {
    key: "search_arxiv",
    label: "Tìm arXiv",
    description: "Tìm bài báo preprint/khoa học trên arXiv (vật lý, ML, toán, khoa học máy tính...)",
    group: "read",
    build: (ctx) => createSearchArxivTool(ctx),
  },
  {
    key: "search_scholar",
    label: "Tìm nghiên cứu học thuật",
    description: "Tìm bài báo có peer-review qua Semantic Scholar / Crossref / PubMed (tự chuyển nguồn)",
    group: "read",
    build: (ctx) => createSearchScholarTool(ctx),
  },
  {
    key: "search_github",
    label: "Tìm GitHub",
    description: "Tìm repository/issue trên GitHub - mã nguồn, thư viện, dự án tham khảo",
    group: "read",
    build: (ctx) => createSearchGithubTool(ctx),
  },
  {
    key: "search_stackexchange",
    label: "Tìm StackExchange",
    description: "Tìm câu hỏi/lời giải trên Stack Overflow / StackExchange khi gặp lỗi cụ thể",
    group: "read",
    build: (ctx) => createSearchStackExchangeTool(ctx),
  },
  {
    key: "search_hackernews",
    label: "Tìm Hacker News",
    description: "Tìm thảo luận công nghệ trên Hacker News",
    group: "read",
    build: (ctx) => createSearchHackerNewsTool(ctx),
  },
  {
    key: "search_wikipedia",
    label: "Tra Wikipedia",
    description: "Tra cứu bài viết Wikipedia, ưu tiên tiếng Việt",
    group: "read",
    build: (ctx) => createSearchWikipediaTool(ctx),
  },
  {
    key: "scrape_social_data",
    label: "Cào dữ liệu mạng xã hội",
    description: "Cào bài đăng/video/sản phẩm công khai từ Facebook/TikTok/YouTube/Shopee qua Apify",
    group: "read",
    // Cấu hình Apify RIÊNG từng agent (trang Agents). Chỉ vào schema của agent
    // khi agent đó có token + ít nhất 1 actor - scope không truyền (trang Tools
    // hỏi hạ tầng chung) thì coi là "được" để dòng tool vẫn hiện, badge thật do
    // client tự tính theo agent của account đang chọn.
    // D85-10 Z8-6: Settings ở trang Tools = Apify NỀN TẢNG (platform_apify_*), nguồn duy nhất của agent tenant
    hasSettings: true,
    available: (scope) => (scope ? agentCoApify({ tenantId: scope.account.tenantId ?? 0, agent: scope.agent }) : true),
    unavailableHint: "Agent của tenant: Tools → Cào dữ liệu mạng xã hội → Settings. Agent của cell: mục Apify ở trang Agents",
    build: (ctx) => createScrapeSocialTool(ctx),
  },
];
