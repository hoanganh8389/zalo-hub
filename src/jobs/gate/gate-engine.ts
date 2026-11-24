// @axis twin-agent-axis@1 surface zalo_personal
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B6 (D128-0d, doc 20 §3, doc 30 §3 GE-1…6) — new file.
//
// The GATE ENGINE: five layers checked by CODE on every attempt of a step, BEFORE the reviewer (GE-1), into ONE gate-report@1 (GE-6).
//   G1 schema      the step's data against OUTPUT_SCHEMAS[schema_id] + the role checks of R-PROMPT-CHAIN PC-4 (counts, sources, sections)
//   G2 permission  tools used ⊆ the step's allowed tools (the session decides, never the XML) · tool-call count
//   G3 evidence    every evidence ref is backed by what THIS attempt produced (file family / version, output id, tool-output hash); journal refs read through deps
//   G4 business    schema rules (amount > 0, no future date, thu / chi) · missing fields: required ⇒ ask the owner once WITH a suggestion (GATE_ASK), optional ⇒ default
//   G5 approval    R2 / R3 ⇒ an approval bound to this step (apv: ref / the draft id kept on the attempt)
// Verdict (code, doc 20 §3): refuse > wait_approval > fix (any G1/G3/G4 fail) > ask_owner_once (a warn with a suggestion) > pass. The step never self-approves.

import { createHash } from "node:crypto";
import { z } from "zod";
import { gateOfStep, type StepRole } from "../quest-chain.js";
import { GATE_CODES, GATE_LAYER_NAMES, GATE_LAYERS, isGateCode, type GateCode, type GateLayer } from "./gate-codes.js";
import { OUTPUT_SCHEMAS, missingFieldsOf, recordOf, type SideEffect } from "./output-schemas.js";

export const GATE_REPORT_CONTRACT = "gate-report@1.0.0";
export const GATE_MAX_TOOL_CALLS = 12;
export const GATE_RESULTS = ["pass", "warn", "fail", "refuse", "wait", "skip"] as const;
export const GATE_VERDICTS = ["pass", "fix", "ask_owner_once", "refuse", "wait_approval"] as const;
export type GateResult = (typeof GATE_RESULTS)[number];
export type GateVerdict = (typeof GATE_VERDICTS)[number];

const short = (n: number) => z.string().max(n);
const gateLineSchema = z
  .object({
    g: z.enum(GATE_LAYERS),
    name: short(12),
    result: z.enum(GATE_RESULTS),
    code: short(30).optional(),
    field: short(40).optional(),
    why: short(160).optional(),
    suggest: short(80).optional(),
    policy: z.enum(["ask_once_then_default", "default"]).optional(),
    tool_calls: z.number().int().nonnegative().optional(),
    max: z.number().int().positive().optional(),
    risk: z.enum(["R0", "R1", "R2", "R3"]).optional(),
    verified: z.number().int().nonnegative().optional(),
    refs: z.number().int().nonnegative().optional(),
  })
  .strict();
export const gateReportSchema = z
  .object({
    contract: z.literal(GATE_REPORT_CONTRACT),
    job_id: short(64),
    step_id: short(64),
    attempt: z.number().int().min(1),
    schema_id: short(40).nullable(),
    side_effect: z.enum(["none", "write", "external_send", "money"]),
    gates: z.array(gateLineSchema).length(5),
    verdict: z.enum(GATE_VERDICTS),
    ask: z.object({ field: short(40), question: short(160), suggest: short(80), max_asks_per_step: z.literal(1) }).strict().nullable(),
    fix: z.object({ codes: z.array(short(30)).min(1).max(8), instruction: short(600) }).strict().nullable(),
    on_timeout: z.enum(["apply_suggest", "refuse"]),
  })
  .strict();
export type GateLine = z.infer<typeof gateLineSchema>;
export type GateReport = z.infer<typeof gateReportSchema>;

