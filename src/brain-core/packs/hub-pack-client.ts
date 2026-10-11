// @axis twin-agent-axis@1 seam SEAM-2
import { env } from "../../config/env.js";
import { brainLogger } from "../log.js";

const log = brainLogger("pack-client");

/**
 * PHASE-0.87 BC-3 - projection-pack@1 client through the Hub relay (same auth as the C-4 knowledge client: Bearer cell
 * secret + `x-bizcity-cell-id`, timeout 10 s). Called ONLY from the sync job, never on the reply path.
 *   list: `GET {HUB}/zalo-hub/packs?key_id&account_id` (ETag / 304)
 *   page: `GET {HUB}/zalo-hub/packs/{kind}?key_id&account_id&cursor&limit` (`full`, `next_cursor`)
 * W2-9 (projection-pack@1.2.0, fixture `taa/packs.principal.json`): both carry `principal=<user_hash>`. The sync always
 * sends it, for the owner too (explicit; a site that ignores it answers for the owner, so a staff list from an old site
 * fails the `owner_user_id_hash` check instead of storing the owner's notebook under a staff hash).
 */

const TIMEOUT_MS = 10_000;
const CONTRACT_RE = /^projection-pack@1\./;

export type PackListEntry = {
  kind: string;
  audience?: string;
  mode?: string;
  version?: string;
  as_of?: string;
  bytes?: number;
  items?: number;
  enabled: boolean;
  reason?: string;
  /** BC-15 (D-TAA-7): "person" ⇒ items are this principal's own slice (CRM lead/agent); absent/"shop" ⇒ shared copy */
  scope?: "person" | "shop";
};
export type PackList = { account_id: string; owner_user_id_hash: string; packs: PackListEntry[]; etag: string };
export type PackPage = { kind: string; version: string; as_of: string; full: boolean; next_cursor: string | null; items: unknown[] };

export type PackClientResult<T> = { ok: true; status: 200; body: T } | { ok: true; status: 304 } | { ok: false; status: number; code: string };

export type PackClientDeps = { fetch?: typeof fetch };

const base = () => env.HUB_BASE_URL.replace(/\/+$/, "");
const headers = (extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${env.CELL_SECRET}`,
  "x-bizcity-cell-id": env.CELL_ID,
  accept: "application/json",
  ...extra,
});

async function call<T>(url: string, init: RequestInit, deps: PackClientDeps, parse: (b: unknown) => T | null): Promise<PackClientResult<T>> {
  let res: Response;
  try {
    res = await (deps.fetch ?? globalThis.fetch)(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Gọi Hub packs lỗi mạng");
    return { ok: false, status: 0, code: "hub_unreachable" };
  }
  if (res.status === 304) return { ok: true, status: 304 };
  const raw = (await res.json().catch(() => null)) as unknown;
  const body = res.status === 200 ? parse(raw) : null;
  if (!body) {
    const code = raw && typeof raw === "object" && typeof (raw as { code?: unknown }).code === "string" ? (raw as { code: string }).code : `http_${res.status}`;
    return { ok: false, status: res.status, code };
  }
  return { ok: true, status: 200, body };
}

function obj(b: unknown): Record<string, unknown> | null {
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
}

export function parsePackList(b: unknown): PackList | null {
  const o = obj(b);
  if (!o || typeof o.contract !== "string" || !CONTRACT_RE.test(o.contract) || !Array.isArray(o.packs)) return null;
  const packs: PackListEntry[] = [];
  for (const p of o.packs) {
    const e = obj(p);
    if (!e || typeof e.kind !== "string") continue;
    packs.push({
      kind: e.kind,
      audience: typeof e.audience === "string" ? e.audience : undefined,
      mode: typeof e.mode === "string" ? e.mode : undefined,
      version: typeof e.version === "string" ? e.version : undefined,
      as_of: typeof e.as_of === "string" ? e.as_of : undefined,
      bytes: typeof e.bytes === "number" ? e.bytes : undefined,
      items: typeof e.items === "number" ? e.items : undefined,
      enabled: e.enabled === true,
      reason: typeof e.reason === "string" ? e.reason : undefined,
      scope: e.scope === "person" ? "person" : e.scope === "shop" ? "shop" : undefined,
    });
  }
  return {
    account_id: String(o.account_id ?? ""),
    owner_user_id_hash: typeof o.owner_user_id_hash === "string" ? o.owner_user_id_hash.toLowerCase() : "",
    packs,
    etag: typeof o.etag === "string" ? o.etag : "",
  };
}

export function parsePackPage(b: unknown): PackPage | null {
  const o = obj(b);
  if (!o || typeof o.contract !== "string" || !CONTRACT_RE.test(o.contract) || typeof o.kind !== "string" || !Array.isArray(o.items)) return null;
  return {
    kind: o.kind,
    version: typeof o.version === "string" ? o.version : "",
    as_of: typeof o.as_of === "string" ? o.as_of : "",
    full: o.full === true,
    next_cursor: typeof o.next_cursor === "string" && o.next_cursor !== "" ? o.next_cursor : null,
    items: o.items,
  };
}

export function listPacksRemote(keyId: number, accountId: string, etag = "", deps: PackClientDeps = {}, principal = ""): Promise<PackClientResult<PackList>> {
  const q = new URLSearchParams({ key_id: String(keyId), account_id: accountId });
  if (principal) q.set("principal", principal);
  return call(`${base()}/zalo-hub/packs?${q}`, { method: "GET", headers: headers(etag ? { "if-none-match": etag } : {}) }, deps, parsePackList);
}

export function fetchPackPage(
  keyId: number,
  accountId: string,
  kind: string,
  cursor: string,
  deps: PackClientDeps = {},
  limit = 200,
  principal = "",
): Promise<PackClientResult<PackPage>> {
  const q = new URLSearchParams({ key_id: String(keyId), account_id: accountId });
  if (principal) q.set("principal", principal);
  q.set("limit", String(Math.min(200, Math.max(1, limit))));
  if (cursor) q.set("cursor", cursor);
  return call(`${base()}/zalo-hub/packs/${encodeURIComponent(kind)}?${q}`, { method: "GET", headers: headers() }, deps, parsePackPage);
}
