// @axis twin-agent-axis@1 surface channel
/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 11:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-2 (D130-11/13/14, R-AGENTIC-CELL AC-18/20) — new file.
//
// The cell's BUILT-IN skills: 50 composite recipes in 8 job scenarios × 4 stages (doc 52), data generated into builtin-skills.data.ts from the executor
// registry. They are the "built-in" tier of the skill order (number → tenant → built-in → site, doc 122).
//
// How they are used in W2 (deliberately conservative):
//   - they are NEVER pinned to a chat turn (their trigger words are short — "báo cáo word" — and would pull an ordinary sentence into a research recipe);
//   - when a background job is already being planned and no tenant skill leads it, ≤ 2 built-ins whose triggers hit the sentence AND whose every tool is
//     available go into the planner prompt as "MẪU QUY TRÌNH gợi ý" (CC-7: a DAG hint; the planner still writes plan@2, the Gate Engine still checks);
//   - a tenant who wants a different recipe forks one (skillMd ⇒ a SKILL.md body for the site's skill editor).
// `SKILL_BUILTIN=off` (env) or `DISPATCH=off` ⇒ no hint at all (q46 prompt).
import { dispatchMode } from "../jobs/dispatch.js";
import { COMPOSE_EXECUTOR } from "../jobs/quest-contracts.js";
import { BUILTIN_SCENARIOS, BUILTIN_SKILL_ROWS } from "./builtin-skills.data.js";
import { matchSkillCandidates, SKILL_PLAN_CONTRACT, type SkillPlan } from "./skill-plan.js";
import { hasOrMerged } from "../agent/tools/core-toolset.js"; // [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9

export type BuiltinSkill = (typeof BUILTIN_SKILL_ROWS)[number];
export type BuiltinScenarioId = keyof typeof BUILTIN_SCENARIOS;
export const BUILTIN_SKILLS: readonly BuiltinSkill[] = BUILTIN_SKILL_ROWS;
export const BUILTIN_HINTS_MAX = 2;

export function builtinSkillsOn(): boolean {
  return dispatchMode() === "on" && (process.env.SKILL_BUILTIN ?? "on").trim().toLowerCase() !== "off";
}

/** a built-in skill as a skill-plan@1 (for the matcher and for the same views a tenant skill uses) */
export function builtinPlan(s: BuiltinSkill): SkillPlan {
  return {
    contract: SKILL_PLAN_CONTRACT,
    name: s.name,
    version: 1,
    body_hash: "",
    triggers: [...s.triggers, s.label],
    sources: [],
    steps: s.steps.map((x) => ({ n: x.n, say: x.say, tool: x.tool })),
    output: { kind: s.output as SkillPlan["output"]["kind"], columns: [] },
    sources_mode: "prefer",
    window: "",
    forbid: [],
    unresolved: [],
    est_steps: s.steps.length,
    by: "rules",
  };
}

/** ≤ 2 built-ins for the planner: triggers hit the sentence (phrase or ≥ 60 % words) and every step tool is available in this turn */
export function builtinSkillHints(text: string, available: ReadonlySet<string>, max = BUILTIN_HINTS_MAX): BuiltinSkill[] {
  if (!builtinSkillsOn() || !text.trim()) return [];
  // a compose step (executor model.compose.text, tool "") needs no tool — the model writes (PHASE-0.130 W5)
  // [2026-11-13 12:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — CORE_TOOLSET: tool đã gộp (search_arxiv…) coi như có khi tool thay nó (web_search) có trong lượt; bước việc nền vẫn chạy tool cũ
  const usable = BUILTIN_SKILLS.filter((s) => s.steps.every((x) => x.executor === COMPOSE_EXECUTOR || hasOrMerged(available, x.tool)));
  // [2026-10-24 01:44 AM Johnny Chu - Chu Hoàng Anh] exact trigger PHRASE only: the folded word match took "chị" for "chi" (thu chi) and hinted a weekly summary for one ledger row (owner screenshot 01:3x)
  const hits = matchSkillCandidates(text, usable.map(builtinPlan), max).filter((h) => h.strength === "phrase");
  return hits.map((h) => usable.find((s) => s.name === h.name)!).filter(Boolean);
}