export type GateInput = {
  jobId: string;
  stepId: string;
  attempt: number;
  role: StepRole;
  schemaId: string | null;
  summary: string;
  data: Record<string, unknown> | null;
  family: string | null;
  priorFamily: string | null;
  evidenceRefs: readonly string[];
  files: readonly { outputId: string; mediaId?: string; family?: string | null; v?: number | null }[];
  toolsOk: readonly string[];
  toolsFailed: readonly string[];
  toolOutputs: readonly string[];
  /** the step's allowed tools (empty = the step has no tool slice, G2 checks nothing) */
  allow: readonly string[];
  /** G2 refuses (stops the job) only when enforced; W1 runs it in SHADOW (warn) — the tool registry already drops tools outside the slice at call time
   * (tool-registry `quest_allow`), and reported tool names must be proven equal to registry keys on a real job (T128-1) before a mismatch may stop work */
  enforceG2?: boolean;
  maxToolCalls?: number;
  risk: "R0" | "R1" | "R2" | "R3";
  /** the approval / draft bound to THIS step (attempt.provider_request_ref) */
  approvalRef?: string | null;
  /** the step promises a file / picture */
  product: boolean;
  now: Date;
};
/** reads of systems of record (optional — absent ⇒ that ref is not counted, never guessed) */
export type GateDeps = { journalFind?: (entryId: number) => Promise<boolean> };

/** what the write tools answer when the row already exists (book_record: "Đã ghi trước đó rồi"; the site's entries[].status "exists") */
const DUPLICATE_RE = /Đã ghi trước đó rồi|"status"\s*:\s*"exists"/;
const sha16 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);
const line = (g: GateLayer, result: GateResult, extra: Omit<GateLine, "g" | "name" | "result"> = {}): GateLine => ({ g, name: GATE_LAYER_NAMES[g], result, ...extra });

/** G1 — shape (role checks of PC-4 + the zod shape of the schema). Returns the fail codes of G1 and of G3 found by the role checks. */
function g1(i: GateInput): { line: GateLine; g1: GateCode[]; g3: GateCode[] } {
  const role = gateOfStep({ role: i.role, summary: i.summary, data: i.data, family: i.family, priorFamily: i.priorFamily });
  const codes = role.filter(isGateCode);
  const def = i.schemaId ? OUTPUT_SCHEMAS[i.schemaId] : undefined;
  if (def) {
    if (!i.data && def.dataRequired && !codes.includes("data_missing")) codes.push("data_missing");
    if (i.data && !def.shape.safeParse(i.data).success) codes.push("schema_mismatch");
  }
  const g1c = codes.filter((c) => GATE_CODES[c].g === "G1");
  const g3c = codes.filter((c) => GATE_CODES[c].g === "G3");
  return { line: g1c.length ? line("G1", "fail", { code: g1c[0]! }) : line("G1", def || role.length ? "pass" : "skip"), g1: g1c, g3: g3c };
}

/** G2 — the tools used are the step's tools, not too many */
function g2(i: GateInput): GateLine {
  const used = [...i.toolsOk, ...i.toolsFailed];
  const max = i.maxToolCalls ?? GATE_MAX_TOOL_CALLS;
  if (i.allow.length) {
    const out = used.find((t) => !i.allow.includes(t));
    if (out) return line("G2", i.enforceG2 ? "refuse" : "warn", { code: "tool_not_allowed", field: out.slice(0, 40), tool_calls: used.length, max });
  }
  if (used.length > max) return line("G2", "warn", { code: "tool_calls_exceeded", tool_calls: used.length, max });
  return line("G2", "pass", { tool_calls: used.length, max });
}

