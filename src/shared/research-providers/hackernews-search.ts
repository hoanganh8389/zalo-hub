import type { ResearchResult } from "./research-result.js";

/** Thảo luận/công nghệ trên Hacker News. API Algolia công khai, không cần key. */

const TIMEOUT_MS = 10_000;

export type HackerNewsOptions = { count: number; fetchFn?: typeof fetch };

type HnHit = {
  title?: string;
  story_title?: string;
  url?: string;
  story_url?: string;
  objectID: string;
  points?: number;
  num_comments?: number;
  created_at?: string;
};

export async function searchHackerNews(query: string, opts: HackerNewsOptions): Promise<ResearchResult[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const res = await fetchFn(
    `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${opts.count}`,
    { signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`Hacker News API trả HTTP ${res.status}`);
  const data = (await res.json()) as { hits?: HnHit[] };

  return (data.hits ?? [])
    .map((h) => ({
      title: h.title ?? h.story_title ?? "(thảo luận)",
      url: h.url ?? h.story_url ?? `https://news.ycombinator.com/item?id=${h.objectID}`,
      snippet: `${h.points != null ? `${h.points} điểm | ` : ""}${h.num_comments ?? 0} bình luận`,
      date: (h.created_at ?? "").slice(0, 10),
      source: "hackernews",
    }))
    .filter((r) => r.title !== "(thảo luận)" || r.url);
}
