// @axis twin-agent-axis@1 surface channel
import type { Executor } from "../executors/executor-registry.js";
import { COMPOSE_EXECUTOR, PLAN_MAX_REPAIRS, stepNeedsReview, type EvidenceNeed, type PlanStep } from "./quest-contracts.js";
import { cleanInputs, dispatchMode, dispatchStep, stepIdOfAddress } from "./dispatch.js"; // [2026-10-23 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-7
import { roleOf } from "./quest-chain.js";
import { workerOfRole } from "./worker-registry.js";

/**
 * PHASE-0.125 Q1 — what a background job may use, and the parts of a step that CODE decides (D125-2: "mã quyết, model chỉ đề xuất").
 * The planner model proposes {id, do, executor, in, out, depends_on}; everything else of a plan@1 step is filled here from the registry:
 * group, risk, approval (R2/R3 ⇒ owner), product, versioned (only files carry R-FILE-VERSION today), review (D125-10), acceptance (D125-7).
 *
 * Q1 limits (written down, not hidden):
 *   - only executors with a NATIVE cell tool in this turn (no site-MCP executor in a background job yet);
 *   - R2 only through a Composio draft (the decide hook resumes the job); other R2 (send to a contact, Zalo actions) stay in the chat turn;
 *   - no executor that opens another background job (harness, deep analysis, schedules) — "job không đẻ job";
 *   - pictures are not in the version book yet (create_image does not write file-version) ⇒ versioned only for files.
 * Pure: no env, no DB.
 */
// [2026-10-20 01:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — new file.

export type CatalogEntry = { id: string; group: string; risk: Executor["risk"]; label: string; tools: string[]; product: PlanStep["product"] | undefined; draftKind: string };

/** executors that never run inside a background job (they open their own background work, or belong to the calendar) */
const NEVER_IN_QUEST = new Set(["harness.job.request", "deep_analysis.request", "journal.entry.purge"]);
const NEVER_GROUPS = new Set(["schedule", "settings", "meeting"]);
/** the approve half of a draft is the OWNER's act, never the step's */
const OWNER_ONLY_TOOLS = new Set(["connected_apps_approve", "approve_outbound"]);

function productOf(e: Executor): PlanStep["product"] | undefined {
  // [2026-10-24 06:55 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (case 17:45): a contract draft IS a file — without a product, step 2 "Không tạo được bản nháp" was accepted (tool receipt only) and shown ✔
  if (e.id === "document.write.create" || e.id === "document.sheet.create" || e.id === "document.slides.create" || e.id === "contract.draft.compose") return { kind: "file", versioned: true };
  if (e.id === "media.image.create") return { kind: "image", versioned: false };
  if (e.id === "media.video.create" || e.id === "media.photo_video.create") return { kind: "video", versioned: false };
  if (e.id === "media.music.create" || e.id === "media.voice.create") return { kind: "file", versioned: false };
  if (e.id.startsWith("fb.post.")) return { kind: "post", versioned: false };
  return undefined;
}

export function questCatalog(executors: readonly Executor[], available: ReadonlySet<string>): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  for (const e of executors) {
    if (!e.group || NEVER_IN_QUEST.has(e.id) || NEVER_GROUPS.has(e.group)) continue;
    if (!e.audience.includes("owner")) continue;
    const tools = e.cell_tools.filter((t) => available.has(t) && !OWNER_ONLY_TOOLS.has(t));
    if (tools.length === 0) continue;
    const viaDraft = e.binding?.transport === "composio" && e.cell_tools.includes("connected_apps_draft");
    if ((e.risk === "R2" || e.risk === "R3") && !(e.risk === "R2" && viaDraft)) continue;
    out.push({ id: e.id, group: e.group, risk: e.risk, label: e.label, tools, product: productOf(e), draftKind: viaDraft ? (e.binding?.op ?? "") : "" });
  }
  return out;
}

/** one line per executor for the planner prompt (≈ 30 tokens each) */
// [2026-10-23 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-6 (doc 72 §1): + the tool key(s) and the mode hint — an R0/R1 executor with a tool is "⚡direct" when
// its parameters have addresses; the planner reads "tool:" to name the one tool of a direct step and "⚡" to know it must not give the step to a worker
export function catalogLines(c: readonly CatalogEntry[], dispatch = false, required: Readonly<Record<string, readonly string[]>> = {}): string {
  // [2026-10-24 02:37 AM Johnny Chu - Chu Hoàng Anh] DP-5: + "cần: <tham số bắt buộc của tool>" (from the tool's own schema) so the planner writes inputs for every one of them or gives the step to a worker
  const need = (e: CatalogEntry): string => (required[e.tools[0] ?? ""]?.length ? ` | cần: ${required[e.tools[0]!]!.join(", ")}` : "");
  return c.map((e) => `${e.id} | ${e.group} | ${e.risk} | ${e.label}${e.product ? ` | ra ${e.product.kind}` : ""}${dispatch ? ` | tool: ${e.tools.join("/")}${e.risk === "R0" || e.risk === "R1" ? " | ⚡direct" : ""}${need(e)}` : ""}`).join("\n");
}

/** the evidence a step needs (D125-7: products are proven by the client journal) — code, not the model */
export function acceptanceOf(s: { risk: Executor["risk"]; group: string; product: PlanStep["product"] | undefined; review: boolean }): EvidenceNeed[] {
  if (s.risk === "R2" || s.risk === "R3") return s.product?.kind === "post" ? ["approval", "post_link", "journal_row"] : ["approval", "delivery_receipt"];
  if (s.product) {
    const need: EvidenceNeed[] = [];
    if (s.product.kind !== "text" && s.product.kind !== "message") need.push("journal_row");
    if (s.product.versioned) need.push("file_version");
    if (s.review) need.push("review_pass");
    return need.length ? need : ["review_pass"];
  }
  return [s.group === "research" ? "sources" : "tool_receipt"];
}

