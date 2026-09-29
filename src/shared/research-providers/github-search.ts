import { stripHtmlTags } from "../html-to-text.js";
import type { ResearchResult } from "./research-result.js";

/** Tìm repository/issue trên GitHub. API công khai, không cần key (10 req/phút). */

const TIMEOUT_MS = 10_000;

export type GithubOptions = { count: number; fetchFn?: typeof fetch };

type GithubItem = {
  full_name?: string;
  title?: string;
  html_url?: string;
  description?: string;
  body?: string;
  stargazers_count?: number;
  language?: string;
  state?: string;
  pushed_at?: string;
  updated_at?: string;
  created_at?: string;
};

export async function searchGithub(query: string, opts: GithubOptions): Promise<ResearchResult[]> {
  const type = /issue|bug|lỗi\b/i.test(query) && !/repo/i.test(query) ? "issues" : "repositories";
  const q = query.replace(/\b(github|repo(sitory)?|trên github)\b/gi, "").trim() || query;
  const fetchFn = opts.fetchFn ?? fetch;

  const res = await fetchFn(
    `https://api.github.com/search/${type}?q=${encodeURIComponent(q)}&per_page=${opts.count}&sort=${
      type === "repositories" ? "stars" : "updated"
    }`,
    { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`GitHub API trả HTTP ${res.status}`);
  const data = (await res.json()) as { items?: GithubItem[] };
  const isRepo = type === "repositories";

  return (data.items ?? []).slice(0, opts.count).map((r) => ({
    title: (isRepo ? r.full_name : r.title) ?? "",
    url: r.html_url ?? "",
    snippet:
      stripHtmlTags(isRepo ? (r.description ?? "") : (r.body ?? "")) ||
      (isRepo ? `⭐ ${r.stargazers_count ?? 0} | ${r.language ?? "n/a"}` : `state: ${r.state ?? ""}`),
    date: r.pushed_at ?? r.updated_at ?? r.created_at ?? "",
    source: "github",
  }));
}
