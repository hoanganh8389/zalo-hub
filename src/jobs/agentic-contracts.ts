/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B1 (R-AGENTIC-CELL AC-10, D127-16) — new file.
import { z } from "zod";

/**
 * R-AGENTIC-CELL — the pure contracts of the cell as an Orchestrator (docs/rules/PHASE-0-RULE-AGENTIC-CELL.md, PHASE-0.127 doc 35/52):
 *   link-trace@1  one row per ATTEMPT of a link (step / assemble), stored in `assistant_job_attempts.trace_json` (migration 058):
 *                 the context level reached, the tag NAMES of the envelope (never their content), model, tokens, ms, the code gate, the review,
 *                 the tools called, the parallel wave. ≤ 2 KB. It never holds the owner's words, a phone number, a UID or a hash of 64 hex (R-CID-11).
 * Only shapes + pure builders here: no DB, no network (tests run them alone).
 */

export const LINK_TRACE_CONTRACT = "link-trace@1.0.0";
export const LINK_TRACE_MAX_BYTES = 2048;
export const LINK_TRACE_MAX_PER_STEP = 5;

// [2026-10-22 01:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W0 S128-B3: + ledger (additive enum value; rows written before stay valid)
export const LINK_ROLES = ["research", "document", "ledger", "media", "post", "compose", "other", "assemble"] as const;
export type LinkRole = (typeof LINK_ROLES)[number];
export const REVIEW_VERDICTS_TRACE = ["pass", "fix", "ask_owner", "replan", "unsure"] as const;

const shortStr = (n: number) => z.string().max(n);
const int = z.number().int();

export const linkTraceSchema = z
  .object({
    contract: z.literal(LINK_TRACE_CONTRACT),
    role: z.enum(LINK_ROLES),
    level: int.min(0).max(4),
    min_level: int.min(0).max(4),
    tags: z.array(shortStr(20)).max(12),
    input_chars: int.nonnegative(),
    model: shortStr(80),
    usage: z.object({ in: int.nonnegative(), out: int.nonnegative(), tool_calls: int.nonnegative() }).strict(),
    ms: int.nonnegative(),
    // [2026-10-22 01:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 (GE-6): + the five layers of gate-report@1 and its verdict (optional, additive — older rows stay valid)
    gate: z.object({ result: z.enum(["pass", "fail", "skip"]), codes: z.array(shortStr(30)).max(6), fix_sent: z.boolean(), layers: z.array(z.object({ g: z.enum(["G1", "G2", "G3", "G4", "G5"]), r: z.enum(["pass", "warn", "fail", "refuse", "wait", "skip"]), code: shortStr(30).optional(), field: shortStr(40).optional() }).strict()).max(5).optional(), verdict: z.enum(["pass", "fix", "ask_owner_once", "refuse", "wait_approval"]).optional() }).strict(),
    review: z
      .object({
        round: int.min(1).max(3),
        verdict: z.enum(REVIEW_VERDICTS_TRACE),
        failed: z.array(shortStr(40)).max(8),
        usage: z.object({ in: int.nonnegative(), out: int.nonnegative() }).strict(),
        model: shortStr(80),
        ms: int.nonnegative(),
      })
      .strict()
      .nullable(),
    tools: z.array(z.object({ name: shortStr(60), ok: z.boolean() }).strict()).max(12),
    wave: z.object({ id: shortStr(12), width: int.min(1).max(5) }).strict().nullable(),
    receipt: shortStr(120).nullable(),
    // [2026-10-22 01:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W2 S128-B11: the bridge-log@1 of an ACCEPTED step, compact (optional, additive)
    bridge: z.object({ data: shortStr(80).nullable(), artifact: shortStr(80).nullable(), ready: z.array(shortStr(40)).max(8), mapped: z.array(shortStr(80)).max(8), checkpoint: shortStr(80) }).strict().optional(),
    // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 (doc 20 §5, D131-9): one line per brain-api call of the attempt — fn · site tool · ms · rows · source (site | pack) · door · gate (optional, additive)
    brain_api: z
      .array(
        z
          .object({
            fn: z.enum(["find", "get", "record", "derive", "void", "file", "mirror", "purge", "summarize", "deliver"]),
            tool: shortStr(40),
            ms: int.nonnegative(),
            rows: int.nonnegative().optional(),
            source: z.enum(["site", "pack"]).optional(),
            door: z.enum(["ready", "missing", "old", "unread"]),
            gate: z.enum(["pass", "refuse"]).optional(),
          })
          .strict(),
      )
      .max(12)
      .optional(),
  })
  .strict();
