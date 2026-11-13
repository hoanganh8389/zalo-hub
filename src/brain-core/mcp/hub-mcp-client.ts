// @mcp bizcity-mcp-standard@1 cell-client
import { env } from "../../config/env.js";
import { brainLogger } from "../log.js";
import { noteMcpHop } from "./mcp-health.js";
import { bizcityValidGuestHash } from "./guest-hash.js";

const log = brainLogger("mcp-client");

/**
 * PHASE-0.88 L1-1 (bizcity-mcp-bridge@1.0.0, fixtures `contracts/fixtures/mcp/bridge.*.json`) - the cell's ONE MCP hop:
 * `POST {HUB}/zalo-hub/mcp?key_id&account_id` with the same cell auth as the pack client (Bearer CELL_SECRET +
 * `x-bizcity-cell-id`) plus the delegation headers `X-BizCity-Principal` (user_hash of the owner/staff of the turn),
 * `X-BizCity-Turn-Id`, `X-BizCity-Timeout-Ms`. Body = one JSON-RPC 2.0 object, forwarded unchanged by the Hub to the
 * site's `core/mcp`. Stateless (Q88-6: no MCP session). Called ONLY on owner/staff turns (R-TAA-5 v1.3): a customer turn
 * never reaches this module.
 *
 * Never logs the body, the principal or a confirm token - only kind/status/code.
 */

/** Grace over the site ceiling so the Hub's 504 (ceiling + 1000 ms) arrives before our own abort */
export const HUB_GRACE_MS = 1_500;

export type JsonRpcRequest = { jsonrpc: "2.0"; id: number | string; method: string; params?: Record<string, unknown> };

export type HubMcpFailureKind = "hub" | "site" | "timeout" | "network" | "jsonrpc";

export type HubMcpResult =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; kind: HubMcpFailureKind; status: number; code: string; message: string; /** R-ERROR-UX hint of the Hub/site refusal (data.hint), when given */ hint?: string };

export type HubMcpCallOptions = {
  keyId: number;
  accountId: string;
  /** user_hash of the owner/staff principal (64 hex) - never logged */
  principalHash: string;
  turnId: string;
  /** site ceiling: 5000 read / 8000 write (R-TAA-5 v1.3) */
  timeoutMs: number;
  // [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — user_hash 64 hex của KHÁCH đang nhắn (R-APA-8). Chỉ gửi khi principal = guru:public; never logged
  guestHash?: string;
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-1 — "<platform>:<page id>" of a chat-channel customer turn (header x-bizcity-channel): the site picks the Guru of THAT page. Only with guru:public */
  channel?: string;
  /** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b — platform uid (digits) of the channel customer (header x-bizcity-customer); only with a valid `channel` and principal guru:public */
  customer?: string;
};

export type HubMcpDeps = { fetch?: typeof fetch };

/** Test seam: the tool path has no deps parameter, tests swap the transport here */
let fetchOverride: typeof fetch | null = null;
export function setHubMcpFetchForTest(f: typeof fetch | null): void {
  fetchOverride = f;
}

/** The cell can speak MCP at all (cell secret configured). The caller still checks the turn is owner/staff. */
export function hubMcpConfigured(): boolean {
  return env.CELL_SECRET !== "" || fetchOverride !== null;
}

const base = () => env.HUB_BASE_URL.replace(/\/+$/, "");

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);

/**
 * [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — header `x-bizcity-guest-hash` (THUẦN): chỉ lượt KHÁCH (principal `guru:public`) và chỉ đúng 64 hex.
 * Lượt chủ/nhân sự không bao giờ mang header này (principal của họ đã là user_hash).
 */
export function bizcityGuestHashHeader(o: Pick<HubMcpCallOptions, "principalHash" | "guestHash">): Record<string, string> {
  if (o.principalHash !== "guru:public") return {};
  const h = bizcityValidGuestHash(o.guestHash);
  return h ? { "x-bizcity-guest-hash": h } : {};
}

/** [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-1 — header `x-bizcity-channel`: only a customer turn (guru:public) and only the exact shape the Hub accepts */
export const BIZCITY_CHANNEL_RE = /^[a-z_]{2,24}:[0-9]{5,30}$/;
export function bizcityChannelHeader(o: Pick<HubMcpCallOptions, "principalHash" | "channel">): Record<string, string> {
  if (o.principalHash !== "guru:public" || !o.channel || !BIZCITY_CHANNEL_RE.test(o.channel)) return {};
  return { "x-bizcity-channel": o.channel };
}

