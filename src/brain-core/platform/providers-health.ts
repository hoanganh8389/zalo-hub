import { env } from "../../config/env.js";
import { getEffectiveLlmSettings, maskApiKey } from "../../config/runtime-llm-settings.js";
import { getTavilyApiKey, tachDsKeyTimKiem } from "../../config/runtime-tool-settings.js";
import { outboxStats } from "../../hub-sink/outbox-store.js";
import { CELL_VERSION } from "../../wp-surface/errors.js";
import { countSnapshots } from "../entitlement/store.js";
import { mcpHealthBlock } from "../mcp/mcp-health.js";
import { isOpenRouter } from "../llm/tenant-model.js";
import { platformConfigVersion } from "./config-store.js";

/**
 * A8.3 - C-6 `GET /wp/providers/health`: provider nào cell đã cấu hình, có tới được không, độ trễ. Đo `reachable` tối
 * đa 1 lần / 30 s (cache) bằng `GET <openrouter>/models` (không tốn token). Khoá CHỈ trả mask - khoá thật không rời cell.
 */

export const REACHABILITY_CACHE_MS = 30_000;
const PROBE_TIMEOUT_MS = 5_000;

export type ProviderHealth = {
  id: string;
  capabilities: string[];
  configured: boolean;
  reachable: boolean | null;
  latency_ms: number | null;
  last_error: string;
  masked_key: string;
};

let probe: { at: number; reachable: boolean; latency: number | null; error: string } | null = null;

async function probeOpenRouter(baseUrl: string, apiKey: string, deps: { fetch?: typeof fetch; now?: () => number }): Promise<NonNullable<typeof probe>> {
  const now = deps.now ?? Date.now;
  if (probe && now() - probe.at < REACHABILITY_CACHE_MS) return probe;
  const t0 = now();
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(`${baseUrl.replace(/\/+$/, "")}/models`, {
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => {});
    probe = { at: now(), reachable: res.ok, latency: Math.round(now() - t0), error: res.ok ? "" : `http_${res.status}` };
  } catch (err) {
    probe = { at: now(), reachable: false, latency: null, error: err instanceof Error && err.name === "TimeoutError" ? "timeout" : "unreachable" };
  }
  return probe;
}

export async function providersHealth(deps: { fetch?: typeof fetch; now?: () => number } = {}) {
  const llm = getEffectiveLlmSettings();
  const orConfigured = llm.provider === "openai-compatible" && isOpenRouter(llm.baseUrl) && Boolean(llm.apiKey);
  const or: ProviderHealth = {
    id: "openrouter",
    capabilities: ["llm", "image", "music", "video"],
    configured: orConfigured,
    reachable: null,
    latency_ms: null,
    last_error: llm.apiKeyHong ? "api_key_undecryptable" : "",
    masked_key: orConfigured ? maskApiKey(llm.apiKey) : "",
  };
  if (orConfigured) {
    const p = await probeOpenRouter(llm.baseUrl!, llm.apiKey, deps);
    or.reachable = p.reachable;
    or.latency_ms = p.latency;
    or.last_error = p.error;
  }
  const tavilyKeys = tachDsKeyTimKiem(getTavilyApiKey());
  const tavily: ProviderHealth = {
    id: "tavily",
    capabilities: ["search"],
    configured: tavilyKeys.length > 0,
    reachable: null,
    latency_ms: null,
    last_error: "",
    masked_key: tavilyKeys[0] ? maskApiKey(tavilyKeys[0]) : "",
  };
  const ob = await outboxStats();
  return {
    ok: true,
    cell_id: env.CELL_ID,
    version: CELL_VERSION,
    providers: [or, tavily],
    platform_config_version: platformConfigVersion(),
    tenants_with_snapshot: await countSnapshots(),
    outbox_backlog: ob.pending,
    // PHASE-0.88 L3-5 (@mcp bizcity-mcp-standard@1 cell-client): rolling 5-min MCP hop counter, cell-wide, no principal
    mcp: mcpHealthBlock(),
  };
}

/** Chỉ cho test */
export function resetProviderProbe(): void {
  probe = null;
}