export type LinkTrace = z.infer<typeof linkTraceSchema>;

/** text that must never be in a trace: phone-like runs of ≥ 9 digits, 64-hex hashes, e-mails */
const LEAK_RE = /(?:\d[\s.-]?){9,}|\b[0-9a-f]{64}\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i;
export const traceLeaks = (t: unknown): boolean => LEAK_RE.test(JSON.stringify(t));

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
/** a tool / model / code name kept in a trace: short, and digits runs removed (a tool name never carries an id) */
const nameOf = (s: string, n: number): string => clip(String(s ?? "").replace(/\d{6,}/g, "#"), n);

export type TraceInput = {
  role: LinkRole;
  level: number;
  minLevel: number;
  tags: readonly string[];
  inputChars: number;
  model: string;
  usage: { in: number; out: number; toolCalls: number };
  ms: number;
  gate: { result: "pass" | "fail" | "skip"; codes: readonly string[]; fixSent: boolean; layers?: readonly { g: "G1" | "G2" | "G3" | "G4" | "G5"; r: "pass" | "warn" | "fail" | "refuse" | "wait" | "skip"; code?: string; field?: string }[]; verdict?: "pass" | "fix" | "ask_owner_once" | "refuse" | "wait_approval" };
  review?: { round: number; verdict: (typeof REVIEW_VERDICTS_TRACE)[number]; failed: readonly string[]; usage: { in: number; out: number }; model: string; ms: number } | null;
  tools?: readonly { name: string; ok: boolean }[];
  wave?: { id: string; width: number } | null;
  receipt?: string | null;
  bridge?: { data: string | null; artifact: string | null; ready: readonly string[]; mapped: readonly string[]; checkpoint: string } | null;
  /** [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 — the brain-api calls of the attempt (drained from brain-api/trace.ts by the step's turn id) */
  brainApi?: readonly { fn: string; tool: string; ms: number; rows?: number; source?: "site" | "pack"; door: string; gate?: "pass" | "refuse" }[];
};

const nn = (v: number): number => (Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);

/** the link-trace of one attempt (pure). Always ≤ LINK_TRACE_MAX_BYTES: tools, then tags, then the review's failed ids are cut first. */
export function buildTrace(i: TraceInput): LinkTrace {
  const t: LinkTrace = {
    contract: LINK_TRACE_CONTRACT,
    role: i.role,
    level: Math.min(4, Math.max(0, Math.trunc(i.level))),
    min_level: Math.min(4, Math.max(0, Math.trunc(i.minLevel))),
    tags: i.tags.slice(0, 12).map((x) => nameOf(x, 20)),
    input_chars: nn(i.inputChars),
    model: nameOf(i.model || "", 80),
    usage: { in: nn(i.usage.in), out: nn(i.usage.out), tool_calls: nn(i.usage.toolCalls) },
    ms: nn(i.ms),
    gate: { result: i.gate.result, codes: i.gate.codes.slice(0, 6).map((c) => nameOf(c, 30)), fix_sent: i.gate.fixSent, ...(i.gate.layers?.length ? { layers: i.gate.layers.slice(0, 5).map((l) => ({ g: l.g, r: l.r, ...(l.code ? { code: nameOf(l.code, 30) } : {}), ...(l.field ? { field: nameOf(l.field, 40) } : {}) })) } : {}), ...(i.gate.verdict ? { verdict: i.gate.verdict } : {}) },
    review: i.review
      ? {
          round: Math.min(3, Math.max(1, Math.trunc(i.review.round))),
          verdict: i.review.verdict,
          failed: i.review.failed.slice(0, 8).map((c) => nameOf(c, 40)),
          usage: { in: nn(i.review.usage.in), out: nn(i.review.usage.out) },
          model: nameOf(i.review.model || "", 80),
          ms: nn(i.review.ms),
        }
      : null,
    tools: (i.tools ?? []).slice(0, 12).map((x) => ({ name: nameOf(x.name, 60), ok: !!x.ok })),
    wave: i.wave ? { id: nameOf(i.wave.id, 12), width: Math.min(5, Math.max(1, Math.trunc(i.wave.width))) } : null,
    receipt: i.receipt ? nameOf(i.receipt, 120) : null,
    ...(i.bridge ? { bridge: { data: i.bridge.data, artifact: i.bridge.artifact, ready: i.bridge.ready.slice(0, 8).map((x) => nameOf(x, 40)), mapped: i.bridge.mapped.slice(0, 8).map((x) => x.slice(0, 80)), checkpoint: i.bridge.checkpoint.slice(0, 80) } } : {}),
    // [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4
    ...(i.brainApi?.length ? { brain_api: i.brainApi.slice(0, 12).map((b) => brainApiLine(b)) } : {}),
  };
  return clipTrace(t);
}

