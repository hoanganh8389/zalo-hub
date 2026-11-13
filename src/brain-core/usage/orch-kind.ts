/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B2 (D127-17, Q127-6) — new file.

/**
 * The ORCHESTRATION calls of the cell get their own `call_kind` in the CELL's token ledger (suffix of `ref_request_id`, usage-event.ts usageRequestId):
 *   router   intent layer · tool chooser · clarify card reader (small model inside a chat turn)
 *   plan     the background-job planner
 *   review   the reviewer of a product step / the final delivery
 *   compact  the session compaction (PHASE-0.127 W2)
 *   assemble the final assembly (when it calls a model)
 *   step     a background step turn (its main turn; kept as purpose `scheduled`, no suffix)
 * The Hub's purpose list is FIXED (8 values, usage-event.ts PURPOSES): a kind never reaches the Hub as a purpose — `hubPurposeOf` maps it.
 * Pure: no DB.
 */
export const ORCH_KINDS = ["router", "plan", "review", "compact", "assemble", "step"] as const;
export type OrchKind = (typeof ORCH_KINDS)[number];
/** the kinds that are a side call (suffix on the request id); `step` is the main call of its own turn */
export const ORCH_SIDE_KINDS = ["router", "plan", "review", "compact", "assemble"] as const;
export type OrchSideKind = (typeof ORCH_SIDE_KINDS)[number];

export const isOrchSideKind = (s: string): s is OrchSideKind => (ORCH_SIDE_KINDS as readonly string[]).includes(s);

/** purpose sent to the Hub for a kind: the router runs inside the chat turn (the turn's purpose); every other kind belongs to background work (`scheduled`) */
export function hubPurposeOf(kind: OrchKind, turnPurpose: string): string {
  return kind === "router" ? turnPurpose || "bot_zalo" : "scheduled";
}

/** the orchestration kind of a ledger row from its request id (`zh-<key>-<acc>-<turn>-<step>-<kind>-<seq>`), or null (a main call / another side kind) */
export function orchKindOfRequestId(requestId: string): OrchSideKind | null {
  const m = /^zh-[^-]+-[^-]+-[^-]+-\d+-([a-z0-9_]{1,24})-\d+$/i.exec(requestId);
  return m && isOrchSideKind(m[1]!) ? m[1] : null;
}
