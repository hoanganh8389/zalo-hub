/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B4 / U6 — new file. Bảng mức M0–M4 của 30-SCOREBOARD-MATURITY §4, port THUẦN.
// Dashboard ① đọc mức từ route /api/ops/scoreboard (không có bản sao ở web); bảng mức được ghim bằng fixture s127/agentic-scoreboard.v1.json (cases) — đổi luật mức thì đổi fixture cùng lúc. [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] sửa chú thích cho đúng

import { z } from "zod";

export const CAPABILITIES = ["autonomy", "planning", "tools", "memory", "feedback"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export type Levels = Record<Capability, number>;

/** what the CODE has (from `brain:scoreboard`, counted by tagged tests) — null = unknown (no baseline packaged) ⇒ treated as "no" */
export type AgenticStatic = {
  quest_runner: boolean;
  plan_schema: boolean;
  tool_registry: boolean;
  replan_handled: boolean;
  review_fail_closed: boolean;
  session_compact: boolean;
  tool_drop_reasons: number;
  skills_with_delegation: number;
};

/** the numbers of a window of days (one day or 7 / 30 summed); null = not measured in that window */
export type AgenticWindow = {
  days_measured: number;
  stable_days: number;
  jobs_real: number;
  jobs_no_rescue_rate: number | null;
  duration_p95_min: number | null;
  plan_first_valid_rate: number | null;
  replans: number;
  replan_rate: number | null;
  mcp_steps_receipt_rate: number | null;
  tool_error_rate: number | null;
  context_c_min: number | null;
  journal_rows_per_job: number | null;
  feedback_count: number;
  feedback_score: number | null;
  lessons_to_draft: number;
  review_unsure_rate: number | null;
  // [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23) — optional so older windows / fakes stay valid; < 200 turns ⇒ not enough data, no effect
  tc_turns?: number;
  tc_adherence_rate?: number | null;
  tc_ref_hallucination?: number;
};

const ge = (v: number | null, t: number): boolean => v !== null && v >= t;
const le = (v: number | null, t: number): boolean => v !== null && v <= t;

/** M0–M4 per capability (30 §4). Every rule is monotone: a higher level needs every condition of the lower one. */
export function levelsOf(s: AgenticStatic | null, w: AgenticWindow): Levels {
  const st: AgenticStatic = s ?? { quest_runner: false, plan_schema: false, tool_registry: false, replan_handled: false, review_fail_closed: false, session_compact: false, tool_drop_reasons: 0, skills_with_delegation: 0 };
  const autonomy = (() => {
    if (!st.quest_runner) return 0;
    let m = 2; // lease + gate + safe default have code (0.125 Q1.7)
    if (m === 2 && ge(w.jobs_no_rescue_rate, 0.7) && w.jobs_real >= 20 && le(w.duration_p95_min, 5)) m = 3;
    if (m === 3 && w.stable_days >= 14) m = 4;
    return m;
  })();
  const planning = (() => {
    if (!st.quest_runner) return 0;
    let m = 1;
    if (st.plan_schema) m = 2;
    if (m === 2 && ge(w.plan_first_valid_rate, 0.8) && st.replan_handled && w.replans >= 1) m = 3;
    if (m === 3 && st.skills_with_delegation >= 3 && le(w.replan_rate, 0.1)) m = 4;
    return m;
  })();
  const tools = (() => {
    if (!st.tool_registry) return 0;
    let m = 2; // registry + gates + receipts have code
    if (st.tool_drop_reasons >= 13 && ge(w.mcp_steps_receipt_rate, 1) && le(w.tool_error_rate, 0.02)) m = 3;
    if (m === 3 && w.stable_days >= 14) m = 4;
    return m;
  })();
  const memory = (() => {
    let m = 1; // history + summary exist
    if (st.session_compact) m = 2;
    // [2026-10-24 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1 doc 55 §4, D132-23) — enough Turn Context turns ⇒ M3 needs ≥ 0.90 adherence, M4 ≥ 0.97 and no invented code
    const tcMeasured = (w.tc_turns ?? 0) >= 200;
    const tcM3 = !tcMeasured || ge(w.tc_adherence_rate ?? null, 0.9);
    const tcM4 = !tcMeasured || (ge(w.tc_adherence_rate ?? null, 0.97) && (w.tc_ref_hallucination ?? 0) === 0);
    if (m === 2 && ge(w.context_c_min, 3) && ge(w.journal_rows_per_job, 1) && w.days_measured >= 7 && tcM3) m = 3;
    if (m === 3 && w.stable_days >= 14 && tcM4) m = 4;
    return m;
  })();
  const feedback = (() => {
    let m = 1; // code gate + reviewer
    if (st.review_fail_closed) m = 2;
    if (m === 2 && w.feedback_count >= 10 && ge(w.feedback_score, 0.6) && w.lessons_to_draft >= 1) m = 3;
    if (m === 3 && le(w.review_unsure_rate, 0.05) && w.stable_days >= 14) m = 4;
    return m;
  })();
  return { autonomy, planning, tools, memory, feedback };
}

/** Q127-5: the published level = the LOWEST capability (the bottleneck) */
export const publishedLevel = (l: Levels): number => Math.min(...CAPABILITIES.map((c) => l[c]));

// [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 — agentic-scoreboard@1 (GET /api/ops/scoreboard) schema + its one rule; fixture
// contracts/fixtures/s127/agentic-scoreboard.v1.json also pins the level table of levelsOf (golden cases: flags + 7-day window ⇒ levels).
const lvl = z.number().int().min(0).max(4);
export const agenticScoreboardSchema = z
  .object({
    contract: z.literal("agentic-scoreboard@1.0.0"),
    window: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days_measured: z.number().int().min(0) }).strict(),
    capabilities: z.tuple([z.literal("autonomy"), z.literal("planning"), z.literal("tools"), z.literal("memory"), z.literal("feedback")]),
    levels: z.object({ autonomy: lvl, planning: lvl, tools: lvl, memory: lvl, feedback: lvl }).strict(),
    published_level: lvl,
    static: z.record(z.string(), z.union([z.boolean(), z.number().int().min(0)])),
    metrics: z.record(z.string(), z.unknown()),
  })
  .strict();