export function bizcityCustomerHeader(o: Pick<HubMcpCallOptions, "principalHash" | "channel" | "customer">): Record<string, string> {
  if (Object.keys(bizcityChannelHeader(o)).length === 0 || !o.customer || !/^[0-9]{5,30}$/.test(o.customer)) return {};
  return { "x-bizcity-customer": o.customer };
}

/** One hop, counted in the L3-5 health window (outcome + code only) */
export async function postHubMcp(body: JsonRpcRequest, o: HubMcpCallOptions, deps: HubMcpDeps = {}): Promise<HubMcpResult> {
  const r = await postHubMcpOnce(body, o, deps);
  noteMcpHop(r.ok ? { ok: true, keyId: o.keyId, accountId: o.accountId } : { ok: false, timeout: r.kind === "timeout", code: r.code, keyId: o.keyId, accountId: o.accountId }); // [2026-10-08 07:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11
  return r;
}

async function postHubMcpOnce(body: JsonRpcRequest, o: HubMcpCallOptions, deps: HubMcpDeps): Promise<HubMcpResult> {
  const q = new URLSearchParams({ key_id: String(o.keyId), account_id: o.accountId });
  const url = `${base()}/zalo-hub/mcp?${q}`;
  const timeout = Math.max(1000, Math.min(8000, Math.round(o.timeoutMs)));
  let res: Response;
  try {
    res = await (deps.fetch ?? fetchOverride ?? globalThis.fetch)(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.CELL_SECRET}`,
        "x-bizcity-cell-id": env.CELL_ID,
        "content-type": "application/json",
        accept: "application/json",
        "x-bizcity-principal": o.principalHash,
        "x-bizcity-turn-id": o.turnId,
        "x-bizcity-timeout-ms": String(timeout),
        ...bizcityGuestHashHeader(o),
        ...bizcityChannelHeader(o),
        ...bizcityCustomerHeader(o),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout + HUB_GRACE_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    const kind: HubMcpFailureKind = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
    log.warn({ method: body.method, kind }, "Gọi Hub MCP không thành");
    return { ok: false, kind, status: 0, code: kind === "timeout" ? "cell_timeout" : "hub_unreachable", message: kind === "timeout" ? "Hết thời gian chờ website" : "Không kết nối được Hub" };
  }
  const raw = (await res.json().catch(() => null)) as unknown;
  const o2 = obj(raw);
  if (res.status !== 200) {
    // Hub refusal: R-ERROR-UX body {ok:false, code, message}; site transport refusal: JSON-RPC error {code:-32000, data:{mcp_code}}
    const rpcErr = obj(o2?.error);
    const siteCode = str(obj(rpcErr?.data)?.mcp_code);
    const kind: HubMcpFailureKind = siteCode ? "site" : res.status === 504 ? "timeout" : "hub";
    const code = siteCode || str(o2?.code) || `http_${res.status}`;
    log.warn({ method: body.method, kind, status: res.status, code }, "Hub MCP từ chối");
    const hint = str(obj(rpcErr?.data)?.hint) || str(o2?.hint);
    return { ok: false, kind, status: res.status, code, message: str(o2?.message) || str(rpcErr?.message) || `HTTP ${res.status}`, ...(hint ? { hint } : {}) };
  }
  if (!o2) return { ok: false, kind: "hub", status: 200, code: "bad_body", message: "Thân trả lời không phải JSON" };
  const rpcErr = obj(o2.error);
  if (rpcErr) {
    const code = str(obj(rpcErr.data)?.mcp_code) || `jsonrpc_${typeof rpcErr.code === "number" ? rpcErr.code : "error"}`;
    log.warn({ method: body.method, kind: "jsonrpc", code }, "MCP trả lỗi JSON-RPC");
    const hint = str(obj(rpcErr.data)?.hint);
    return { ok: false, kind: "jsonrpc", status: 200, code, message: str(rpcErr.message, "Lỗi MCP"), ...(hint ? { hint } : {}) };
  }
  const result = obj(o2.result);
  if (!result) return { ok: false, kind: "jsonrpc", status: 200, code: "no_result", message: "Trả lời MCP thiếu result" };
  return { ok: true, result };
}
