import { stripHtmlTags } from "../html-to-text.js";
import type { ResearchResult } from "./research-result.js";

/** Câu hỏi/lời giải trên Stack Overflow / StackExchange. API công khai, không cần key. */

const TIMEOUT_MS = 10_000;

export type StackExchangeOptions = { count: number; fetchFn?: typeof fetch };

type StackExchangeItem = {
  title?: string;
  link?: string;
  is_answered?: boolean;
  score?: number;
  answer_count?: number;
};

export async function searchStackExchange(query: string, opts: StackExchangeOptions): Promise<ResearchResult[]> {
  const site = /superuser/i.test(query) ? "superuser" : /serverfault/i.test(query) ? "serverfault" : "stackoverflow";
  const q = query.replace(/\b(stack\s?overflow|stackexchange|superuser|serverfault)\b/gi, "").trim();
  const fetchFn = opts.fetchFn ?? fetch;

  const res = await fetchFn(
    `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(q)}&site=${site}&pagesize=${opts.count}`,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`StackExchange API trả HTTP ${res.status}`);
  const data = (await res.json()) as { items?: StackExchangeItem[]; error_message?: string };
  if (!data.items) throw new Error(data.error_message ?? "lỗi StackExchange API");

  return data.items.slice(0, opts.count).map((r) => ({
    title: stripHtmlTags(r.title ?? ""),
    url: r.link ?? "",
    snippet: `${r.is_answered ? "đã có lời giải" : "chưa có lời giải chính thức"} | điểm: ${r.score ?? 0} | ${
      r.answer_count ?? 0
    } câu trả lời`,
    source: site,
  }));
}