/** G3 — every ref of this attempt is backed by what it produced (by construction: file family / version, output id, tool-output hash; journal through deps) */
async function g3(i: GateInput, roleCodes: GateCode[], deps: GateDeps): Promise<GateLine> {
  let refs = 0;
  let verified = 0;
  let bad: string | null = null;
  const hash = i.toolOutputs.length ? sha16(i.toolOutputs.join("\n")) : null;
  for (const ref of i.evidenceRefs) {
    const [kind, ...rest] = ref.split(":");
    const val = rest.join(":");
    let ok: boolean | null = null;
    if (kind === "fv") {
      const m = /^([^:]+):v(\d+)$/.exec(val);
      ok = !!m && i.files.some((f) => f.family === m[1] && Number(f.v) === Number(m[2]));
    } else if (kind === "out") ok = i.files.some((f) => f.outputId === val);
    else if (kind === "media") ok = i.files.some((f) => f.mediaId === val);
    else if (kind === "tool" || kind === "sources") ok = hash !== null && val === hash;
    else if (kind === "journal" && deps.journalFind && /^\d+$/.test(val)) ok = await deps.journalFind(Number(val)).catch(() => false);
    if (ok === null) continue; // rvw / apv / receipt / fb_post are other layers' evidence
    refs += 1;
    if (ok) verified += 1;
    else bad = bad ?? ref;
  }
  if (roleCodes.length) return line("G3", "fail", { code: roleCodes[0]!, refs, verified });
  // [2026-10-23 12:27 AM Johnny Chu - Chu Hoàng Anh] S127-FB1 (doc 59 RF-1) — the gate only runs on a submitted ("ok") output: one with no file, no data, no
  // evidence ref and no sentence (step-output-v2 `step_silent`, its `say` = artifact title › first sentence of the summary) has nothing a person could check ⇒ fix
  const hasData = !!i.data && Object.keys(i.data).length > 0;
  if (!i.files.length && !hasData && !i.evidenceRefs.length && !i.summary.trim()) return line("G3", "fail", { code: "step_silent", refs, verified });
  if (bad) return line("G3", "warn", { code: "ref_unverifiable", why: `không đối chiếu được ${bad.slice(0, 60)}`, refs, verified });
  if (i.product && !i.evidenceRefs.some((r) => /^(fv|out|media):/.test(r))) return line("G3", "warn", { code: "artifact_missing", refs, verified });
  return line("G3", refs ? "pass" : "skip", { refs, verified });
}

/** G4 — business rules + missing fields of the schema */
function g4(i: GateInput): { line: GateLine; fail: GateCode[]; ask: GateReport["ask"] } {
  const def = i.schemaId ? OUTPUT_SCHEMAS[i.schemaId] : undefined;
  if (!def) return { line: line("G4", "skip"), fail: [], ask: null };
  const rec = recordOf(def.id, i.data);
  const rules = rec && def.rules ? def.rules(rec, i.now) : [];
  if (rules.length) return { line: line("G4", "fail", { code: "value_out_of_range", field: rules[0]!.field.slice(0, 40), why: rules[0]!.why }), fail: ["value_out_of_range"], ask: null };
  const said = missingFieldsOf(i.data);
  const absent = rec ? def.required.filter((f) => rec[f] === undefined || rec[f] === null || String(rec[f]).trim() === "") : [];
  const missing = [...new Set([...said, ...absent])];
  const req = missing.filter((f) => def.required.includes(f));
  const withAsk = req.find((f) => def.ask[f]);
  if (withAsk) {
    const a = def.ask[withAsk]!;
    return { line: line("G4", "warn", { code: "required_missing", field: withAsk, suggest: a.suggest, policy: "ask_once_then_default" }), fail: [], ask: { field: withAsk, question: a.q, suggest: a.suggest, max_asks_per_step: 1 } };
  }
  if (req.length) return { line: line("G4", "fail", { code: "required_missing", field: req[0]! }), fail: ["required_missing"], ask: null };
  // [2026-10-22 04:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 (web-83 review): a write step whose tool answered "already written" (site idempotency `job:step`, GE-5) — correct, never a
  // second row, but the report must SAY it (warn, not a failure: the row the step stands on exists)
  if (def.sideEffect === "write" && i.toolOutputs.some((t) => DUPLICATE_RE.test(t))) return { line: line("G4", "warn", { code: "duplicate_write" }), fail: [], ask: null };
  const opt = missing.find((f) => f in def.optional);
  if (opt) return { line: line("G4", "warn", { code: "optional_missing", field: opt, suggest: (def.ask[opt]?.suggest ?? def.optional[opt] ?? "").slice(0, 80), policy: "default" }), fail: [], ask: null };
  return { line: line("G4", "pass"), fail: [], ask: null };
}

