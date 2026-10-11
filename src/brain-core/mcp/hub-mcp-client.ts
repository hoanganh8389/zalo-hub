// @mcp bizcity-mcp-standard@1 cell-client
import { env } from "../../config/env.js";
import { brainLogger } from "../log.js";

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
  | { ok: false; kind: HubMcpFailureKind; status: number; code: string; message: string };

export type HubMcpCallOptions = {
  keyId: number;
  accountId: string;
  /** user_hash of the owner/staff principal (64 hex) - never logged */
  principalHash: string;
  turnId: string;
  /** site ceiling: 5000 read / 8000 write (R-TAA-5 v1.3) */
  timeoutMs: number;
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

export async function postHubMcp(body: JsonRpcRequest, o: HubMcpCallOptions, deps: HubMcpDeps = {}): Promise<HubMcpResult> {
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
    return { ok: false, kind, status: res.status, code, message: str(o2?.message) || str(rpcErr?.message) || `HTTP ${res.status}` };
  }
  if (!o2) return { ok: false, kind: "hub", status: 200, code: "bad_body", message: "Thân trả lời không phải JSON" };
  const rpcErr = obj(o2.error);
  if (rpcErr) {
    const code = str(obj(rpcErr.data)?.mcp_code) || `jsonrpc_${typeof rpcErr.code === "number" ? rpcErr.code : "error"}`;
    log.warn({ method: body.method, kind: "jsonrpc", code }, "MCP trả lỗi JSON-RPC");
    return { ok: false, kind: "jsonrpc", status: 200, code, message: str(rpcErr.message, "Lỗi MCP") };
  }
  const result = obj(o2.result);
  if (!result) return { ok: false, kind: "jsonrpc", status: 200, code: "no_result", message: "Trả lời MCP thiếu result" };
  return { ok: true, result };
}
