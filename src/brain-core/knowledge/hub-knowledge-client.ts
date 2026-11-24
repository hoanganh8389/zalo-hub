import { env } from "../../config/env.js";
import { brainLogger } from "../log.js";
import type { KnowledgeChunk } from "./store.js";

const log = brainLogger("knowledge-client");

/**
 * A6.2 - client C-4 qua Hub relay (Hub không lưu thân trả lời). Bearer cell secret + `X-BizCity-Cell-Id`, timeout 10 s.
 * CHỈ gọi từ job đồng bộ (sync.ts), không bao giờ trên đường trả lời.
 */

export const GURU_CONTEXT_12 = "bizcity-guru-context/1.2";
const TIMEOUT_MS = 10_000;

export type NotebookInfo = { notebook_id: number; title: string; version: string; chunk_count: number; bytes: number; updated_at: string };
export type NotebookList = { guru_ref: string; scope: { knowledge?: string; notebook_ids?: number[] }; notebooks: NotebookInfo[]; etag: string };
export type ChunkPage = { notebook_id: number; version: string; chunks: KnowledgeChunk[]; deleted_chunk_ids: string[]; full: boolean; next_cursor: string };

export type ClientResult<T> = { ok: true; status: number; body: T } | { ok: true; status: 304 } | { ok: false; status: number; code: string };

type Deps = { fetch?: typeof fetch };

// [2026-10-28 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — the Hub route is guru:<n> (WordPress matches the raw path): keep the colon of a validated ref, never %3A
const refPath = (ref: string): string => encodeURIComponent(ref).replace(/%3A/gi, ":");

function base(): string {
  return env.HUB_BASE_URL.replace(/\/+$/, "");
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${env.CELL_SECRET}`, "x-bizcity-cell-id": env.CELL_ID, accept: "application/json", ...extra };
}

async function call<T>(url: string, init: RequestInit, deps: Deps, isValid: (b: unknown) => b is T): Promise<ClientResult<T>> {
  let res: Response;
  try {
    res = await (deps.fetch ?? globalThis.fetch)(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gọi Hub knowledge lỗi mạng");
    return { ok: false, status: 0, code: "hub_unreachable" };
  }
  if (res.status === 304) return { ok: true, status: 304 };
  const body = (await res.json().catch(() => null)) as unknown;
  if (res.status !== 200 || !isValid(body)) {
    const code = body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string" ? (body as { code: string }).code : `http_${res.status}`;
    return { ok: false, status: res.status, code };
  }
  return { ok: true, status: 200, body };
}

const isContract = (b: unknown): b is { contract: string } =>
  Boolean(b) && typeof b === "object" && typeof (b as { contract?: unknown }).contract === "string" && /^bizcity-guru-context\/1\./.test((b as { contract: string }).contract);

function isList(b: unknown): b is NotebookList {
  return isContract(b) && Array.isArray((b as { notebooks?: unknown }).notebooks);
}

function isPage(b: unknown): b is ChunkPage {
  return isContract(b) && Array.isArray((b as { chunks?: unknown }).chunks);
}

/** `GET <HUB>/zalo-hub/guru/{ref}/knowledge?key_id&account_id` (ETag/304) */
export function listNotebooks(keyId: number, accountId: string, ref: string, etag = "", deps: Deps = {}): Promise<ClientResult<NotebookList>> {
  const q = new URLSearchParams({ key_id: String(keyId), account_id: accountId });
  return call(`${base()}/zalo-hub/guru/${refPath(ref)}/knowledge?${q}`, { method: "GET", headers: headers(etag ? { "if-none-match": etag } : {}) }, deps, isList);
}

/** `GET …/knowledge/{notebook_id}?key_id&account_id&since&cursor&limit` (limit ≤ 200) */
export async function fetchChunks(
  keyId: number,
  accountId: string,
  ref: string,
  notebookId: number,
  since: string,
  cursor: string,
  deps: Deps = {},
  limit = 200,
): Promise<ClientResult<ChunkPage>> {
  const q = new URLSearchParams({ key_id: String(keyId), account_id: accountId, since, cursor, limit: String(Math.min(200, Math.max(1, limit))) });
  const r = await call(`${base()}/zalo-hub/guru/${refPath(ref)}/knowledge/${notebookId}?${q}`, { method: "GET", headers: headers() }, deps, isPage);
  if (r.ok && r.status === 200) {
    const b = r.body;
    return {
      ok: true,
      status: 200,
      body: {
        notebook_id: Number(b.notebook_id),
        version: String(b.version ?? ""),
        chunks: b.chunks
          .filter((c) => c && typeof c.chunk_id === "string" && typeof c.text === "string")
          .map((c) => ({
            chunk_id: String(c.chunk_id).slice(0, 64),
            source_id: Number(c.source_id) || 0,
            source_title: String(c.source_title ?? ""),
            text: String(c.text).slice(0, 4000),
            hash: String(c.hash ?? ""),
            updated_at: String(c.updated_at ?? ""),
          })),
        deleted_chunk_ids: Array.isArray(b.deleted_chunk_ids) ? b.deleted_chunk_ids.map(String) : [],
        full: b.full === true,
        next_cursor: typeof b.next_cursor === "string" ? b.next_cursor : "",
      },
    };
  }
  return r;
}