/** G5 — approval bound to this step */
function g5(i: GateInput): GateLine {
  if (i.risk !== "R2" && i.risk !== "R3") return line("G5", "pass", { risk: i.risk });
  const bound = !!i.approvalRef || i.evidenceRefs.some((r) => r.startsWith("apv:"));
  return bound ? line("G5", "pass", { risk: i.risk }) : line("G5", "wait", { code: "approval_required", risk: i.risk });
}

/** the fix sentence of codes (generic; the runner keeps its role-aware PC-4 sentence for the codes it knows) */
export const gateFixText = (codes: readonly GateCode[]): string => `Cổng kiểm của hệ thống chưa đạt: ${[...new Set(codes)].map((c) => GATE_CODES[c].fix).join("; ")}.`;

/** run the five layers of one attempt ⇒ gate-report@1 (deterministic for the same input + deps) */
export async function runGates(i: GateInput, deps: GateDeps = {}): Promise<GateReport> {
  const a = g1(i);
  const l2 = g2(i);
  const l3 = await g3(i, a.g3, deps);
  const b = g4(i);
  const l5 = g5(i);
  const gates = [a.line, l2, l3, b.line, l5];
  // [2026-10-23 12:33 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — a fail of the G3 LINE itself (step_silent today) is a fix code too; before this only the role
  // checks' G3 codes counted, so a silent step had "G3 fail" in its report but verdict pass (found in review of S127-FB1, q39)
  const g3Own: GateCode[] = l3.result === "fail" && l3.code && isGateCode(l3.code) && !a.g3.includes(l3.code) ? [l3.code] : [];
  const fixCodes = [...a.g1, ...a.g3, ...g3Own, ...b.fail];
  const verdict: GateVerdict = gates.some((x) => x.result === "refuse") ? "refuse" : l5.result === "wait" ? "wait_approval" : fixCodes.length ? "fix" : b.ask ? "ask_owner_once" : "pass";
  const sideEffect: SideEffect = (i.schemaId ? OUTPUT_SCHEMAS[i.schemaId]?.sideEffect : undefined) ?? "none";
  return {
    contract: GATE_REPORT_CONTRACT,
    job_id: i.jobId.slice(0, 64),
    step_id: i.stepId.slice(0, 64),
    attempt: Math.max(1, i.attempt),
    schema_id: i.schemaId,
    side_effect: sideEffect,
    gates,
    verdict,
    ask: verdict === "ask_owner_once" ? b.ask : null,
    fix: verdict === "fix" ? { codes: [...new Set(fixCodes)].slice(0, 8), instruction: gateFixText(fixCodes).slice(0, 600) } : null,
    on_timeout: verdict === "refuse" ? "refuse" : "apply_suggest",
  };
}

/** a report that breaks its own contract (shape, layer order, closed codes, verdict rule) — [] = good */
export function gateReportProblems(r: GateReport): string[] {
  const out: string[] = [];
  if (!gateReportSchema.safeParse(r).success) out.push("schema");
  if (r.gates.map((g) => g.g).join() !== GATE_LAYERS.join()) out.push("layer_order");
  for (const g of r.gates) if (g.code && !isGateCode(g.code)) out.push(`unknown_code:${g.code}`);
  if (r.fix) for (const c of r.fix.codes) if (!isGateCode(c)) out.push(`unknown_code:${c}`);
  const refuse = r.gates.some((g) => g.result === "refuse");
  if (refuse !== (r.verdict === "refuse")) out.push("verdict_refuse");
  if ((r.verdict === "ask_owner_once") !== (r.ask !== null)) out.push("verdict_ask");
  if ((r.verdict === "fix") !== (r.fix !== null)) out.push("verdict_fix");
  // a failed G1 / G3 / G4 line can never end in "pass" or an owner question (refuse / wait outrank it) — the report would say one thing and do another
  if (r.gates.some((g) => g.result === "fail") && (r.verdict === "pass" || r.verdict === "ask_owner_once")) out.push("verdict_fail_line");
  return out;
}

/** the compact form kept in link-trace@1 (GE-6): one entry per layer */
export function gateLayersOf(r: GateReport): { g: GateLayer; r: GateResult; code?: string; field?: string }[] {
  return r.gates.map((g) => ({ g: g.g, r: g.result, ...(g.code ? { code: g.code } : {}), ...(g.field ? { field: g.field } : {}) }));
}
