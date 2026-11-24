import { stripHtmlTags } from "./html-to-text.js";
import { createLogger } from "./logger.js";

/**
 * Web search cho agent theo pattern chuỗi provider của GoClaw/Hermes:
 * Brave trước khi có key (kết quả tốt hơn, free tier 2000 query/tháng),
 * DuckDuckGo LUÔN đứng cuối - không cần key, nên web search không bao giờ
 * "chưa cấu hình". Provider lỗi thì rơi xuống provider sau, không ném ra agent.
 *
 * `fetchFn` tiêm được để test không chạm mạng thật.
 */

const log = createLogger("web-search");

const BRAVE_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const DDG_ENDPOINT = "https://html.duckduckgo.com/html/";
// DDG chặn UA rỗng/lạ; UA trình duyệt phổ thông là đủ
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const TIMEOUT_MS = 10_000;

export type SearchResult = { title: string; url: string; snippet: string };

export type SearchOptions = {
  maxResults: number;
  braveApiKey?: string;
  /** Ưu tiên CAO NHẤT trong chuỗi khi có key - xem docstring `searchWeb` */
  tavilyApiKey?: string;
  /** Ưu tiên thứ 2, sau Tavily - xem docstring `searchWeb` */
  exaApiKey?: string;
  /** Ưu tiên thứ 3, sau Exa - xem docstring `searchWeb` */
  linkupApiKey?: string;
  /**
   * true = ưu tiên ĐỘ SÂU hơn TỐC ĐỘ - model tự bật khi người dùng yêu cầu
   * nghiên cứu sâu/kỹ/toàn diện (2026-09-17). Chỉ có tác dụng với Tavily
   * (`search_depth: "advanced"` thay vì mặc định "basic") và Linkup
   * (`depth: "deep"` thay vì "standard") - cả hai field này XÁC NHẬN có thật
   * qua doc chính thức của từng hãng, không đoán. Exa KHÔNG có tham số "độ
   * sâu" tương đương được xác nhận (không tự bịa thêm field chưa kiểm chứng)
   * nên giữ nguyên `contents.highlights` bất kể cờ này.
   */
  sau?: boolean;
  /**
   * PHASE-0.89 S89-B3 (doc 41 §2): only results from these registrable domains (a vertical's allowlist: law, tax, med...).
   * Set by the turn's vertical recipe, NEVER by the model. Tavily/Exa/Linkup get it natively; Brave and the keyless engines get
   * `site:` terms; whatever the provider returns is then filtered here, so the allowlist holds on every path.
   */
  includeDomains?: readonly string[];
  /** Freshness window of a vertical (day|week|month|year) - Tavily `time_range`, Exa `startPublishedDate`, Linkup `fromDate` */
  timeRange?: "day" | "week" | "month" | "year";
  fetchFn?: typeof fetch;
};

const RANGE_DAYS = { day: 1, week: 7, month: 31, year: 366 } as const;

/** YYYY-MM-DD of `now - window` (UTC) for providers that take a start date */
export function rangeStartDate(range: NonNullable<SearchOptions["timeRange"]>, now: Date = new Date()): string {
  return new Date(now.getTime() - RANGE_DAYS[range] * 86_400_000).toISOString().slice(0, 10);
}

const normDomain = (d: string): string => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");

/** Host of `url` matches a domain of the list (exact or any subdomain); a bad URL never matches */
export function urlInDomains(url: string, domains: readonly string[]): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  return domains.some((raw) => {
    const d = normDomain(raw);
    return d !== "" && (host === d || host.endsWith("." + d));
  });
}

/** `query (site:a OR site:b ...)` for engines without a domain parameter; at most 6 sites keeps the query within limits */
export function withSiteTerms(query: string, domains: readonly string[] | undefined): string {
  const list = (domains ?? []).map(normDomain).filter(Boolean).slice(0, 6);
  return list.length > 0 ? `${query} (${list.map((d) => `site:${d}`).join(" OR ")})` : query;
}

