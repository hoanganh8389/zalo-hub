import { stripHtmlTags } from "../html-to-text.js";
import type { ResearchResult } from "./research-result.js";

/**
 * Tra Wikipedia. API công khai, không cần key. `lang: "auto"` ưu tiên tiếng
 * Việt, ghé thêm tiếng Anh nếu tiếng Việt ra quá ít kết quả.
 */

const TIMEOUT_MS = 10_000;

export type WikipediaOptions = { count: number; lang?: "auto" | "vi" | "en"; fetchFn?: typeof fetch };

type WikiSearchResponse = { query?: { search?: { title: string; snippet?: string }[] } };

async function timMotNgonNgu(query: string, lang: string, count: number, fetchFn: typeof fetch): Promise<ResearchResult[]> {
  const host = `${lang}.wikipedia.org`;
  const res = await fetchFn(
    `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${count}`,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`Wikipedia API trả HTTP ${res.status}`);
  const data = (await res.json()) as WikiSearchResponse;
  const hits = data.query?.search ?? [];
  return hits.map((h) => ({
    title: h.title,
    url: `https://${host}/wiki/${encodeURIComponent(h.title.replace(/ /g, "_"))}`,
    snippet: stripHtmlTags(h.snippet ?? ""),
    source: `wikipedia:${lang}`,
  }));
}

export async function searchWikipedia(query: string, opts: WikipediaOptions): Promise<ResearchResult[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const lang = opts.lang ?? "auto";
  if (lang !== "auto") return timMotNgonNgu(query, lang, opts.count, fetchFn);

  try {
    const vi = await timMotNgonNgu(query, "vi", 6, fetchFn);
    if (vi.length >= 2) return vi;
    const en = await timMotNgonNgu(query, "en", 6, fetchFn);
    const daCo = new Set(vi.map((r) => r.url));
    return [...vi, ...en.filter((r) => !daCo.has(r.url))].slice(0, opts.count);
  } catch {
    return timMotNgonNgu(query, "en", opts.count, fetchFn);
  }
}
