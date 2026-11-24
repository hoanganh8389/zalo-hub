// @mcp bizcity-mcp-standard@1 cell-client

/**
 * PHASE-0.88 L3-5 (fixture `mcp/capabilities.manifest.json` `health_block`) - the `mcp` block of C-6
 * `GET /wp/providers/health`: a rolling 5-minute counter of the cell's MCP hops, fed by `postHubMcp` (every
 * tools/list + tools/call, all numbers of the cell), plus the number of timed-out writes still waiting for a late
 * answer (`mcp-late-write.ts`).
 *
 * In-memory on purpose (owner rule: no new table): a restart resets the window, which is what a 5-minute health view
 * means anyway. Only outcome + error code are kept - never the principal, the body, the tool arguments or a token.
 *
 * failure = the pipe did not bring a JSON-RPC result back (Hub refusal, site transport refusal, JSON-RPC error, timeout,
 * network). A tool that RAN and answered `isError` (e.g. MCP_WRITE_IN_PROGRESS, MCP_CONFIRM_INVALID) is a call, not a
 * failure of MCP.
 */

export const MCP_HEALTH_WINDOW_MS = 5 * 60_000;
/** Upper bound of kept events (≈ 120 req/min/key × a few numbers); older events drop first */
export const MCP_HEALTH_MAX_EVENTS = 5_000;

// [2026-10-08 07:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — mỗi hop mang (key, số) để trang Client & MCP đếm lỗi THEO SỐ (trước đây chỉ toàn cell). Không principal, không nội dung.
type McpEvent = { at: number; ok: boolean; timeout: boolean; key?: string; code?: string };

const events: McpEvent[] = [];
let lastErrorCode: string | null = null;
let pendingLateWrites = 0;

function prune(now: number): void {
  const cut = now - MCP_HEALTH_WINDOW_MS;
  let i = 0;
  while (i < events.length && events[i]!.at < cut) i++;
  if (i > 0) events.splice(0, i);
  if (events.length > MCP_HEALTH_MAX_EVENTS) events.splice(0, events.length - MCP_HEALTH_MAX_EVENTS);
}

/** One MCP hop finished. `code` only on failure (stable code, e.g. site_timeout / rate_limited) */
export function noteMcpHop(o: { ok: boolean; timeout?: boolean; code?: string; keyId?: number; accountId?: string }, now = Date.now()): void {
  const key = o.keyId && o.accountId ? `${o.keyId}|${o.accountId}` : undefined;
  events.push({ at: now, ok: o.ok, timeout: !o.ok && o.timeout === true, ...(key ? { key } : {}), ...(!o.ok ? { code: (o.code ?? "").slice(0, 64) || "unknown" } : {}) });
  if (!o.ok) lastErrorCode = (o.code ?? "").slice(0, 64) || "unknown";
  prune(now);
}

/** Set by the late-write queue whenever its size changes */
export function notePendingLateWrites(n: number): void {
  pendingLateWrites = Math.max(0, Math.floor(n));
}

export type McpHealthBlock = {
  calls_5m: number;
  failures_5m: number;
  timeouts_5m: number;
  last_error_code: string | null;
  pending_late_writes: number;
};

export function mcpHealthBlock(now = Date.now()): McpHealthBlock {
  prune(now);
  let failures = 0;
  let timeouts = 0;
  for (const e of events) {
    if (!e.ok) failures++;
    if (e.timeout) timeouts++;
  }
  return { calls_5m: events.length, failures_5m: failures, timeouts_5m: timeouts, last_error_code: lastErrorCode, pending_late_writes: pendingLateWrites };
}

/** [2026-10-08 07:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — cùng khối nhưng chỉ các hop của MỘT số (key, account) trong 5 phút */
export function mcpHealthOf(keyId: number, accountId: string, now = Date.now()): Omit<McpHealthBlock, "pending_late_writes"> {
  prune(now);
  const key = `${keyId}|${accountId}`;
  let calls = 0;
  let failures = 0;
  let timeouts = 0;
  let last: string | null = null;
  for (const e of events) {
    if (e.key !== key) continue;
    calls++;
    if (!e.ok) {
      failures++;
      last = e.code ?? "unknown";
    }
    if (e.timeout) timeouts++;
  }
  return { calls_5m: calls, failures_5m: failures, timeouts_5m: timeouts, last_error_code: last };
}

export function resetMcpHealthForTest(): void {
  events.length = 0;
  lastErrorCode = null;
  pendingLateWrites = 0;
}