export function scoreboardProblems(s: z.infer<typeof agenticScoreboardSchema>): string[] {
  return s.published_level === publishedLevel(s.levels) ? [] : ["published_not_lowest"];
}

/**
 * [2026-10-21 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B5/B9 — what the cell's CODE has today. The runtime never reads docs/ (scoreboard.json lives there),
 * so the dashboard reads this constant; `brain:scoreboard --check` fails when a flag says true but its tagged test (`@scoreboard:<flag>`) is missing.
 * Flip a flag in the SAME change that lands the feature + its tagged test.
 */
export const AGENTIC_STATIC: AgenticStatic = {
  quest_runner: true, // 0.125 Q1–C3: background runner, lease, checkpoint, owner gate, inbox
  plan_schema: true, // plan@1 + planProblems + job-contract@1.1
  tool_registry: true, // executor-registry@1 + 14 drop gates
  replan_handled: true, // S127-B14 — [2026-10-21 10:46 PM Johnny Chu - Chu Hoàng Anh] quest-replan.ts: reviewer `replan` ⇒ one added step (tests Q127-RP1/RP2)
  review_fail_closed: true, // S127-B13 — review@1.1.0 `unsure` never passes (tests @scoreboard:review_fail_closed in quest-planner.test.ts + quest-runner.test.ts)
  session_compact: true, // S127-B11 — src/conversation/session-compact.ts + migration 059 (test @scoreboard:session_compact in src/agent/intake/intake.test.ts)
  tool_drop_reasons: 14, // S127-B3: every gate of listAvailableTools names itself (TOOL_DROP_GATES)
  skills_with_delegation: 3, // [2026-10-22 12:14 AM Johnny Chu - Chu Hoàng Anh] S127-B20 / C6 — tom-tat-tai-lieu · ke-hoach-hoc-tap · bao-cao-tien-do ship a ```delegation block (quest-delegation.test.ts reads them)
};