/**
 * DDG bọc link kết quả qua trang redirect: /l/?uddg=<url-encoded>&rut=...
 * Bóc URL thật ra để agent không phải đi vòng.
 */
export function unwrapDdgRedirect(rawUrl: string): string {
  if (!rawUrl.includes("uddg=")) return rawUrl;
  try {
    const decoded = decodeURIComponent(rawUrl);
    const after = decoded.split("uddg=")[1];
    if (!after) return rawUrl;
    const amp = after.indexOf("&");
    return amp === -1 ? after : after.slice(0, amp);
  } catch {
    return rawUrl;
  }
}

/** Parse HTML kết quả DDG (selector result__a / result__snippet như GoClaw dùng) */
export function parseDdgHtml(html: string, maxResults: number): SearchResult[] {
  const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snippetRe = /<a[^>]*class="result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;

  const snippets = [...html.matchAll(snippetRe)].map((m) => stripHtmlTags(m[1]!));
  const results: SearchResult[] = [];
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null && results.length < maxResults) {
    results.push({
      title: stripHtmlTags(match[2]!),
      url: unwrapDdgRedirect(match[1]!),
      snippet: snippets[results.length] ?? "",
    });
  }
  return results;
}

async function fetchWithTimeout(fetchFn: typeof fetch, url: string, init: RequestInit) {
  return fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

/**
 * Nhiều key mỗi dòng 1 key + xoay vòng khi 1 key hỏng - CHỈ áp dụng cho
 * Tavily/Exa/Linkup (2026-09-17, giải quyết đúng ca thật: hết hạn mức 1 key
 * giữa lúc dùng, trước đây cả chuỗi rớt thẳng xuống provider sau dù còn key
 * khác của ĐÚNG provider đó chưa thử). Lặp lại logic tách key + phân biệt mã
 * lỗi giống hệt `tts-client.ts`/`music-generation-client.ts` THAY VÌ import
 * chéo giữa domain tìm kiếm và domain giọng nói/nhạc - đúng nếp đã dùng cho
 * `tachDsKeyTts`/`groupIdCua`.
 */
function tachDanhSachKey(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((k) => k.trim())
    .filter(Boolean);
}

/** Gắn mã HTTP vào Error để `dangChoXoayKeyKhac()` phân biệt "key này đang không dùng được" (401/403/429) với lỗi khác */
// [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54 — export cho cổng LLM của cell (search/extract/crawl dùng chung xoay khoá Tavily)
export function loiHttp(message: string, httpStatus: number): Error {
  return Object.assign(new Error(message), { httpStatus });
}

/** 401/403/429 = key này hỏng, đáng thử key kế tiếp. Lỗi khác xảy ra GIỐNG HỆT mọi key nên ném ngay */
function dangChoXoayKeyKhac(err: unknown): boolean {
  const status = (err as { httpStatus?: unknown } | null)?.httpStatus;
  return status === 401 || status === 403 || status === 429;
}

/**
 * Thử LẦN LƯỢT từng key trong `apiKeyRaw` (nhiều dòng) gọi `goi(key)` - chỉ
 * chuyển sang key kế tiếp khi lỗi mang mã 401/403/429, còn lại ném ngay để
 * `searchWeb()` rơi xuống provider sau trong chuỗi như cũ.
 */
export async function thuLanLuotKey<T>(apiKeyRaw: string, goi: (key: string) => Promise<T>): Promise<T> {
  const danhSach = tachDanhSachKey(apiKeyRaw);
  const keys = danhSach.length > 0 ? danhSach : [apiKeyRaw];

  let loiCuoi: unknown;
  for (let i = 0; i < keys.length; i++) {
    try {
      return await goi(keys[i]!);
    } catch (err) {
      loiCuoi = err;
      const conKeyKhac = i < keys.length - 1;
      if (conKeyKhac && dangChoXoayKeyKhac(err)) {
        log.warn({ keyThu: i + 1, tongKey: keys.length, err }, "Key tìm kiếm bị từ chối/hết hạn mức - thử key kế tiếp");
        continue;
      }
      throw err;
    }
  }
  throw loiCuoi;
}

const TAVILY_ENDPOINT = "https://api.tavily.com/search";

/**
 * Tavily - trả sẵn `content` là đoạn tóm tắt ngắn, không cần xin thêm tham số
 * gì cho ca thường. `search_depth: "advanced"` (xác nhận qua doc chính thức
 * Tavily) chỉ gửi khi `opts.sau` - tốn nhiều credit/thời gian hơn "basic" mặc
 * định nên không bật tràn lan.
 */
async function searchTavily(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(opts.fetchFn ?? fetch, TAVILY_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.tavilyApiKey}` },
    body: JSON.stringify({
      query,
      max_results: opts.maxResults,
      search_depth: opts.sau ? "advanced" : "basic",
      ...(opts.includeDomains?.length ? { include_domains: opts.includeDomains.map(normDomain) } : {}),
      ...(opts.timeRange ? { time_range: opts.timeRange } : {}),
    }),
  });
  if (!res.ok) throw loiHttp(`Tavily API trả HTTP ${res.status}`, res.status);

  const body = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
  return (body.results ?? [])
    .filter((r) => r.url)
    .slice(0, opts.maxResults)
    .map((r) => ({
      title: stripHtmlTags(r.title ?? ""),
      url: r.url!,
      snippet: stripHtmlTags(r.content ?? ""),
    }));
}

const EXA_ENDPOINT = "https://api.exa.ai/search";

/**
 * Exa KHÔNG trả nội dung gì mặc định - phải xin qua `contents.highlights` mới
 * có đoạn trích ngắn (đã xác nhận từ docs chính thức, không đoán). Dùng
 * `highlights` (đoạn LLM của Exa tự chọn là liên quan nhất) thay vì `text`
 * (toàn văn trang, quá nặng cho một dòng kết quả tìm kiếm).
 */
async function searchExa(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(opts.fetchFn ?? fetch, EXA_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": opts.exaApiKey! },
    body: JSON.stringify({
      query,
      numResults: opts.maxResults,
      contents: { highlights: true },
      ...(opts.includeDomains?.length ? { includeDomains: opts.includeDomains.map(normDomain) } : {}),
      ...(opts.timeRange ? { startPublishedDate: rangeStartDate(opts.timeRange) } : {}),
    }),
  });
  if (!res.ok) throw loiHttp(`Exa API trả HTTP ${res.status}`, res.status);

  const body = (await res.json()) as { results?: { title?: string; url?: string; highlights?: string[] }[] };
  return (body.results ?? [])
    .filter((r) => r.url)
    .slice(0, opts.maxResults)
    .map((r) => ({
      title: stripHtmlTags(r.title ?? ""),
      url: r.url!,
      snippet: stripHtmlTags((r.highlights ?? []).join(" ")),
    }));
}

const LINKUP_ENDPOINT = "https://api.linkup.so/v1/search";

/**
 * Linkup - xác nhận đúng shape qua doc chính thức (không phải SDK Python
 * `linkup-python` mà người dùng gửi mẫu, đây là REST thuần để khớp cách gọi
 * chung của cả file). `depth:"standard"` cân bằng tốc độ/chất lượng mặc định;
 * `depth:"deep"` (2026-09-17) chậm hơn nhiều - CHỈ bật khi `opts.sau`, đúng ca
 * người dùng chủ động chấp nhận đợi lâu hơn để đổi lấy kết quả sâu hơn.
 */
async function searchLinkup(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(opts.fetchFn ?? fetch, LINKUP_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${opts.linkupApiKey}` },
    body: JSON.stringify({
      q: query,
      depth: opts.sau ? "deep" : "standard",
      outputType: "searchResults",
      includeImages: false,
      maxResults: opts.maxResults,
      ...(opts.includeDomains?.length ? { includeDomains: opts.includeDomains.map(normDomain) } : {}),
      ...(opts.timeRange ? { fromDate: rangeStartDate(opts.timeRange) } : {}),
    }),
  });
  if (!res.ok) throw loiHttp(`Linkup API trả HTTP ${res.status}`, res.status);

  const body = (await res.json()) as { results?: { name?: string; url?: string; content?: string }[] };
  return (body.results ?? [])
    .filter((r) => r.url)
    .slice(0, opts.maxResults)
    .map((r) => ({
      title: stripHtmlTags(r.name ?? ""),
      url: r.url!,
      snippet: stripHtmlTags(r.content ?? ""),
    }));
}

