import { getDb } from "../../db/index.js";
import { brainLogger } from "../log.js";

const log = brainLogger("trace");

/**
 * A4.2 (C-7, R-BC-9/R-BC-10) - trace nguồn của một lượt, lưu `agent_turns.meta` (JSON). CHỈ nguồn, số đếm, phiên bản,
 * thời gian - không bao giờ văn bản prompt/instruction/chunk. Đọc lại ở `/wp/brain/traces/:turn`.
 */

export type GuruSource = "profile" | "bundle" | "cell_default" | "none";
export type ContextFetched = "prefetch" | "late" | "none";
export type TraceReplyKind = "agent" | "fallback_error" | "silent";

export type TurnMeta = {
  reply_kind?: TraceReplyKind;
  /** `ai_denied:*` / `circuit_open` / `mode_manual`… khi lượt im lặng */
  denied?: string;
  guru?: { source: GuruSource; ref: string; etag: string; instruction_chars: number };
  context?: { blocks: number; contact: boolean; fetched: ContextFetched; wait_ms: number };
  knowledge?: { hits: number; notebooks: Record<string, string>; retrieve_ms: number };
  llm?: { provider: string; model: string; purpose: string; cost_usd: number | null; http: number | null; source?: string; reasoning_effort?: string };
  spans?: Record<string, number>;
  // ── PHASE-0.87 BC-12 (R-TAA-11): bằng chứng trục - không bao giờ có UID/user_hash/nội dung ──
  axis?: "twin-agent-axis@1";
  surface?: "zalo_personal" | "twinchat" | "gpt";
  role?: "owner" | "staff" | "customer";
  modes?: string[];
  blocks?: string[];
  packs_read?: { kind: string; version: string; as_of: string }[];
  /** số item owner-capture đã ghi outbox trong lượt (file + ghi nhớ) */
  captured?: number;
  trace_id?: string;
  /** PHASE-0.88 (@mcp bizcity-mcp-standard@1): one row per site MCP call - canonical tool name, ms, ok, degraded (pack fallback) */
  mcp_calls?: { tool: string; ms: number; ok: boolean; degraded: boolean }[];
};

export type AxisTraceView = Pick<TurnMeta, "axis" | "surface" | "role" | "modes" | "blocks" | "packs_read" | "captured" | "trace_id" | "mcp_calls">;

/** Trích phần bằng chứng trục cho danh sách trace (lượt cũ trước PHASE-0.87 ⇒ object rỗng) */
export function axisOfMeta(meta: TurnMeta | null): AxisTraceView {
  if (!meta?.axis) return {};
  return {
    axis: meta.axis,
    surface: meta.surface,
    role: meta.role,
    modes: meta.modes ?? [],
    blocks: meta.blocks ?? [],
    packs_read: meta.packs_read ?? [],
    captured: meta.captured ?? 0,
    trace_id: meta.trace_id,
    // PHASE-0.88: only when the turn called the site over MCP (older turns keep their exact shape)
    ...(meta.mcp_calls?.length ? { mcp_calls: meta.mcp_calls } : {}),
  };
}

/** Ánh xạ `AgentReplyKind` của agent-loop sang `reply_kind` của C-7 */
export function traceReplyKind(kind: string | undefined): TraceReplyKind {
  return kind === "agent" ? "agent" : kind ? "fallback_error" : "silent";
}

export async function saveTurnMeta(turnId: number, meta: TurnMeta): Promise<void> {
  try {
    await getDb().run("UPDATE agent_turns SET meta = ? WHERE id = ?", [JSON.stringify(meta), turnId]);
  } catch (err) {
    // Trace là phụ: lỗi ghi không được làm hỏng lượt đã trả lời
    log.warn({ turnId, err: err instanceof Error ? err.message : String(err) }, "Không ghi được trace meta của lượt");
  }
}

export async function getTurnMeta(turnId: number): Promise<TurnMeta | null> {
  const row = await getDb().get<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE id = ?", [turnId]);
  if (!row?.meta) return null;
  try {
    return JSON.parse(row.meta) as TurnMeta;
  } catch {
    return null;
  }
}
