/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 (site-crawl@1, doc 21 §4.1–§4.2) — new file: "Lập sơ đồ" of a whole website.
//   robots.txt (Disallow for *, Sitemap: lines) ⇒ sitemap.xml / sitemap index (≤ 20 files, ≤ 50 000 urls, .gz unpacked) ⇒ Tavily /map (max_depth 3,
//   allow_external false, exclude_paths) ⇒ one list: normalised, same site, in scope, not junk, not disallowed, de-duplicated ⇒ sorted shallow first ⇒ cut at the limit.
// The pure part (parse + plan) is tested without network; the IO part never throws.
import { gunzipSync } from "node:zlib";
import { createLogger } from "../shared/logger.js";
import { downloadFromPublicUrl } from "../shared/safe-remote-download.js";
import { meter, tavily, type PageCtx } from "./link-page.js";
import { hostOf, junkReason, normalizeUrl, registrableDomain } from "./link-url.js";

const log = createLogger("site-map");
export const SITEMAP_MAX_FILES = 20;
export const SITEMAP_MAX_URLS = 50_000;
const SITEMAP_MAX_BYTES = 5 * 1024 * 1024;

export type SiteScope = { host: string; path?: string; subdomains?: boolean; exclude?: readonly string[] };
export type DropReason = "junk" | "dup" | "over_limit" | "robots" | "external";
export type SitePlan = { kept: string[]; dropped: Record<DropReason, number>; sections: { path: string; kept: number }[]; found: number };

/** Disallow prefixes for user-agent * (and the sitemap urls) of a robots.txt. Pure. */
export function parseRobots(txt: string): { disallow: string[]; sitemaps: string[] } {
  const disallow: string[] = [];
  const sitemaps: string[] = [];
  let forAll = false;
  let inGroup = false; // consecutive user-agent lines form one group
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (key === "sitemap") {
      if (val) sitemaps.push(val);
      continue;
    }
    if (key === "user-agent") {
      forAll = inGroup ? forAll || val === "*" : val === "*";
      inGroup = true;
      continue;
    }
    inGroup = false;
    if (key === "disallow" && forAll && val.startsWith("/")) disallow.push(val.replace(/\*.*$/, "").replace(/\$$/, ""));
  }
  return { disallow: [...new Set(disallow.filter(Boolean))], sitemaps: [...new Set(sitemaps)] };
}

/** <loc> values of a sitemap: pages (urlset) and child sitemaps (sitemapindex). Pure. */
export function parseSitemap(xml: string): { pages: string[]; sitemaps: string[] } {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const locs: string[] = [];
  const re = /<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    locs.push(m[1]!.replace(/&amp;/g, "&"));
    if (locs.length >= SITEMAP_MAX_URLS) break;
  }
  return isIndex ? { pages: [], sitemaps: locs } : { pages: locs, sitemaps: [] };
}

