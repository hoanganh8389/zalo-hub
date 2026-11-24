/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-24 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-2 (doc 30 "Thử ý định", doc 32 §A1) — new file.
//
// "Thử ý định" on /tools: what the cell WOULD pick for a sentence, with the SAME ranking the chat turn uses (tool-index scoreTool over the cell catalog +
// executor intents), no model. For each of the top 5: its executor, its state for the chosen number, the road R-DISPATCH would give it (⚡ direct when it is
// R0/R1 and a one-call kind · 🤖 agent otherwise · R2/R3 = draft → approval), and whether the top two are too close (⇒ the cell asks one card, D130-16).
// Also: the built-in skill recipes that match (doc 52) and whether the sentence is a single ledger entry (the OR8 fast road).
import { TOOL_DEFINITIONS } from "../agent/tools/tool-catalog.js";
import { buildToolIndex, fold, rankTools } from "../agent/tool-router/tool-index.js";
import { moneyEntryText } from "../agent/intake/job-request.js";
import { heuristicIntent } from "../agent/tool-router/intent.js";
import type { Executor } from "../executors/executor-registry.js";
import { BUILTIN_SKILLS, builtinPlan } from "../skills/builtin-skills.js";
import { matchSkillCandidates } from "../skills/skill-plan.js";
import { modeHintOf } from "./ops-registry.js";
import { simulateRecipe, type Simulation } from "./try-simulate.js";
import { COMPOSE_EXECUTOR } from "../jobs/quest-contracts.js";
import type { RowStateOf } from "./registry-state.js";

/** R-DISPATCH D130-16: below this gap between #1 and #2 the cell asks (clarify@1) instead of guessing */
export const DISPATCH_MARGIN = 3;

// [2026-10-24 01:42 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W4 (owner screenshots 01:3x) — 1.1.0: (a) sibling tools of ONE executor (Word / Markdown / text / HTML) fill one row with the
// others in `siblings`, so a second job of the sentence (web_search) is not pushed out; (b) a sentence with several jobs shows the steps the planner would get, from the SAME
// code intent the chat turn uses without a router model (heuristicIntent); (c) built-in recipes only on an exact trigger PHRASE and never for a single ledger row (the
// folded word match took "chị" for "chi" of "thu chi" and offered a weekly-summary recipe for one entry).
export type TryHit = { tool: string; label: string; score: number; executor: string | null; risk: string | null; road: "direct" | "agent" | "approval"; state: RowStateOf["state"]; reason: string | null; fix: string | null; siblings: string[] };
export type TryStep = { n: number; group: string; tool: string; label: string; executor: string | null; road: TryHit["road"]; state: RowStateOf["state"] };
// [2026-10-24 01:51 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W5 — 1.2.0: `recipes` = built-in AND the number's own (site) skills ranked by STRUCTURE (the jobs and tools of the sentence vs
// the steps of the recipe, + words of its name, + its exact trigger phrase), with the reasons; `sim` = the dry run of the best one (try-simulate.ts).
export type TryRecipe = { name: string; label: string; source: "builtin" | "tenant"; scenario: string | null; stage: string | null; match: number; why: string[] };
export type TenantPlan = { name: string; triggers: readonly string[]; steps: readonly { say: string; tool: string }[]; description?: string };
export type TryResult = { contract: "try-intent@1.2.0"; text_chars: number; hits: TryHit[]; ambiguous: boolean; ledger_entry: boolean; kind: "none" | "one" | "multi"; steps: TryStep[]; skills: { name: string; label: string; scenario: string; stage: string }[]; recipes: TryRecipe[]; sim: Simulation | null };

