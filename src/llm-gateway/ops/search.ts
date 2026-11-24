/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54 — cổng search của cell (cell-llm@1): Tavily search · extract · crawl bằng KHOÁ TAVILY của cell
//
// Giữ nguyên ngữ nghĩa của Hub `search/router/v1` (query|search · extract · crawl): cùng tham số, cùng hình dạng kết quả `{success, results, query, answer,
// response_time}` để bộ chuyển đổi của Hub mỏng. Khoá = `getTavilyApiKey()` (cùng nơi `web_search` của agent đọc; nhiều khoá mỗi dòng, xoay khi 401/403/429
// qua `thuLanLuotKey`). Tính tiền: MỘT hàng sổ `tool` mỗi lời gọi nhà cung cấp THÀNH CÔNG - search = 1 `query` (tool web_search, trùng bảng giá Hub của tool
// agent); extract / crawl = số credit nhà cung cấp báo (`usage.credits`), thiếu thì 1. Cell KHÔNG định giá; giá vốn USD chỉ ghi khi nhà cung cấp báo (Tavily
// không báo USD ⇒ null). Lỗi nhà cung cấp: KHÔNG tính tiền; vẫn một hàng sổ `is_error` (units 0) để đếm minh bạch.
import { randomBytes } from "node:crypto";
import { getTavilyApiKey } from "../../config/runtime-tool-settings.js";
import { stripHtmlTags } from "../../shared/html-to-text.js";
import { thuLanLuotKey } from "../../shared/web-search-providers.js";
import type { CallCtx } from "../gateway.js";
import { OpsError, billTool, httpUrl, netFail, objectBody, opsFetch, runSync, str, xTool, type OpResult } from "./common.js";

const BASE = "https://api.tavily.com";
export const SEARCH_OPS = ["query", "search", "extract", "crawl"] as const;
export type SearchOp = (typeof SEARCH_OPS)[number];
const MAX_QUERY = 1000;
const MAX_EXTRACT_URLS = 20;

export const searchReady = (): boolean => getTavilyApiKey().trim() !== "";

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n !== 0 ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const strList = (v: unknown, max = 50): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim().slice(0, 253)).slice(0, max) : []);

