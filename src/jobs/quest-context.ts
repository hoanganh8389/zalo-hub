// @axis twin-agent-axis@1 surface zalo_personal
import { skillPlanSchema, type SkillPlan, type SkillSourceGuard } from "../skills/skill-plan.js";
import type { CatalogEntry } from "./quest-catalog.js";
import { skillBodySchema, type SkillBody } from "../skills/skill-body.js"; // [2026-10-22 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2

/**
 * PHASE-0.125 Phase B (chủ chốt 2026-10-20) — what a background job carries so every step stays on course:
 *   - skill   : the approved skill the owner's sentence pinned (B2). The planner follows its steps; every step turn gets back its source guard
 *               (axis.skillPinned ⇒ web_search / web_fetch / create_excel_file enforce sources + window, like a chat turn with that skill);
 *   - context : the owner's own words, the last chat lines, and the newest rows of the owner's CLIENT journal (B3, R-JOURNAL: the record is the
 *               journal row) — read ONCE when the job starts, kept in contract `inputs` so a resumed job (restart) still has them.
 * Everything here is pure; the journal read itself is a QuestDeps road (quest-live.ts).
 */
// [2026-10-20 10:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 B2/B3 — new file.

// [2026-10-22 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2 — `body` = the approved SKILL.md body (pinned version, clipped to QUEST_SKILL_BODY_MAX), read once
// when the job starts and kept in the contract so a resumed job still has it; every step reads it in `<skill name ban>`. Absent ⇒ the plan cache road as before.
export type QuestSkill = { name: string; version: number; plan: SkillPlan; user_urls: string[]; body?: SkillBody };
/** `requester` (PHASE-0.125 Q1.7, Q125-16): the display name of the person who gave the job — questions name them */
/** `asks` (Q1.7 C2, Q125-17): what the request left open + the assumption in use; `answer` = what the owner filled in on the Quest Map */
export type QuestAskCtx = { id: string; q: string; suggest: string; answer: string | null };
export type QuestContext = { request: string; recent: string[]; journal: string[]; requester?: string; asks?: QuestAskCtx[] };

export const QUEST_REQUEST_MAX = 1200;
export const QUEST_JOURNAL_LINES = 8;
export const QUEST_JOURNAL_LINE_MAX = 160;
export const QUEST_STEP_JOURNAL_LINES = 5;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const OUTPUT_SAY: Record<SkillPlan["output"]["kind"], string> = { text: "trả lời bằng chữ", xlsx: "file Excel", csv: "file CSV", docx: "file Word", pdf: "file PDF" };

export function questSkillOf(plan: SkillPlan, userUrls: readonly string[], body?: SkillBody | null): QuestSkill {
  // S127-SK2: a body of another version than the plan is never kept (exactly the pinned version)
  const b = body && body.version === plan.version && skillBodySchema.safeParse(body).success ? body : null;
  return { name: plan.name, version: plan.version, plan, user_urls: [...userUrls].slice(0, 20), ...(b ? { body: b } : {}) };
}

/** a skill that is a multi-step job on its own (B2): ≥ 2 steps */
export const skillIsMultiStep = (plan: SkillPlan | null): plan is SkillPlan => !!plan && plan.steps.length >= 2;

/** the skill's own steps as the planner reads them: each step's tool mapped to the catalog entry that owns it (pure) */
export function skillGuideLines(plan: SkillPlan, catalog: readonly CatalogEntry[]): string[] {
  // [2026-10-22 12:08 AM Johnny Chu - Chu Hoàng Anh] S127-B20 (doc 57 §2.2) — a skill with `delegation`: the planner gets the PIECES (one line each), not the step names
  if (plan.delegation?.length) {
    const out = [
      `SKILL CHỦ ĐÃ DUYỆT «${plan.name}» (v${plan.version}) có MỤC UỶ QUYỀN — kế hoạch PHẢI theo các mảnh này, mỗi mảnh một bước cùng nhóm (có thể gộp mảnh liền nhau cùng nhóm), giữ thứ tự phụ thuộc, KHÔNG thêm mảnh ngoài danh sách (trừ bước ghép):`,
    ];
    for (const p of plan.delegation) out.push(`- Mảnh ${p.piece} [nhóm ${p.group}${p.output ? ` → ${p.output}` : ""}]: ${clip(p.goal, 200)}${p.bounds ? ` · giới hạn: ${clip(p.bounds, 120)}` : ""}${p.depends_on.length ? ` · sau: ${p.depends_on.join(", ")}` : ""}`);
    out.push(...skillRuleLines(plan));
    return out;
  }
  const out = [`SKILL CHỦ ĐÃ DUYỆT «${plan.name}» (v${plan.version}) — LÀM THEO đúng các bước của skill (gộp / tách cho khớp danh mục, không bỏ bước, không thêm việc):`];
  for (const s of plan.steps.slice(0, 10)) {
    const e = s.tool ? catalog.find((c) => c.tools.includes(s.tool)) : undefined;
    out.push(`- Bước ${s.n}: ${clip(s.say, 160)}${e ? ` [→ ${e.id}]` : s.tool ? ` [công cụ ${s.tool}]` : ""}`);
  }
  out.push(...skillRuleLines(plan));
  return out;
}