const BRAIN_FNS = new Set(["find", "get", "record", "derive", "void", "file", "mirror", "purge", "summarize", "deliver"]);
const DOORS = new Set(["ready", "missing", "old", "unread"]);
/** [2026-10-24 01:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B4 — one brain_api line, every field checked (an unknown fn / door falls to the nearest safe value, never a throw) */
function brainApiLine(b: NonNullable<TraceInput["brainApi"]>[number]): NonNullable<LinkTrace["brain_api"]>[number] {
  return {
    fn: (BRAIN_FNS.has(b.fn) ? b.fn : "find") as NonNullable<LinkTrace["brain_api"]>[number]["fn"],
    tool: nameOf(b.tool, 40),
    ms: nn(b.ms),
    ...(typeof b.rows === "number" ? { rows: nn(b.rows) } : {}),
    ...(b.source === "site" || b.source === "pack" ? { source: b.source } : {}),
    door: (DOORS.has(b.door) ? b.door : "unread") as NonNullable<LinkTrace["brain_api"]>[number]["door"],
    ...(b.gate === "pass" || b.gate === "refuse" ? { gate: b.gate } : {}),
  };
}

/** cut a trace to ≤ 2 KB: tools first, then tags, then the review's failed ids (never the numbers) */
export function clipTrace(t: LinkTrace): LinkTrace {
  const size = (x: LinkTrace) => JSON.stringify(x).length;
  const out: LinkTrace = { ...t, tools: [...t.tools], tags: [...t.tags], review: t.review ? { ...t.review, failed: [...t.review.failed] } : null };
  while (size(out) > LINK_TRACE_MAX_BYTES && out.tools.length > 0) out.tools.pop();
  while (size(out) > LINK_TRACE_MAX_BYTES && out.tags.length > 0) out.tags.pop();
  while (size(out) > LINK_TRACE_MAX_BYTES && out.review && out.review.failed.length > 0) out.review.failed.pop();
  return out;
}

/** a stored trace_json ⇒ LinkTrace, or null (none / unreadable / not the contract) */
export function parseTrace(raw: string | null | undefined): LinkTrace | null {
  if (!raw) return null;
  try {
    const p = linkTraceSchema.safeParse(JSON.parse(raw));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** the short form of a trace for the Quest Map (quest-view@1.3 nodes[].trace) — ≤ ~120 bytes per attempt */
export function traceBrief(attempt: number, t: LinkTrace): { attempt: number; level: number; gate: "pass" | "fail" | "skip"; verdict: string | null; ms: number; in: number; out: number } {
  return { attempt, level: t.level, gate: t.gate.result, verdict: t.review?.verdict ?? null, ms: t.ms + (t.review?.ms ?? 0), in: t.usage.in + (t.review?.usage.in ?? 0), out: t.usage.out + (t.review?.usage.out ?? 0) };
}

/**
 * [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B1 — usage of a review call, kept BESIDE the review@1 object (its schema is strict and is
 * stored in the checkpoint; usage belongs to the trace, not to the review). quest-live sets it, the runner reads it when it writes the attempt's trace.
 */
export const reviewUsage = new WeakMap<object, { in: number; out: number; model: string; ms: number }>();