async function tavily(path: string, body: Record<string, unknown>, timeoutMs: number): Promise<Record<string, any>> {
  const keys = getTavilyApiKey();
  if (!keys.trim()) throw new OpsError(503, "search_not_ready", "Cell chưa cấu hình khoá Tavily");
  try {
    return await thuLanLuotKey(keys, async (key) => {
      const res = await opsFetch()(`${BASE}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (!res.ok) throw Object.assign(new Error(text.slice(0, 400)), { httpStatus: res.status });
      let j: unknown = null;
      try {
        j = JSON.parse(text);
      } catch {
        /* rơi xuống lỗi dưới */
      }
      if (!j || typeof j !== "object") throw new OpsError(502, "provider_error", "tavily: phản hồi không phải JSON");
      return j as Record<string, any>;
    });
  } catch (err) {
    throw netFail("tavily", err);
  }
}

const credits = (j: Record<string, any>): number => {
  const c = Number(j.usage?.credits);
  return Number.isFinite(c) && c > 0 ? Math.ceil(c) : 1;
};

type Run = { account: string; requestId: string; caller: string };

async function billed(ctx: CallCtx, r: Run, tool: string, unit: "query" | "credit", units: number, startedAt: number, ok: boolean, errorCode?: string) {
  return billTool({ keyId: ctx.keyId, account: r.account, caller: r.caller, callKey: ok ? r.requestId : `${r.requestId}|err|${randomBytes(4).toString("hex")}`, tool, provider: "tavily", unit, units, startedAt, ok, errorCode });
}

async function doSearch(body: Record<string, unknown>, ctx: CallCtx, r: Run): Promise<Record<string, unknown>> {
  const query = str(body.query, MAX_QUERY + 1);
  if (!query) throw new OpsError(422, "invalid_request", "Thiếu query");
  if (query.length > MAX_QUERY) throw new OpsError(422, "invalid_request", `query tối đa ${MAX_QUERY} ký tự`);
  if (!searchReady()) throw new OpsError(503, "search_not_ready", "Cell chưa cấu hình khoá Tavily");
  const depth = body.search_depth === "advanced" ? "advanced" : "basic";
  const topic = body.topic === "news" ? "news" : "general";
  const include = strList(body.include_domains);
  const exclude = strList(body.exclude_domains);
  const payload: Record<string, unknown> = {
    query,
    search_depth: depth,
    max_results: clampInt(body.max_results, 1, 20, 10),
    topic,
    include_raw_content: body.include_raw_content === true,
    include_answer: body.include_answer === true,
    ...(include.length ? { include_domains: include } : {}),
    ...(exclude.length ? { exclude_domains: exclude } : {}),
  };
  const t = clampInt(body.timeout, 3, 90, 30);
  const startedAt = Date.now();
  let j: Record<string, any>;
  try {
    j = await tavily("/search", payload, t * 1000);
  } catch (err) {
    await billed(ctx, r, "web_search", "query", 0, startedAt, false, err instanceof OpsError ? err.code : "provider_error");
    throw err;
  }
  const results = (Array.isArray(j.results) ? j.results : []).map((x: Record<string, any>) => ({
    url: str(x.url, 2048),
    title: stripHtmlTags(String(x.title ?? "")),
    content: stripHtmlTags(String(x.content ?? "")),
    raw_content: typeof x.raw_content === "string" ? x.raw_content : "",
    score: Number(x.score) || 0,
    published_date: str(x.published_date, 64),
  }));
  const b = await billed(ctx, r, "web_search", "query", 1, startedAt, true);
  return {
    success: true,
    results,
    query,
    answer: stripHtmlTags(String(j.answer ?? "")),
    response_time: Date.now() - startedAt,
    x_bizcity: xTool(b, { op: "search.query", tool: "web_search", unit: "query", units: 1, provider: "tavily", extra: { depth, provider_credits: credits(j) } }),
  };
}

async function doExtract(body: Record<string, unknown>, ctx: CallCtx, r: Run): Promise<Record<string, unknown>> {
  const raw = Array.isArray(body.urls) ? body.urls : [];
  if (raw.length === 0) throw new OpsError(422, "invalid_request", "Thiếu urls[]");
  const urls = raw.map(httpUrl).filter(Boolean).slice(0, MAX_EXTRACT_URLS);
  if (urls.length === 0) throw new OpsError(422, "invalid_request", "Không có URL hợp lệ");
  if (!searchReady()) throw new OpsError(503, "search_not_ready", "Cell chưa cấu hình khoá Tavily");
  const startedAt = Date.now();
  let j: Record<string, any>;
  try {
    j = await tavily("/extract", { urls }, 30_000);
  } catch (err) {
    await billed(ctx, r, "web_extract", "credit", 0, startedAt, false, err instanceof OpsError ? err.code : "provider_error");
    throw err;
  }
  const results = (Array.isArray(j.results) ? j.results : []).map((x: Record<string, any>) => ({ url: str(x.url, 2048), raw_content: typeof x.raw_content === "string" ? x.raw_content : "" }));
  const units = credits(j);
  const b = await billed(ctx, r, "web_extract", "credit", units, startedAt, true);
  return { success: true, results, x_bizcity: xTool(b, { op: "search.extract", tool: "web_extract", unit: "credit", units, provider: "tavily", extra: { urls: urls.length } }) };
}

async function doCrawl(body: Record<string, unknown>, ctx: CallCtx, r: Run): Promise<Record<string, unknown>> {
  const url = httpUrl(body.url);
  if (!url) throw new OpsError(422, "invalid_request", "Thiếu url hợp lệ");
  if (!searchReady()) throw new OpsError(503, "search_not_ready", "Cell chưa cấu hình khoá Tavily");
  const payload: Record<string, unknown> = { url, limit: clampInt(body.limit, 1, 50, 10), include_favicon: body.include_favicon === true };
  if (body.max_depth !== undefined) payload.max_depth = clampInt(body.max_depth, 1, 5, 1);
  const startedAt = Date.now();
  let j: Record<string, any>;
  try {
    j = await tavily("/crawl", payload, 90_000);
  } catch (err) {
    await billed(ctx, r, "web_crawl", "credit", 0, startedAt, false, err instanceof OpsError ? err.code : "provider_error");
    throw err;
  }
  const results = (Array.isArray(j.results) ? j.results : []).map((x: Record<string, any>) => ({
    url: str(x.url, 2048),
    title: stripHtmlTags(String(x.title ?? "")),
    raw_content: typeof x.raw_content === "string" ? x.raw_content : typeof x.content === "string" ? x.content : "",
    favicon: str(x.favicon, 2048),
  }));
  const units = credits(j);
  const b = await billed(ctx, r, "web_crawl", "credit", units, startedAt, true);
  return { success: true, results, x_bizcity: xTool(b, { op: "search.crawl", tool: "web_crawl", unit: "credit", units, provider: "tavily" }) };
}

/** Một lời gọi search / extract / crawl. Không ném: mọi lỗi thành `{status, body:{error}}`. */
export async function runSearch(op: SearchOp, rawBody: unknown, ctx: CallCtx): Promise<OpResult> {
  let body: Record<string, unknown>;
  try {
    body = objectBody(rawBody);
  } catch (err) {
    return { status: (err as OpsError).status, body: (err as OpsError).body(), headers: {} };
  }
  return runSync(`search.${op}`, ctx, (r) => (op === "extract" ? doExtract(body, ctx, r) : op === "crawl" ? doCrawl(body, ctx, r) : doSearch(body, ctx, r)));
}