async function searchBrave(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: query, count: String(opts.maxResults) });
  const res = await fetchWithTimeout(opts.fetchFn ?? fetch, `${BRAVE_ENDPOINT}?${params}`, {
    headers: { Accept: "application/json", "X-Subscription-Token": opts.braveApiKey! },
  });
  if (!res.ok) throw new Error(`Brave API trả HTTP ${res.status}`);

  const body = (await res.json()) as {
    web?: { results?: { title?: string; url?: string; description?: string }[] };
  };
  return (body.web?.results ?? [])
    .filter((r) => r.url)
    .slice(0, opts.maxResults)
    .map((r) => ({
      title: stripHtmlTags(r.title ?? ""),
      url: r.url!,
      snippet: stripHtmlTags(r.description ?? ""),
    }));
}

async function searchDuckDuckGo(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  // PHẢI là POST form: GET trần bị DDG trả 202 + trang challenge (kiểm chứng
  // 07/2026). POST là cách form HTML chính thức của trang này submit - vẫn là
  // endpoint public cho client không chạy JS.
  const res = await fetchWithTimeout(opts.fetchFn ?? fetch, DDG_ENDPOINT, {
    method: "POST",
    headers: {
      "User-Agent": USER_AGENT,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    },
    body: new URLSearchParams({ q: query, b: "" }).toString(),
  });
  if (!res.ok) throw new Error(`DuckDuckGo trả HTTP ${res.status}`);
  return parseDdgHtml(await res.text(), opts.maxResults);
}