/** "/san-pham/x.html" ⇒ "/san-pham"; a page on the root ⇒ "/". Pure. */
export function sectionOf(url: string): string {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean);
    return seg.length >= 2 ? `/${seg[0]}` : "/";
  } catch {
    return "/";
  }
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}`.toLowerCase();
  } catch {
    return "";
  }
}

/** why a url found by the map is not learned, null when it is. Pure. */
export function dropReasonOf(url: string, scope: SiteScope, disallow: readonly string[]): DropReason | null {
  const host = hostOf(url);
  const root = scope.host.toLowerCase().replace(/^www\./, "");
  const same = scope.subdomains ? registrableDomain(host) === registrableDomain(root) : host === root;
  if (!same) return "external";
  const p = pathOf(url);
  if (scope.path && !(p === scope.path.toLowerCase() || p.startsWith(`${scope.path.toLowerCase()}/`))) return "external";
  if ((scope.exclude ?? []).some((x) => p === x || p.startsWith(`${x}/`) || p.startsWith(`${x}?`) || p.startsWith(`${x}.`))) return "junk";
  if (junkReason(url)) return "junk";
  if (disallow.some((d) => p.startsWith(d.toLowerCase()))) return "robots";
  return null;
}

/** every url found ⇒ the pages to learn (the cap shared round-robin across sections, shallow first inside one — the same input always gives the same plan) + why the rest were dropped. Pure. */
export function planSite(found: readonly string[], scope: SiteScope, disallow: readonly string[], limit: number): SitePlan {
  const dropped: Record<DropReason, number> = { junk: 0, dup: 0, over_limit: 0, robots: 0, external: 0 };
  const seen = new Set<string>();
  const ok: string[] = [];
  for (const raw of found) {
    const url = normalizeUrl(raw);
    if (!url) {
      dropped.junk++;
      continue;
    }
    const key = url.replace(/\/+$/, "").replace(/^https?:\/\/(www\.)?/i, "");
    if (seen.has(key)) {
      dropped.dup++;
      continue;
    }
    seen.add(key);
    const why = dropReasonOf(url, scope, disallow);
    if (why) {
      dropped[why]++;
      continue;
    }
    ok.push(url);
  }
  const depth = (u: string): number => {
    try {
      return new URL(u).pathname.split("/").filter(Boolean).length;
    } catch {
      return 99;
    }
  };
  // [2026-11-22 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 (lần chạy thật super-mro.com: 3 105 link, 200 suất đều là trang lẻ ở gốc — danh mục — vì xếp nông trước)
  // ⇒ the cap is shared ROUND-ROBIN across sections (biggest section first), shallow first inside a section: products, news and the root pages all get seats
  const bySection = new Map<string, string[]>();
  for (const u of ok) bySection.set(sectionOf(u), [...(bySection.get(sectionOf(u)) ?? []), u]);
  const queues = [...bySection.entries()]
    .map(([s, list]) => ({ s, list: list.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b)) }))
    .sort((a, b) => b.list.length - a.list.length || a.s.localeCompare(b.s));
  const kept: string[] = [];
  for (let i = 0; kept.length < Math.max(0, limit) && queues.some((q) => i < q.list.length); i++) {
    for (const q of queues) {
      if (i < q.list.length && kept.length < Math.max(0, limit)) kept.push(q.list[i]!);
    }
  }
  dropped.over_limit += ok.length - kept.length;
  const count = new Map<string, number>();
  for (const u of kept) count.set(sectionOf(u), (count.get(sectionOf(u)) ?? 0) + 1);
  const sections = [...count.entries()].map(([path, n]) => ({ path, kept: n })).sort((a, b) => b.kept - a.kept).slice(0, 30);
  return { kept, dropped, sections, found: found.length };
}

/** Tavily /map credit estimate + /extract (basic: 1 credit / 5 pages) for a plan. Pure. */
export function creditEstimate(pages: number, mappedByTavily: number): number {
  return Math.ceil(Math.max(0, mappedByTavily) / 10) + Math.ceil(Math.max(0, pages) / 5);
}

async function getText(url: string): Promise<string> {
  try {
    const f = await downloadFromPublicUrl(url, { maxBytes: SITEMAP_MAX_BYTES, timeoutMs: 20_000 });
    const buf = /\.gz($|\?)/i.test(url) || f.mediaType.includes("gzip") ? gunzipSync(f.data, { maxOutputLength: SITEMAP_MAX_BYTES * 4 }) : f.data;
    return buf.toString("utf-8");
  } catch {
    return "";
  }
}

export type MapDeps = { get?: (url: string) => Promise<string>; tavilyMap?: (body: Record<string, unknown>) => Promise<Record<string, any> | null> };
export type SiteMapResult = { urls: string[]; disallow: string[]; robotsBlocksAll: boolean; viaSitemap: number; viaTavily: number; credits: number; reachable: boolean };

/** robots + sitemaps + Tavily /map for one site. Never throws. */
export async function mapSite(rootUrl: string, scope: SiteScope, limit: number, ctx: PageCtx, d: MapDeps = {}): Promise<SiteMapResult> {
  const get = d.get ?? getText;
  const origin = new URL(rootUrl).origin;
  const robotsTxt = await get(`${origin}/robots.txt`);
  const robots = parseRobots(robotsTxt);
  const robotsBlocksAll = robots.disallow.includes("/");
  const urls = new Set<string>();
  const queue = [...robots.sitemaps, `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  const done = new Set<string>();
  let files = 0;
  let reachable = robotsTxt.length > 0;
  while (queue.length && files < SITEMAP_MAX_FILES && urls.size < SITEMAP_MAX_URLS) {
    const sm = normalizeUrl(queue.shift()!);
    if (!sm || done.has(sm) || hostOf(sm) !== hostOf(rootUrl)) continue; // a sitemap on another host is never followed (SSRF / scope)
    done.add(sm);
    const xml = await get(sm);
    if (!xml) continue;
    reachable = true;
    files++;
    const p = parseSitemap(xml);
    for (const u of p.pages) urls.add(u);
    for (const s of p.sitemaps) queue.push(s);
  }
  const viaSitemap = urls.size;
  let viaTavily = 0;
  let credits = 0;
  if (ctx.tavily && !robotsBlocksAll && viaSitemap < limit) {
    const body: Record<string, unknown> = {
      url: scope.path ? `${origin}${scope.path}` : rootUrl, max_depth: 3, max_breadth: 100, limit: Math.min(1000, Math.max(50, limit * 2)),
      allow_external: false, include_usage: true,
      ...(scope.exclude?.length ? { exclude_paths: scope.exclude.map((x) => `^${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(/.*)?$`) } : {}),
      ...(scope.path ? { select_paths: [`^${scope.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(/.*)?$`] } : {}),
    };
    const j = await (d.tavilyMap ?? ((b) => tavily("/map", b, 150_000)))(body);
    const list = Array.isArray(j?.results) ? (j!.results as unknown[]).map((u) => String(u ?? "")).filter(Boolean) : [];
    if (list.length) reachable = true;
    for (const u of list) if (!urls.has(u)) { urls.add(u); viaTavily++; }
    credits = Math.max(Number(j?.usage?.credits) || 0, list.length ? Math.ceil(list.length / 10) : 0);
    if (credits > 0 && !d.tavilyMap) await meter(ctx, "web_map", credits);
  }
  log.info({ host: hostOf(rootUrl), robots: robots.disallow.length, sitemapFiles: files, viaSitemap, viaTavily, credits }, "Học website: lập sơ đồ");
  return { urls: [...urls], disallow: robots.disallow, robotsBlocksAll, viaSitemap, viaTavily, credits, reachable };
}
