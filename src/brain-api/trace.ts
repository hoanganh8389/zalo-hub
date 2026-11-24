/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:36 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 — one `brain_api` line per call (doc 20 §5, D131-9): a structured log line ALWAYS, and the
// entry kept per turn id so the step runner can put it into `link-trace@1.brain_api[]` (quest-runner) and a chat turn into its meta. Never the query text
// beyond 80 chars, never a row body (R-JN-11) — codes and counts only.
import { createLogger } from "../shared/logger.js";
import type { BrainApiTraceEntry } from "./types.js";

const log = createLogger("brain-api");

const MAX_TURNS = 400;
const MAX_PER_TURN = 40;
const byTurn = new Map<string, BrainApiTraceEntry[]>();

/** `q` for the log: at most 80 chars, phone-like digit runs and 64-hex hashes masked */
export function traceQuery(q: string | undefined): string | undefined {
  if (!q) return undefined;
  const s = q.replace(/\b[0-9a-f]{64}\b/gi, "#").replace(/(?:\d[\s.-]?){9,}/g, "#");
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

/** [2026-10-24 01:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — an error code as stored: lower-case letters, digits, `_` `.` only, ≤ 40; anything else ⇒ dropped */
export function traceCode(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const c = code.trim().toLowerCase();
  return /^[a-z0-9_.]{1,40}$/.test(c) ? c : undefined;
}

export function noteBrainApi(turnId: string, e: BrainApiTraceEntry, extra: { q?: string; code?: string } = {}): void {
  try {
    log.info({ event: "brain_api", fn: e.fn, tool: e.tool, ms: e.ms, rows: e.rows ?? null, source: e.source ?? null, door: e.door, gate: e.gate ?? null, code: extra.code ?? null, q: traceQuery(extra.q) ?? null }, "Brain API");
    let arr = byTurn.get(turnId);
    if (!arr) {
      if (byTurn.size >= MAX_TURNS) {
        const first = byTurn.keys().next().value;
        if (first !== undefined) byTurn.delete(first);
      }
      arr = [];
      byTurn.set(turnId, arr);
    }
    // [2026-10-24 01:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 — keep the error CODE on the entry (never a message) for the 7-day sheet on /tools
    const code = traceCode(extra.code);
    if (arr.length < MAX_PER_TURN) arr.push(code ? { ...e, code } : e);
  } catch {
    /* a trace never breaks a call */
  }
}

/** The entries of one turn (step turn / chat turn), removed from memory — [] when none */
export function drainBrainApiTrace(turnId: string): BrainApiTraceEntry[] {
  const arr = byTurn.get(turnId) ?? [];
  byTurn.delete(turnId);
  return arr;
}

/** read without removing (dashboards, tests) */
export function peekBrainApiTrace(turnId: string): readonly BrainApiTraceEntry[] {
  return byTurn.get(turnId) ?? [];
}

export function resetBrainApiTraceForTest(): void {
  byTurn.clear();
}
