/**
 * Tool KHÔNG cấp cho account của tenant (tenant_id > 0) tới khi Hub có đường
 * on-behalf cho ảnh/STT/search (3c-2, VB-2..VB-4). Lý do (R-B2B2C-ZH §5,
 * 10 §6): các tool này cần khoá nhà cung cấp riêng (Brave/Tavily, OpenRouter
 * media, Apify) - cell KHÔNG được dùng khoá của chính nó thay tenant, và
 * tenant KHÔNG được mang khoá riêng (D-L12). Bot Studio thấy trạng thái này
 * qua `/wp/brain/tools` (`unavailable_reason: hub_not_ready`).
 *
 * Module thuần (không import) để cả `tool-registry` lẫn `wp-surface` dùng chung.
 */
export const TENANT_UNAVAILABLE_TOOLS: readonly string[] = [
  "create_image",
  "create_voice",
  "create_music",
  "create_video",
  "scrape_social_data",
  "web_search",
  "search_arxiv",
  "search_scholar",
  "search_github",
  "search_stackexchange",
  "search_hackernews",
  "search_wikipedia",
  // Sidecar đọc ảnh dùng khoá của cell (doc 23 R4). Ảnh của tenant vẫn tới model chính on-behalf
  // (resolveImageContextMode: native hoặc mù) - chỉ tool "nhìn kỹ" bằng sidecar là bị chặn.
  "read_image",
];

export function isToolBlockedForTenant(toolKey: string, tenantId: number | undefined): boolean {
  return (tenantId ?? 0) > 0 && TENANT_UNAVAILABLE_TOOLS.includes(toolKey);
}
