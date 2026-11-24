// @axis twin-agent-axis@1 seam SEAM-3
import { randomUUID } from "node:crypto";
import { drainOutbox, hubSinkEnabled } from "../hub-sink/hub-sink.js";
import type { TwinAgentTurnCompleteEvent } from "../hub-sink/events.js";
import { enqueueOutboxOnce } from "../hub-sink/outbox-store.js";
import { createLogger } from "../shared/logger.js";
import type { StepTrace } from "./agent-step-trace.js";
import type { TurnAxis } from "./turn-axis.js";

const log = createLogger("turn-complete");

/**
 * PHASE-0.87 BC-9 (Zalo) - write-back `twin-agent-turn-complete@1.0.0` per turn (twin-agent-turn@1 §3, fixture
 * `taa/turn-complete.json`). Outbox → `POST {HUB}/zalo-hub/turn-complete`, same retry policy as `bot_reply` (48 h,
 * 4xx dead-letter). `bot_reply` stays as is for the CRM. Idempotency `taa:<key_id>:<surface>:<trace_id>`: the outbox
 * holds one row per key, so a replay of the same turn never duplicates.
 */

export function turnCompleteKey(keyId: number, surface: string, traceId: string): string {
  return `taa:${keyId}:${surface}:${traceId}`;
}

/** Stable trace id of a Zalo turn: the cell id + agent_turns id (no user data) */
export function zaloTraceId(cellId: string, turnId: number): string {
  return `${cellId || "cell"}-t${turnId}`;
}

export function toolsOfTrace(trace: readonly StepTrace[]): { tool: string; ok: boolean; ms: number }[] {
  const out: { tool: string; ok: boolean; ms: number }[] = [];
  for (const s of trace) {
    for (const r of s.toolResults) out.push({ tool: r.name, ok: r.hong !== true, ms: 0 });
    for (const e of s.toolErrors) out.push({ tool: e.name, ok: false, ms: 0 });
  }
  return out;
}

export type TurnCompleteInput = {
  axis: TurnAxis;
  answer: string;
  finishReason: TwinAgentTurnCompleteEvent["finish_reason"];
  model: string;
  tokens: { prompt: number; completion: number };
  trace: readonly StepTrace[];
  spans: Record<string, number>;
  /** BC-9 web: WordPress user of a TwinChat / Twin GPT turn (0 on Zalo) */
  wpUserId?: number;
  /** [2026-10-12 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B13: Cell Chat */
  via?: "cell_chat" | "zalo";
  /** [2026-10-13 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B1: TwinChat session, cell thread kind, files made (`cell-output@1`) ⇒ contract 1.2.0 */
  session?: { sessionId: string; threadKind: NonNullable<TwinAgentTurnCompleteEvent["thread_kind"]>; files: NonNullable<TwinAgentTurnCompleteEvent["files"]> };
  /** PHASE-0.87: reasoning level that really ran (web turns that picked a level) */
  reasoningEffort?: string;
  /** PHASE-0.87: present only when the user's picked level was lowered (code of the effort_limited frame) */
  reasoningLimit?: { code: string; requested: string; effective: string };
};

export function buildTurnCompleteEvent(i: TurnCompleteInput): TwinAgentTurnCompleteEvent {
  const a = i.axis;
  // W2-10: lượt nhân sự ⇒ 1.1.0 + user_hash của người đó; lượt chủ/khách giữ nguyên byte 1.0.0 (không user_hash)
  const staff = a.role === "staff" && a.userHash !== "";
  return {
    event: "twin_agent_turn_complete",
    contract: i.session ? "twin-agent-turn-complete@1.2.0" : staff ? "twin-agent-turn-complete@1.1.0" : "twin-agent-turn-complete@1.0.0",
    idempotency_key: turnCompleteKey(a.tenantId, a.surface, a.traceId),
    trace_id: a.traceId,
    surface: a.surface,
    account_id: a.accountId,
    wp_user_id: i.wpUserId ?? 0,
    ...(i.via ? { via: i.via } : {}),
    ...(i.session ? { session_id: i.session.sessionId, thread_kind: i.session.threadKind, files: i.session.files.map((f) => ({ ...f })) } : {}),
    ...(i.reasoningEffort ? { reasoning_effort: i.reasoningEffort } : {}),
    ...(i.reasoningLimit ? { reasoning_limit: i.reasoningLimit } : {}),
    role: a.role,
    ...(staff ? { user_hash: a.userHash } : {}),
    modes: [...a.modes],
    blocks: [...a.blocks],
    answer_md: i.answer,
    finish_reason: i.finishReason,
    model: i.model,
    tokens: i.tokens,
    tools: toolsOfTrace(i.trace),
    packs_read: [...a.packsRead],
    // PHASE-0.88 (additive): MCP calls of an owner/staff turn; absent when none (payload bytes of older turns unchanged)
    ...(a.mcpCalls?.length ? { mcp_calls: a.mcpCalls.map((c) => ({ ...c })) } : {}),
    captured: a.captured,
    spans: i.spans,
    // Event id random but written ONCE (outbox dedupes on idempotency_key) - the site dedupes on both
    events: [{ event_uuid: randomUUID(), event_type: "assistant_message", payload: { chars: i.answer.length } }],
  };
}

/** Queue it. Never throws (the reply is already out); returns true when a row was written now. */
export async function emitTurnComplete(i: TurnCompleteInput): Promise<boolean> {
  if (!hubSinkEnabled() || i.axis.tenantId <= 0) return false;
  try {
    const id = await enqueueOutboxOnce(i.axis.tenantId, i.axis.accountId, buildTurnCompleteEvent(i));
    if (id !== null) void drainOutbox();
    return id !== null;
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err) }, "Không ghi được turn-complete vào outbox");
    return false;
  }
}
