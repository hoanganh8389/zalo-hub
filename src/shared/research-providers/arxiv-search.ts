import { stripHtmlTags } from "../html-to-text.js";
import type { ResearchResult } from "./research-result.js";

/**
 * Tìm bài báo preprint trên arXiv. API công khai, không cần key.
 * Nhận thẳng ID dạng `2401.12345` (tra đúng bài) hoặc từ khóa (tra theo chủ đề).
 */

const ENDPOINT = "https://export.arxiv.org/api/query";
const TIMEOUT_MS = 12_000;

export type ArxivOptions = { count: number; fetchFn?: typeof fetch };

function xmlTag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1]!.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() : "";
}

/** Xuất riêng để test không phải giả cả một response HTTP thật */
export function parseArxivFeed(xml: string, count: number): ResearchResult[] {
  const out: ResearchResult[] = [];
  const re = /<entry>([\s\S]*?)<\/entry>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null && out.length < count) {
    const block = m[1]!;
    const title = stripHtmlTags(xmlTag(block, "title"));
    if (!title) continue;
    const linkM = block.match(/<link[^>]+href="([^"]+abs[^"]*)"/i) ?? block.match(/<link[^>]+href="([^"]+)"/i);
    out.push({
      title,
      url: linkM ? linkM[1]! : "",
      snippet: stripHtmlTags(xmlTag(block, "summary")).slice(0, 400),
      date: xmlTag(block, "published").slice(0, 10),
      source: "arxiv",
    });
  }
  return out;
}

export async function searchArxiv(query: string, opts: ArxivOptions): Promise<ResearchResult[]> {
  const idMatch = query.match(/(\d{4}\.\d{4,5})(v\d+)?/) ?? query.match(/([a-z-]+\/\d{7})/i);
  const url = idMatch
    ? `${ENDPOINT}?id_list=${encodeURIComponent(idMatch[1]!)}&max_results=${opts.count}`
    : `${ENDPOINT}?search_query=${encodeURIComponent(`all:"${query}"`)}&start=0&max_results=${opts.count}&sortBy=relevance`;

  const res = await (opts.fetchFn ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`arXiv trả HTTP ${res.status}`);
  return parseArxivFeed(await res.text(), opts.count);
}
