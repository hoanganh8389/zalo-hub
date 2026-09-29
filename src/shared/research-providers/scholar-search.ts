import { stripHtmlTags } from "../html-to-text.js";
import type { ResearchResult } from "./research-result.js";

/**
 * Bài báo học thuật có peer-review. Chuỗi 3 nguồn công khai, không cần key:
 * Semantic Scholar -> Crossref -> PubMed. Nguồn trước rỗng/lỗi thì thử nguồn
 * sau, đúng pattern chuỗi provider của `web-search-providers.ts`.
 */

const TIMEOUT_MS = 12_000;

export type ScholarOptions = { count: number; fetchFn?: typeof fetch };

async function getJson(fetchFn: typeof fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

type SemanticScholarResponse = {
  data?: { title?: string; abstract?: string; url?: string; year?: number; venue?: string; authors?: { name: string }[] }[];
};

async function timSemanticScholar(query: string, count: number, fetchFn: typeof fetch): Promise<ResearchResult[]> {
  const data = (await getJson(
    fetchFn,
    `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&fields=title,abstract,url,year,venue,authors&limit=${count}`,
  )) as SemanticScholarResponse;
  const items = data.data ?? [];
  if (!items.length) throw new Error("rỗng");
  return items.map((p) => {
    const authors = (p.authors ?? []).slice(0, 3).map((a) => a.name).join(", ");
    return {
      title: p.title ?? "",
      url: p.url ?? "",
      snippet: [stripHtmlTags(p.abstract ?? "").slice(0, 350), authors, p.venue].filter(Boolean).join(" - "),
      date: p.year ? String(p.year) : "",
      source: "semantic-scholar",
    };
  });
}

type CrossrefResponse = {
  message?: {
    items?: {
      title?: string[] | string;
      URL?: string;
      author?: { family?: string; name?: string }[];
      issued?: { "date-parts"?: number[][] };
      "container-title"?: string[];
      abstract?: string;
    }[];
  };
};

async function timCrossref(query: string, count: number, fetchFn: typeof fetch): Promise<ResearchResult[]> {
  const data = (await getJson(
    fetchFn,
    `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(query)}&rows=${count}&select=title,author,URL,issued,container-title,abstract&mailto=zalo-agent@example.com`,
  )) as CrossrefResponse;
  const items = data.message?.items ?? [];
  if (!items.length) throw new Error("rỗng");
  return items
    .map((it) => {
      const authors = (it.author ?? []).slice(0, 3).map((a) => a.family ?? a.name).join(", ");
      const year = it.issued?.["date-parts"]?.[0]?.[0];
      const journal = it["container-title"]?.[0];
      return {
        title: Array.isArray(it.title) ? it.title.join(" ") : (it.title ?? ""),
        url: it.URL ?? "",
        snippet: [stripHtmlTags(it.abstract ?? "").slice(0, 300), authors, journal].filter(Boolean).join(" - "),
        date: year ? String(year) : "",
        source: "crossref",
      };
    })
    .filter((r) => r.title && r.url);
}

type PubmedSearchResponse = { esearchresult?: { idlist?: string[] } };
type PubmedSummaryResponse = {
  result?: Record<string, { title?: string[] | string; source?: string; authors?: { name: string }[]; pubdate?: string[] | string }>;
};

async function timPubmed(query: string, count: number, fetchFn: typeof fetch): Promise<ResearchResult[]> {
  const search = (await getJson(
    fetchFn,
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=${count}&retmode=json&sort=relevance`,
  )) as PubmedSearchResponse;
  const ids = search.esearchresult?.idlist ?? [];
  if (!ids.length) throw new Error("rỗng");
  const sum = (await getJson(
    fetchFn,
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(",")}&retmode=json`,
  )) as PubmedSummaryResponse;
  return ids
    .map((id): ResearchResult | null => {
      const doc = sum.result?.[id];
      if (!doc) return null;
      const authors = Array.isArray(doc.authors) ? doc.authors.slice(0, 3).map((a) => a.name).join(", ") : "";
      return {
        title: Array.isArray(doc.title) ? doc.title.join("") : (doc.title ?? ""),
        url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
        snippet: [doc.source, authors].filter(Boolean).join(" - "),
        date: Array.isArray(doc.pubdate) ? doc.pubdate.join("") : (doc.pubdate ?? ""),
        source: "pubmed",
      };
    })
    .filter((r): r is ResearchResult => r !== null);
}

export async function searchScholar(query: string, opts: ScholarOptions): Promise<ResearchResult[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  for (const timNguon of [timSemanticScholar, timCrossref, timPubmed]) {
    try {
      const r = await timNguon(query, opts.count, fetchFn);
      if (r.length) return r;
    } catch {
      // thử nguồn kế tiếp
    }
  }
  return [];
}