/**
 * 3 tầng dự phòng THÊM VÀO chuỗi cũ (Brave -> DuckDuckGo), mang từ free-search
 * (github.com dao-tao/free-search). Đều KHÔNG cần key, thuần cộng thêm - không
 * đổi hành vi 2 tầng đầu.
 */

const DDG_LITE_ENDPOINT = "https://lite.duckduckgo.com/lite/";

/** DDG Lite - HTML tối giản hơn `html.duckduckgo.com`, ít bị chặn bot hơn */
async function searchDdgLite(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(
    opts.fetchFn ?? fetch,
    `${DDG_LITE_ENDPOINT}?q=${encodeURIComponent(query)}`,
    { headers: { "User-Agent": USER_AGENT, "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8" } },
  );
  if (!res.ok) throw new Error(`DDG Lite trả HTTP ${res.status}`);
  const html = await res.text();
  const links: { url: string; title: string }[] = [];
  const reLink = /<a\s+([^>]+)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = reLink.exec(html)) !== null) {
    const attrs = m[1]!;
    if (!/class\s*=\s*["'][^"']*result-link[^"']*["']/i.test(attrs)) continue;
    const hrefM = attrs.match(/href\s*=\s*["']([^"']+)["']/i);
    if (!hrefM) continue;
    links.push({ url: unwrapDdgRedirect(hrefM[1]!), title: stripHtmlTags(m[2]!) });
  }
  const snippets: string[] = [];
  const reSnip = /class="result-snippet"[^>]*>([\s\S]*?)<\/td>/gi;
  while ((m = reSnip.exec(html)) !== null) snippets.push(stripHtmlTags(m[1]!));
  return links
    .slice(0, opts.maxResults)
    .map((l, i) => ({ title: l.title, url: l.url, snippet: snippets[i] ?? "" }))
    .filter((r) => /^https?:\/\//.test(r.url));
}

/** Bing thỉnh thoảng trả feed rác khi bot-check - kiểm tiêu đề channel có chứa token của query không */
function laFeedBingRac(xml: string, query: string): boolean {
  const chM = xml.match(/<channel>\s*<title>([\s\S]*?)<\/title>/i);
  const chTitle = (chM ? chM[1]! : "").toLowerCase();
  const tokens = query
    .toLowerCase()
    .split(/[\s,.:;!?()]+/)
    .filter((t) => t.length > 2 && !/^(the|and|for|with|from|what|how|cach|cho|vao)$/.test(t));
  return tokens.length > 0 && !tokens.some((t) => chTitle.includes(t));
}

async function searchBingRss(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const res = await fetchWithTimeout(
    opts.fetchFn ?? fetch,
    `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss&count=${opts.maxResults + 4}`,
    { headers: { "User-Agent": USER_AGENT, "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7" } },
  );
  if (!res.ok) throw new Error(`Bing RSS trả HTTP ${res.status}`);
  const xml = await res.text();
  if (laFeedBingRac(xml, query)) throw new Error("Bing trả feed không liên quan (bot-check)");
  const items: SearchResult[] = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null && items.length < opts.maxResults) {
    const block = m[1]!;
    const titleM = block.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
    const linkM = block.match(/<link(?:\s[^>]*)?>([\s\S]*?)<\/link>/i);
    const descM = block.match(/<description(?:\s[^>]*)?>([\s\S]*?)<\/description>/i);
    const title = stripHtmlTags(titleM ? titleM[1]! : "");
    const url = unwrapDdgRedirect(linkM ? linkM[1]!.trim() : "");
    if (title && /^https?:\/\//.test(url)) {
      items.push({ title, url, snippet: stripHtmlTags(descM ? descM[1]! : "") });
    }
  }
  return items;
}

const SEARXNG_INSTANCES = ["https://searx.be", "https://priv.au", "https://searx.tiekoetter.com", "https://search.inetol.net", "https://opnxng.com"];

/** Instance public thường chặn `format=json` - chấp nhận cái đầu tiên trả JSON hợp lệ */
async function searchSearxng(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const thu = SEARXNG_INSTANCES.map(async (base) => {
    const res = await fetchWithTimeout(fetchFn, `${base}/search?q=${encodeURIComponent(query)}&format=json`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`SearXNG (${base}) trả HTTP ${res.status}`);
    const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] };
    if (!data.results?.length) throw new Error(`SearXNG (${base}) rỗng/chặn json`);
    return data.results
      .slice(0, opts.maxResults)
      .map((r) => ({ title: stripHtmlTags(r.title ?? ""), url: r.url ?? "", snippet: stripHtmlTags(r.content ?? "") }));
  });
  return Promise.any(thu);
}