/** the rules of a skill every step keeps (sources, window, the delivery format, the "don'ts") — short, pure */
export function skillRuleLines(plan: SkillPlan): string[] {
  const out: string[] = [];
  if (plan.sources.length) out.push(plan.sources_mode === "prefer" ? `- Ưu tiên nguồn: ${plan.sources.slice(0, 8).join(", ")}; nguồn ngoài danh sách thì ghi rõ.` : `- Chỉ dùng nguồn: ${plan.sources.slice(0, 8).join(", ")} (công cụ tìm / đọc tự giới hạn).`);
  if (plan.window) out.push(`- Chỉ lấy thông tin ${plan.window} gần đây.`);
  if (plan.output.kind !== "text") out.push(`- Kết quả cuối là ${OUTPUT_SAY[plan.output.kind]}${plan.output.columns.length ? ` với các cột: ${plan.output.columns.slice(0, 12).join(" · ")}` : ""}.`);
  for (const f of plan.forbid.slice(0, 4)) out.push(`- Không: ${clip(f, 120)}`);
  return out;
}

/** the source guard a step turn gets back (same shape the chat turn sets in agent-loop) */
export function skillGuardOf(s: QuestSkill): SkillSourceGuard {
  return { name: s.name, sources: [...s.plan.sources], mode: s.plan.sources_mode, window: s.plan.window, userUrls: [...s.user_urls], blockedFetch: 0, droppedRows: 0, userSourceUsed: 0 };
}

/** journal.find items ⇒ short lines `#id · kind · date · title — summary` (pure; never phones / ids beyond the entry id) */
/**
 * [2026-10-22 04:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-3 — the owner's 👎 / "sửa" on earlier jobs (journal `job.feedback`, role lesson) come BACK when the next
 * job is planned: ≤ 3 newest, first in the job's journal context (planner + every step's <so_ghi_chep>). A 👍 is not a lesson. Pure.
 */
export const QUEST_LESSONS_MAX = 3;
export function lessonLines(items: readonly unknown[]): string[] {
  const down = items.filter((it) => !!it && typeof it === "object" && typeof (it as { title?: unknown }).title === "string" && (it as { title: string }).title.startsWith("👎"));
  return journalLines(down).slice(0, QUEST_LESSONS_MAX).map((l) => `Bài học (chủ chê việc trước): ${l}`);
}

export function journalLines(items: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const r = it as { entry_id?: unknown; kind?: unknown; title?: unknown; doc_date?: unknown; card?: unknown };
    const title = typeof r.title === "string" ? r.title.trim() : "";
    if (typeof r.entry_id !== "number" || !title) continue;
    const card = r.card && typeof r.card === "object" ? (r.card as { summary?: unknown }) : {};
    const sum = typeof card.summary === "string" ? card.summary.trim() : "";
    const line = [`#${r.entry_id}`, typeof r.kind === "string" ? r.kind : "", typeof r.doc_date === "string" ? r.doc_date.slice(0, 10) : "", title].filter(Boolean).join(" · ") + (sum ? ` — ${sum}` : "");
    out.push(clip(line.replace(/\s+/g, " ").replace(/(?<!\d)(?:\+?84|0)\d{8,10}(?!\d)/g, "***"), QUEST_JOURNAL_LINE_MAX));
    if (out.length >= QUEST_JOURNAL_LINES) break;
  }
  return out;
}

export function questContextOf(request: string, recent: readonly string[], journal: readonly string[], requester = "", asks: readonly QuestAskCtx[] = []): QuestContext {
  return { request: clip(request.trim(), QUEST_REQUEST_MAX), recent: recent.slice(-4).map((r) => clip(r, 300)), journal: journal.slice(0, QUEST_JOURNAL_LINES), ...(requester.trim() ? { requester: requester.trim().slice(0, 60) } : {}), ...(asks.length ? { asks: asks.slice(0, 3).map((a) => ({ ...a })) } : {}) };
}

/** contract `inputs` ⇒ skill + context (a job made before Phase B has neither: null skill, empty context) */
export function questExtrasOf(inputs: Record<string, unknown>): { skill: QuestSkill | null; context: QuestContext } {
  const raw = inputs.skill as { plan?: unknown; user_urls?: unknown; body?: unknown } | undefined;
  const p = raw ? skillPlanSchema.safeParse(raw.plan) : null;
  const body = raw?.body ? skillBodySchema.safeParse(raw.body) : null; // S127-SK2: the body kept at job start
  const skill = p?.success ? questSkillOf(p.data, Array.isArray(raw!.user_urls) ? raw!.user_urls.filter((u): u is string => typeof u === "string") : [], body?.success ? body.data : null) : null;
  const c = (inputs.context ?? {}) as { request?: unknown; recent?: unknown; journal?: unknown };
  const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { skill, context: { request: typeof c.request === "string" ? c.request : "", recent: strs(c.recent), journal: strs(c.journal), ...(typeof (c as { requester?: unknown }).requester === "string" ? { requester: String((c as { requester?: unknown }).requester).slice(0, 60) } : {}), ...(asksOf((c as { asks?: unknown }).asks).length ? { asks: asksOf((c as { asks?: unknown }).asks) } : {}) } };
}

function asksOf(v: unknown): QuestAskCtx[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((a): a is QuestAskCtx => !!a && typeof (a as QuestAskCtx).id === "string" && typeof (a as QuestAskCtx).q === "string" && typeof (a as QuestAskCtx).suggest === "string")
    .slice(0, 3)
    .map((a) => ({ id: a.id.slice(0, 8), q: a.q.slice(0, 160), suggest: a.suggest.slice(0, 160), answer: typeof a.answer === "string" ? a.answer.slice(0, 300) : null }));
}