// [2026-10-23 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-6/DP-7 (R-DISPATCH D-2, doc 72 §2–§3): the planner may also propose `mode`, the one `tool` of a direct
// step and `inputs` (parameter ⇒ address). `in` may be the old asset-key list OR that address map — the map's s<id>.out.* addresses also fill `in`/`depends_on`.
export type ProposedStep = { id: string; do: string; executor: string | null; in?: string[] | Record<string, unknown>; out?: string; depends_on?: string[]; mode?: unknown; tool?: unknown; inputs?: unknown };

/** what the planner knew about the request (DP-7 Q1): slots named, files in the turn, journal reachable — the step's own depends_on joins it */
export type PlanKnown = { slots?: ReadonlySet<string>; files?: number; journal?: boolean; /** DP-5: tool key ⇒ its required parameter names (tool-required.ts) */ required?: Readonly<Record<string, readonly string[]>> };

/** a proposed step ⇒ a full plan@1 step (+ plan@2.1 overlay: mode / tool / inputs / dispatch); null when the executor is not in the catalog (the plan is then refused) */
export function fillStep(p: ProposedStep, n: number, catalog: readonly CatalogEntry[], known: PlanKnown = {}, now?: Date): PlanStep | null {
  const compose = !p.executor || p.executor === COMPOSE_EXECUTOR;
  const e = compose ? null : catalog.find((x) => x.id === p.executor);
  if (!compose && !e) return null;
  const risk = e ? e.risk : "R0";
  const product: PlanStep["product"] | undefined = e ? e.product : { kind: "text", versioned: false };
  const group = e ? e.group : "document";
  // [2026-10-23 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-1: DISPATCH=off ⇒ the q46 step exactly (no mode / tool / inputs / dispatch, dependencies only as the planner wrote them)
  if (dispatchMode() === "off") {
    const review0 = stepNeedsReview({ product, risk });
    return {
      id: p.id,
      n,
      do: p.do.slice(0, 240),
      agent: { group, ...(e ? { executor: e.id } : {}), purpose: "step", max_steps: compose ? 1 : 6, timeout_s: product?.kind === "image" || product?.kind === "video" ? 600 : 240 },
      in: (Array.isArray(p.in) ? p.in : []).slice(0, 6),
      ...(p.out ? { out: p.out } : {}),
      depends_on: (p.depends_on ?? []).slice(0, 7),
      risk,
      approval: risk === "R2" || risk === "R3" ? "owner" : "none",
      ...(product ? { product } : {}),
      review: review0,
      acceptance: acceptanceOf({ risk, group, product, review: review0 }),
    };
  }
  // inputs: the planner's `inputs` map, or `in` when it wrote the map there; invalid entries dropped (cleanInputs)
  const inputs = cleanInputs(p.inputs) ?? (p.in && !Array.isArray(p.in) ? cleanInputs(p.in) : null);
  const depends = new Set((p.depends_on ?? []).slice(0, 7));
  const inKeys = new Set(Array.isArray(p.in) ? p.in.slice(0, 6) : []);
  if (inputs) for (const a of Object.values(inputs)) { const sid = stepIdOfAddress(a); if (sid) depends.add(sid); }
  const tool = e ? (typeof p.tool === "string" && e.tools.includes(p.tool) ? p.tool : (e.tools[0] ?? null)) : null;
  const proposed = p.mode === "direct" || p.mode === "agent" || p.mode === "workflow" ? p.mode : null;
  const agentBase: PlanStep["agent"] = { group, ...(e ? { executor: e.id } : {}), purpose: "step", max_steps: 6, timeout_s: product?.kind === "image" || product?.kind === "video" ? 600 : 240 };
  const dispatch = dispatchStep({ proposed, executor: e?.id ?? null, tool, inputs, ...(tool && known.required?.[tool] ? { required: known.required[tool] } : {}), risk, allowed: !!e, known: { slots: known.slots ?? new Set(), files: known.files ?? 0, steps: depends, journal: known.journal ?? true }, agentWorker: workerOfRole(roleOf({ agent: agentBase, ...(product ? { product } : {}) })), ...(now ? { now } : {}) });
  const mode = dispatch.mode;
  const review = stepNeedsReview({ product, risk, mode });
  return {
    id: p.id,
    n,
    do: p.do.slice(0, 240),
    agent: { ...agentBase, max_steps: compose || mode === "direct" ? 1 : 6 },
    in: [...inKeys].slice(0, 6),
    ...(p.out ? { out: p.out } : {}),
    depends_on: [...depends].slice(0, 7),
    risk,
    approval: risk === "R2" || risk === "R3" ? "owner" : "none",
    ...(product ? { product } : {}),
    review,
    acceptance: acceptanceOf({ risk, group, product, review }),
    mode,
    ...(tool ? { tool } : {}),
    ...(inputs ? { inputs } : {}),
    dispatch,
  };
}

/** the tools a step's agent may use: its executor's tools + the R0 (read) tools of the same group — "agent = nhóm tool + model + trần" */
export function stepTools(step: Pick<PlanStep, "agent">, catalog: readonly CatalogEntry[]): string[] {
  if (!step.agent.executor) return [];
  const own = catalog.find((e) => e.id === step.agent.executor)?.tools ?? [];
  const reads = catalog.filter((e) => e.group === step.agent.group && e.risk === "R0").flatMap((e) => e.tools);
  return [...new Set([...own, ...reads])];
}

export const QUEST_DEFAULT_LIMITS = { deadline_s: 900, max_repairs: PLAN_MAX_REPAIRS } as const;
