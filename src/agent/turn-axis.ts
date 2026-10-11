// @axis twin-agent-axis@1 block owner_agent
import type { AgentMode } from "../config/owner-agent-block.js";
import type { SiteToolDescriptor } from "../brain-core/mcp/site-tools.js";
import type { TurnBlock, TurnRole, TurnSurface } from "./turn-role.js";

/**
 * PHASE-0.87 - the axis facts of ONE turn, built by the surface adapter (Zalo: `message-turn-processor.ts` from
 * `resolveTurnRole`) and handed to `runAgentTurn`, which only uses them to pick blocks: owner overlay + owner tools
 * of the allowed modes. The same object collects the evidence the adapter writes into the trace and turn-complete
 * (`packsRead`, `captured`). Never contains a raw UID; `userHash` never reaches the model or a log line.
 */
export type TurnAxis = {
  surface: TurnSurface;
  role: TurnRole;
  modes: AgentMode[];
  blocks: TurnBlock[];
  /** principal of an owner turn ("" for customer) */
  userHash: string;
  traceId: string;
  tenantId: number;
  accountId: string;
  capture: { files: boolean; remember: boolean };
  /** set by BC-13 when files of this batch were queued for the notebook - told to the model as one line */
  captureNote?: string;
  /** message the turn answers (anchors idempotency of `notebook_remember`) */
  anchorMsgId: string;
  /** collectors (mutated by tools during the turn) */
  packsRead: { kind: string; version: string; as_of: string }[];
  captured: number;
  rememberCalls: number;
  /**
   * PHASE-0.88 L1-1 (@mcp bizcity-mcp-standard@1 cell-client): the site's MCP tools this principal may use, listed once
   * at the start of an owner/staff turn (`attachSiteTools`). Absent/empty ⇒ no dynamic tool, canonical tools use packs.
   * Never set on a customer turn.
   */
  siteTools?: SiteToolDescriptor[];
  /** PHASE-0.88: one row per MCP tools/call of the turn (canonical tool name) - trace `mcp_calls`, never args/body */
  mcpCalls?: McpCallTrace[];
};

export type McpCallTrace = { tool: string; ms: number; ok: boolean; degraded: boolean };

/** PHASE-0.88: record one MCP call (or its pack fallback) in the turn evidence */
export function recordMcpCall(axis: TurnAxis | undefined, c: McpCallTrace): void {
  if (!axis) return;
  (axis.mcpCalls ??= []).push(c);
}

/** The part of the axis the tool filter needs (no collectors, no principal) */
export type ToolAxisScope = Pick<TurnAxis, "role" | "modes" | "capture"> & Partial<Pick<TurnAxis, "siteTools">>;

export function recordPackRead(axis: TurnAxis | undefined, p: { kind: string; version: string; as_of: string }): void {
  if (!axis) return;
  if (!axis.packsRead.some((x) => x.kind === p.kind && x.version === p.version)) axis.packsRead.push(p);
}
