// [2026-10-13 09:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — nhãn badge của dòng web_search liệt kê MỌI nhà cung cấp đã cấu hình (trước chỉ có Brave/DuckDuckGo, không bao giờ có Tavily)
export type SearchBadgeInput = {
  provider: string;
  hasTavilyApiKey: boolean;
  hasExaApiKey: boolean;
  hasLinkupApiKey: boolean;
  hasBraveApiKey: boolean;
};

export function webSearchBadgeLabel(s: SearchBadgeInput): string {
  const names: string[] = [];
  if (s.hasTavilyApiKey) names.push("Tavily");
  if (s.hasExaApiKey) names.push("Exa");
  if (s.hasLinkupApiKey) names.push("Linkup");
  // Brave chỉ chạy khi được chọn làm provider VÀ có khoá (cùng luật cũ: provider === "brave")
  if (s.provider === "brave" && s.hasBraveApiKey) names.push("Brave");
  names.push("DuckDuckGo");
  return names.length === 1 ? "DuckDuckGo (miễn phí)" : names.join(" + ");
}