/**
 * [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (supreme) — the built-in skill this sentence names FIRST, when every step of it looks up / reads / writes / makes a
 * file (`direct_first`, set by the catalog generator): the chat turn does it at once (Markdown result + the file tool), the planner never opens. null = no such skill.
 */
export function builtinDirectFirst(text: string, available: ReadonlySet<string>): BuiltinSkill | null {
  const [top] = builtinSkillHints(text, available);
  return top?.direct_first ? top : null;
}

/** the planner lines of the hints (executor ids = the catalog's, so the planner can copy them) */
export function builtinHintLines(hints: readonly BuiltinSkill[]): string[] {
  if (!hints.length) return [];
  return [
    "MẪU QUY TRÌNH CÓ SẴN (skill built-in của cell — GỢI Ý, không bắt buộc; chỉ dùng khi đúng việc chủ nhờ, bỏ bước chủ không cần):",
    ...hints.map((s) => `- ${s.label}: ${s.steps.map((x) => `${x.n}. ${x.say} [${x.executor}${x.role === "executor" ? " ⚡" : ` · vai ${x.role}`}]`).join(" → ")}`),
  ];
}

/** the scenario lanes for a view (8 × 4) */
export function builtinScenarioLanes(): { id: string; label: string; stages: { id: string; label: string; skills: string[] }[] }[] {
  return Object.entries(BUILTIN_SCENARIOS).map(([id, sc]) => ({
    id,
    label: sc.label,
    stages: sc.stages.map((st) => ({ id: st, label: (sc.stage_vi as Record<string, string>)[st] ?? st, skills: BUILTIN_SKILLS.filter((s) => s.scenario === id && s.stage === st).map((s) => s.name) })),
  }));
}

/**
 * [2026-10-24 12:22 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W3-3 (D130-12: drag-drop only to reorder the steps of a built-in skill being forked) — `order` = the old step
 * numbers in the new order (a permutation of 1..n; null when it is not one). Steps are renumbered 1..n.
 */
export function reorderedSkill(s: BuiltinSkill, order: readonly number[] | null | undefined): BuiltinSkill | null {
  if (!order || order.length === 0) return s;
  const n = s.steps.length;
  if (order.length !== n || new Set(order).size !== n || order.some((k) => !Number.isInteger(k) || k < 1 || k > n)) return null;
  const steps = order.map((k, i) => ({ ...s.steps[k - 1]!, n: i + 1 }));
  return { ...s, steps } as unknown as BuiltinSkill;
}

/** the fork name on the site (skills.propose: ^[a-z0-9][a-z0-9-]{1,60}$) */
export const forkNameOf = (s: Pick<BuiltinSkill, "name">): string => `my-${s.name.replace(/[._]/g, "-")}`.slice(0, 60);

/** the body without the frontmatter (skills.propose writes its own frontmatter) */
export function skillMdBody(s: BuiltinSkill): string {
  const md = skillMd(s);
  const end = md.indexOf("\n---\n", 4);
  return end >= 0 ? md.slice(end + 5) : md;
}

/** a SKILL.md body (Agent Skills frontmatter, flat bizcity.* metadata — 0.127 SK6) to FORK a built-in into a tenant skill */
export function skillMd(s: BuiltinSkill): string {
  const tools = [...new Set(s.steps.map((x) => x.tool).filter(Boolean))];
  return [
    "---",
    `name: ${s.name.replace(/\./g, "-")}`,
    `description: ${s.label}`,
    `allowed-tools: ${tools.join(" ")}`,
    "metadata:",
    `  bizcity.scenario: ${s.scenario}`,
    `  bizcity.stage: ${s.stage}`,
    `  bizcity.steps: ${s.steps.map((x) => `${x.executor}@${x.role}`).join(" > ")}`,
    `  bizcity.output: ${s.product}`,
    "  bizcity.tier: builtin-fork",
    "---",
    `# ${s.label}`,
    "",
    "## Khi nào dùng",
    `Nếu tôi yêu cầu: ${s.triggers.join(" · ")}`,
    "",
    "## Cách làm",
    ...s.steps.map((x) => `${x.n}. ${x.say}`),
    "",
    "## Tiêu chí đạt",
    "- Mọi số liệu có nguồn (đường link hoặc mã sổ); không bịa.",
    "- File ra có phiên bản; sửa thì giữ cùng họ tệp.",
    "",
  ].join("\n");
}