/**
 * Chuỗi tìm kiếm: Tavily (khi có key) -> Exa (khi có key) -> Linkup (khi có
 * key) -> Brave (khi có key) -> DuckDuckGo -> DDG Lite -> Bing RSS -> SearXNG.
 * Trả mảng rỗng khi mọi provider đều lỗi - caller (tool) tự diễn giải cho
 * model, không throw. 4 tầng cuối keyless, mang từ free-search.
 *
 * Tavily/Exa/Linkup KHÔNG có công tắc bật/tắt provider như Brave
 * (`SearchSettings.provider`) - có key là dùng luôn, đúng ý "ưu tiên" người
 * dùng yêu cầu: bổ sung 3 provider trả phí này lên ĐẦU chuỗi, đứng trước cả
 * Brave.
 *
 * `opts.sau` (2026-09-17): true = ưu tiên độ sâu hơn tốc độ cho Tavily/Linkup
 * (xem comment ở `SearchOptions.sau`) - model tự bật qua tool `web_search`
 * khi người dùng yêu cầu nghiên cứu sâu/kỹ, không phải cấu hình cứng.
 *
 * `tavilyApiKey`/`exaApiKey`/`linkupApiKey` MỖI cái có thể là NHIỀU dòng (mỗi
 * dòng 1 key) - `thuLanLuotKey()` tự xoay vòng trong ĐÚNG provider đó trước
 * khi để `searchWeb()` rơi xuống provider sau trong chuỗi (2026-09-17).
 */
