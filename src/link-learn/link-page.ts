/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2/L3 (link-import@1, doc 20 §3.3) — new file: read web pages and find the links behind one.
//   read  ⇒ Tavily /extract (format markdown, ≤ 20 urls / call, the cell's Tavily key; docs read 2026-11-22) — a url Tavily could not read ⇒ the cell's own fetch
//           (safe-remote-download: SSRF guard) ⇒ Jina Reader (when the dashboard allows it)
//   links ⇒ Tavily /map (max_depth 1|2, allow_external true; 1 credit / 10 pages) ∪ the links written in the page itself
// Tavily is used only when the cell has a key AND the tenant's plan opens web search (web_search capability); otherwise the free path still reads the page.
// One `tool` ledger row per Tavily call that returned something (web_extract / web_map, unit credit). Never throws.
import { getFetchSettings, getTavilyApiKey } from "../config/runtime-tool-settings.js";
import { extractHtmlTitle, htmlToReadableText } from "../shared/html-to-text.js";
import { fetchViaJinaReader } from "../shared/jina-reader-fallback.js";
import { createLogger } from "../shared/logger.js";
import { downloadFromPublicUrl } from "../shared/safe-remote-download.js";
import { thuLanLuotKey } from "../shared/web-search-providers.js";
import { extractLinks, normalizeUrl } from "./link-url.js";

const log = createLogger("link-page");
export const PAGE_MAX_CHARS = 60_000;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const TOO_LITTLE_TEXT = 200;

export type PageVia = "tavily_extract" | "fetch" | "jina";
export type Page = { url: string; title: string; text: string; links: { url: string; text: string }[]; via: PageVia };
export type PageCtx = { tenantId: number; accountId: string; threadId: string; /** Tavily allowed for this tenant (key + plan) */ tavily: boolean };

/** "# Tiêu đề" of a markdown body, else the first non-empty line (≤ 160). Pure. */
export function titleOfMarkdown(md: string, fallback: string): string {
  const h = /^#{1,3}\s+(.{2,160})$/m.exec(md);
  if (h) return h[1]!.trim();
  const first = md.split("\n").map((l) => l.trim()).find((l) => l.length >= 8 && !/^[!\[(|>-]/.test(l));
  return (first ?? fallback).slice(0, 160);
}

// [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — exported: site-map.ts (học cả website) maps a whole site through the same key rotation + ledger
export async function tavily(path: string, body: Record<string, unknown>, timeoutMs: number): Promise<Record<string, any> | null> {
  const keys = getTavilyApiKey();
  if (!keys.trim()) return null;
  try {
    return await thuLanLuotKey(keys, async (key) => {
      const res = await fetch(`https://api.tavily.com${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      const text = await res.text();
      if (!res.ok) throw Object.assign(new Error(text.slice(0, 300)), { httpStatus: res.status });
      const j = JSON.parse(text) as unknown;
      return j && typeof j === "object" ? (j as Record<string, any>) : {};
    });
  } catch (err) {
    log.warn({ path, err: err instanceof Error ? err.message.slice(0, 200) : String(err) }, "Tavily lỗi - dùng đường đọc dự phòng");
    return null;
  }
}

export async function meter(ctx: PageCtx, tool: "web_extract" | "web_map", units: number): Promise<void> {
  if (ctx.tenantId <= 0 || units <= 0) return;
  try {
    const { meterTool } = await import("../brain-core/usage/tool-usage.js");
    await meterTool({ tenantId: ctx.tenantId, accountId: ctx.accountId, threadId: ctx.threadId, callId: `lk-${tool}-${Date.now().toString(36)}`, tool, provider: "tavily", unit: "credit" }, async () => ({ value: null, units, providerCostUsd: null }));
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không ghi được sổ Tavily của việc học link");
  }
}

/** the cell's own fetch (SSRF-guarded) of one page ⇒ text + links of the html; null when too little text */
async function fetchDirect(url: string): Promise<Page | null> {
  try {
    const f = await downloadFromPublicUrl(url, { maxBytes: MAX_HTML_BYTES, timeoutMs: 20_000 });
    const raw = f.data.toString("utf-8");
    const html = f.mediaType.includes("html") || f.mediaType === "application/octet-stream";
    const text = (html ? htmlToReadableText(raw) : raw).trim();
    if (text.length < TOO_LITTLE_TEXT) return null;
    return { url, title: (html ? extractHtmlTitle(raw) : "") || titleOfMarkdown(text, url), text: text.slice(0, PAGE_MAX_CHARS), links: html ? extractLinks(raw, url) : [], via: "fetch" };
  } catch {
    return null;
  }
}

/** Read up to 20 pages; a page none of the paths could read is simply absent from the result. */
export async function readPages(urls: readonly string[], ctx: PageCtx): Promise<Page[]> {
  const want = [...new Set(urls.map((u) => normalizeUrl(u)).filter(Boolean))].slice(0, 20);
  const got = new Map<string, Page>();
  if (ctx.tavily && want.length) {
    const j = await tavily("/extract", { urls: want, format: "markdown", extract_depth: "basic", include_usage: true }, 60_000);
    const rows = Array.isArray(j?.results) ? (j!.results as Record<string, unknown>[]) : [];
    for (const r of rows) {
      const url = normalizeUrl(String(r.url ?? ""));
      const md = typeof r.raw_content === "string" ? r.raw_content.trim() : "";
      if (!url || md.length < TOO_LITTLE_TEXT) continue;
      got.set(url, { url, title: titleOfMarkdown(md, url), text: md.slice(0, PAGE_MAX_CHARS), links: extractLinks(md, url), via: "tavily_extract" });
    }
    if (rows.length) await meter(ctx, "web_extract", Math.max(1, Number(j?.usage?.credits) || Math.ceil(rows.length / 5)));
  }
  for (const url of want) {
    if (got.has(url)) continue;
    let p = await fetchDirect(url);
    if (!p && getFetchSettings().fallbackEnabled) {
      const jina = await fetchViaJinaReader(url, { maxChars: PAGE_MAX_CHARS }).catch(() => null);
      if (jina && jina.text.trim().length >= TOO_LITTLE_TEXT) p = { url, title: jina.title || titleOfMarkdown(jina.text, url), text: jina.text.slice(0, PAGE_MAX_CHARS), links: extractLinks(jina.text, url), via: "jina" };
    }
    if (p) got.set(url, p);
  }
  return want.map((u) => got.get(u)).filter((p): p is Page => !!p);
}

/** The urls Tavily /map finds behind a page (≤ `limit`), [] without Tavily. Depth = how many link hops from the page. */
export async function mapLinks(url: string, depth: 1 | 2, ctx: PageCtx, limit = 60): Promise<string[]> {
  if (!ctx.tavily) return [];
  const j = await tavily("/map", { url, max_depth: depth, max_breadth: 30, limit, allow_external: true, include_usage: true }, 90_000);
  const list = Array.isArray(j?.results) ? (j!.results as unknown[]).map((u) => normalizeUrl(String(u ?? ""))).filter(Boolean) : [];
  if (list.length) await meter(ctx, "web_map", Math.max(1, Number(j?.usage?.credits) || Math.ceil(list.length / 10)));
  return [...new Set(list)];
}