export function tryIntent(text: string, executors: readonly Executor[], stateOf?: (executorId: string) => RowStateOf | undefined, tenantPlans: readonly TenantPlan[] = []): TryResult {
  const t = text.trim().slice(0, 600);
  const idx = buildToolIndex(Object.fromEntries(TOOL_DEFINITIONS.map((d) => [d.key, { description: d.description }])), executors, Object.fromEntries(TOOL_DEFINITIONS.map((d) => [d.key, d.label])));
  const ranked = t ? rankTools(t, idx, 12, 3) : [];
  const tw = new Set(fold(t).split(" ").filter((w) => w.length >= 2));
  // a tool shared by many executors (connected_apps_read = Gmail · Drive · Sheets · Lịch · Fanpage): the executor whose label + intent words meet the sentence most
  const executorOf = (tool: string): Executor | null => {
    const owners = executors.filter((x) => x.cell_tools.includes(tool));
    if (owners.length <= 1) return owners[0] ?? null;
    const score = (x: Executor) => fold([x.label, x.id.replace(/[._]/g, " "), ...(x.intents?.keywords ?? []), ...(x.intents?.examples ?? [])].join(" ")).split(" ").filter((w) => w.length >= 2 && tw.has(w)).length;
    return owners.map((x, k) => ({ x, s: score(x), k })).sort((a, b) => b.s - a.s || a.k - b.k)[0]!.x;
  };
  const hitOf = (key: string, score: number): TryHit => {
    const e = executorOf(key);
    const st = e && stateOf ? (stateOf(e.id) ?? { state: "available" as const, reason: null, fix: null }) : { state: "available" as const, reason: null, fix: null };
    const road: TryHit["road"] = !e ? "agent" : e.risk === "R2" || e.risk === "R3" ? "approval" : modeHintOf(e) === "direct" ? "direct" : "agent";
    return { tool: key, label: idx.find((x) => x.key === key)?.label ?? key, score, executor: e?.id ?? null, risk: e?.risk ?? null, road, state: st.state, reason: st.reason, fix: st.fix, siblings: [] };
  };
  // (a) one row per executor: the best tool, its lower-scored siblings named next to it
  const hits: TryHit[] = [];
  for (const r of ranked) {
    const h = hitOf(r.key, r.score);
    const same = h.executor ? hits.find((x) => x.executor === h.executor) : undefined;
    if (same) same.siblings.push(h.tool);
    else if (hits.length < 5) hits.push(h);
  }
  const ambiguous = hits.length >= 2 && hits[0]!.score - hits[1]!.score < DISPATCH_MARGIN && hits[0]!.executor !== hits[1]!.executor;
  const ledger = moneyEntryText(t);
  // (b) the jobs of the sentence by the chat turn's own code intent; steps follow the order the jobs are SAID (first word of the group's best tool label / keyword in the text)
  const it = t ? heuristicIntent(t, idx) : null;
  const ft = ` ${fold(t)} `;
  const posOf = (h: TryHit): number => {
    const e = executors.find((x) => x.id === h.executor);
    const words = [...(e?.intents?.keywords ?? []), h.label].map(fold).filter(Boolean);
    const at = words.map((w) => ft.indexOf(` ${w} `)).filter((i) => i >= 0);
    return at.length ? Math.min(...at) : Number.MAX_SAFE_INTEGER;
  };
  const steps: TryStep[] =
    it && it.kind === "multi"
      ? it.tasks
          .map((task) => hits.find((h) => executors.find((x) => x.id === h.executor)?.group === task.group))
          .filter((h): h is TryHit => !!h)
          .sort((a, b) => posOf(a) - posOf(b))
          .map((h, k) => ({ n: k + 1, group: executors.find((x) => x.id === h.executor)?.group ?? "", tool: h.tool, label: h.label, executor: h.executor, road: h.road, state: h.state }))
      : [];
  // (c) recipes: exact trigger phrase only, never for a single ledger row (no planner runs for it)
  const skills =
    t && !ledger
      ? matchSkillCandidates(t, BUILTIN_SKILLS.map(builtinPlan), 2)
          .filter((m) => m.strength === "phrase")
          .map((m) => BUILTIN_SKILLS.find((s) => s.name === m.name)!)
          .filter(Boolean)
          .map((s) => ({ name: s.name, label: s.label, scenario: s.scenario, stage: s.stage }))
      : [];
  // W5: recipes by structure — the jobs (groups) and tools the sentence reached vs the steps of each recipe; words of the recipe name; the exact trigger phrase
  const strong = hits.filter((h) => h.score >= 6);
  const sGroups = new Set((steps.length >= 2 ? steps.map((x) => x.group) : (strong.length ? strong : hits.slice(0, 2)).map((h) => executors.find((x) => x.id === h.executor)?.group ?? "")).filter(Boolean));
  const sTools = new Set(hits.flatMap((h) => [h.tool, ...h.siblings]));
  const words = new Set(fold(t).split(" ").filter((w) => w.length >= 3));
  const groupOfTool = (tool: string): string => executors.find((x) => x.cell_tools.includes(tool) || (x.site_tools ?? []).includes(tool))?.group ?? "";
  const rate = (label: string, triggers: readonly string[], st: readonly { tool: string; group: string }[], phrase: boolean) => {
    const rGroups = new Set(st.map((x) => x.group).filter(Boolean));
    const shared = [...rGroups].filter((g) => sGroups.has(g));
    const union = new Set([...rGroups, ...sGroups]).size || 1;
    const withTool = st.filter((x) => x.tool);
    const toolHit = withTool.length ? withTool.filter((x) => sTools.has(x.tool)).length / withTool.length : 0;
    const lw = [...new Set(fold([label, ...triggers].join(" ")).split(" ").filter((w) => w.length >= 3))];
    const wordHit = lw.length ? lw.filter((w) => words.has(w)).length / Math.min(lw.length, 6) : 0;
    const score = Math.max(phrase ? 0.6 : 0, Math.min(1, 0.45 * (shared.length / union) + 0.35 * toolHit + 0.2 * Math.min(1, wordHit) + (phrase ? 0.3 : 0))); // an exact trigger phrase alone is a clear signal (≥ 60 %)
    const why = [shared.length ? `cùng việc: ${shared.join(", ")}` : "", toolHit ? `${Math.round(toolHit * 100)}% công cụ của câu` : "", phrase ? "khớp nguyên cụm kích hoạt" : ""].filter(Boolean);
    return { score, why };
  };
  const phraseHits = new Set(t ? matchSkillCandidates(t, BUILTIN_SKILLS.map(builtinPlan), BUILTIN_SKILLS.length).filter((m) => m.strength === "phrase").map((m) => m.name) : []);
  const recipes: TryRecipe[] = [];
  if (t && !ledger && (hits.length || phraseHits.size)) { // an exact trigger phrase alone is enough (no tool matched "theo dõi xu hướng …")
    for (const b of BUILTIN_SKILLS) {
      const r = rate(b.label, b.triggers, b.steps.map((x) => ({ tool: x.tool, group: x.executor === COMPOSE_EXECUTOR ? "document" : (executors.find((e) => e.id === x.executor)?.group ?? "") })), phraseHits.has(b.name));
      if (r.score >= 0.45) recipes.push({ name: b.name, label: b.label, source: "builtin", scenario: b.scenario, stage: b.stage, match: Math.round(r.score * 100), why: r.why });
    }
    const tPlans = tenantPlans.map((p) => ({ ...builtinPlan(BUILTIN_SKILLS[0]!), name: p.name, triggers: [...p.triggers] }));
    const tPhrase = new Set(tPlans.length ? matchSkillCandidates(t, tPlans, tPlans.length).filter((m) => m.strength === "phrase").map((m) => m.name) : []);
    for (const p of tenantPlans) {
      const r = rate(p.description ?? p.name, p.triggers, p.steps.map((x) => ({ tool: x.tool, group: groupOfTool(x.tool) })), tPhrase.has(p.name));
      if (r.score >= 0.45) recipes.push({ name: p.name, label: p.description ?? p.name, source: "tenant", scenario: null, stage: null, match: Math.round(r.score * 100), why: r.why });
    }
  }
  // the number's own skill wins a tie (doc 122 order: number → tenant → built-in → site)
  recipes.sort((a, b) => b.match - a.match || (a.source === "tenant" ? -1 : b.source === "tenant" ? 1 : 0));
  const top = recipes.slice(0, 3);
  const best = top[0];
  const simIn = best
    ? best.source === "builtin"
      ? (BUILTIN_SKILLS.find((b) => b.name === best.name)?.steps ?? []).map((x) => ({ executor: x.executor, tool: x.tool, label: x.say }))
      : (tenantPlans.find((p) => p.name === best.name)?.steps ?? []).map((x) => ({ executor: executors.find((e) => e.cell_tools.includes(x.tool))?.id ?? (x.tool ? "" : COMPOSE_EXECUTOR), tool: x.tool, label: x.say }))
    : steps.length >= 2
      ? steps.map((x) => ({ executor: x.executor ?? "", tool: x.tool, label: x.label }))
      : hits[0]?.executor
        ? [{ executor: hits[0].executor, tool: hits[0].tool, label: hits[0].label }]
        : [];
  const sim = simIn.length ? simulateRecipe(best ? `${best.source}:${best.name}` : steps.length >= 2 ? "intent" : "single_tool", simIn, executors, stateOf) : null;
  // [2026-10-24 02:02 AM Johnny Chu - Chu Hoàng Anh] owner screenshot 02:0x: two JOBS of one sentence (search, then Word) are steps, not two candidates for one job ⇒ never "close call, ask again"
  const twoJobs = steps.length >= 2 && hits.length >= 2 && steps.some((x) => x.executor === hits[0]!.executor) && steps.some((x) => x.executor === hits[1]!.executor);
  return { contract: "try-intent@1.2.0", text_chars: t.length, hits, ambiguous: ambiguous && !twoJobs, ledger_entry: ledger, kind: steps.length >= 2 ? "multi" : hits.length ? "one" : "none", steps: steps.length >= 2 ? steps : [], skills, recipes: top, sim };
}