export type SearchResolved = { results: SearchResult[]; provider: string };

async function searchWebInternal(query: string, opts: SearchOptions): Promise<SearchResolved> {
  const r = await searchWebRaw(query, opts);
  const allow = opts.includeDomains;
  if (!allow || allow.length === 0) return r;
  // the allowlist is a safety property of a vertical (law/med answers): a provider that ignored the parameter is filtered here
  return { ...r, results: r.results.filter((x) => urlInDomains(x.url, allow)) };
}

async function searchWebRaw(query: string, opts: SearchOptions): Promise<SearchResolved> {
  const siteQuery = withSiteTerms(query, opts.includeDomains);
  const chuoiUuTien: [string, () => Promise<SearchResult[]>][] = [];
  if (opts.tavilyApiKey) {
    chuoiUuTien.push(["tavily", () => thuLanLuotKey(opts.tavilyApiKey!, (k) => searchTavily(query, { ...opts, tavilyApiKey: k }))]);
  }
  if (opts.exaApiKey) {
    chuoiUuTien.push(["exa", () => thuLanLuotKey(opts.exaApiKey!, (k) => searchExa(query, { ...opts, exaApiKey: k }))]);
  }
  if (opts.linkupApiKey) {
    chuoiUuTien.push(["linkup", () => thuLanLuotKey(opts.linkupApiKey!, (k) => searchLinkup(query, { ...opts, linkupApiKey: k }))]);
  }
  for (const [ten, fn] of chuoiUuTien) {
    try {
      const results = await fn();
      if (results.length > 0) return { results, provider: ten };
      log.debug({ query, provider: ten }, "Provider ưu tiên không có kết quả - thử tiếp");
    } catch (err) {
      log.warn({ err, provider: ten }, "Provider ưu tiên lỗi - thử tiếp");
    }
  }

  if (opts.braveApiKey) {
    try {
      const results = await searchBrave(siteQuery, opts);
      if (results.length > 0) return { results, provider: "brave" };
      log.debug({ query }, "Brave không có kết quả - thử DuckDuckGo");
    } catch (err) {
      log.warn({ err }, "Brave search lỗi - rơi về DuckDuckGo");
    }
  }

  const chuoiKeyless: [string, typeof searchDuckDuckGo][] = [
    ["duckduckgo", searchDuckDuckGo],
    ["ddg-lite", searchDdgLite],
    ["bing-rss", searchBingRss],
    ["searxng", searchSearxng],
  ];
  for (const [ten, fn] of chuoiKeyless) {
    try {
      const results = await fn(siteQuery, opts);
      if (results.length > 0) return { results, provider: ten };
      log.debug({ query, engine: ten }, "Engine không có kết quả - thử engine kế tiếp");
    } catch (err) {
      log.warn({ err, engine: ten }, "Engine search lỗi - thử engine kế tiếp");
    }
  }
  return { results: [], provider: "" };
}

export async function searchWeb(query: string, opts: SearchOptions): Promise<SearchResult[]> {
  return (await searchWebInternal(query, opts)).results;
}

/**
 * PHASE-0.85 §Z4.6 (S85-A6) - như `searchWeb()` nhưng kèm TÊN nhà cung cấp THẬT đã trả kết quả
 * trong chuỗi fallback (không phải provider được CẤU HÌNH - có thể khác nếu provider đầu chuỗi lỗi/
 * rỗng). Dùng để ghi usage đúng dòng giá C85-3 (Brave tính tiền, DuckDuckGo/ddg-lite/bing-rss/searxng
 * không). `searchWeb()` giữ nguyên hợp đồng cũ cho mọi caller khác - không phá test hiện có.
 */
export async function searchWebResolved(query: string, opts: SearchOptions): Promise<SearchResolved> {
  return searchWebInternal(query, opts);
}
