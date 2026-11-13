/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (doc 55 §4, D132-23) — the Turn Context adherence numbers reach ops-day and the "memory" level;
// < 200 measured turns changes nothing; the support snapshot is dropped once expired, the rest of the diagnostic stays.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeOpsMetrics } from "./ops-day.js";
import { levelsOf, type AgenticStatic, type AgenticWindow } from "./ops-level.js";
import { emptySummary } from "../agent/turn-context/adherence-load.js";
import { withoutExpiredSnapshot } from "../agent/turn-context/diag.js";
import { normalizeTurnContextSettings } from "../agent/turn-context/settings.js";
import { TURN_CONTEXT_DEFAULTS } from "../agent/turn-context/types.js";

const ST: AgenticStatic = { quest_runner: true, plan_schema: true, tool_registry: true, replan_handled: true, review_fail_closed: true, session_compact: true, tool_drop_reasons: 5, skills_with_delegation: 1 };
const W = (o: Partial<AgenticWindow> = {}): AgenticWindow => ({
  days_measured: 7, stable_days: 0, jobs_real: 10, jobs_no_rescue_rate: 0.9, duration_p95_min: 5, plan_first_valid_rate: 0.9, replans: 1, replan_rate: 0.1, mcp_steps_receipt_rate: 1,
  tool_error_rate: 0.01, context_c_min: 3, journal_rows_per_job: 1, feedback_count: 10, feedback_score: 0.8, lessons_to_draft: 1, review_unsure_rate: 0.01, ...o,
});

describe("ops-day — tc metrics", () => {
  it("the summary becomes tc_* metrics; no summary ⇒ zeros / null, the old metrics unchanged", () => {
    const tc = { ...emptySummary(), turns: 40, scored: 38, pass: 90, fail: 10, rate: 0.9, by_check: { "TCA-1": { pass: 30, fail: 2 } }, ref_hallucination: 1, asked_known: 3, truncated: 4, source_unavailable: 2 };
    const m = computeOpsMetrics({ day: "2026-10-24", turns: [], jobs: [], orch: null, tc });
    assert.deepEqual([m.tc_turns, m.tc_adherence_rate, m.tc_check_rates?.["TCA-1"], m.tc_ref_hallucination, m.tc_asked_known, m.tc_truncated_rate], [40, 0.9, 0.938, 1, 3, 0.1]);
    const none = computeOpsMetrics({ day: "2026-10-24", turns: [], jobs: [], orch: null });
    assert.deepEqual([none.tc_turns, none.tc_adherence_rate, none.tc_check_rates], [0, null, null]);
    // [2026-10-24 07:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 T132-09 — tokens with / without a Turn Context
    const withTok = computeOpsMetrics({ day: "d", turns: [], jobs: [], orch: null, tc: { ...tc, tokens_in_p50: 90000, tokens_in_p95: 130000, baseline_turns: 12, baseline_tokens_in_avg: 110000 } });
    assert.deepEqual([withTok.tc_tokens_in_p50, withTok.tc_tokens_in_p95, withTok.tc_baseline_turns, withTok.tc_baseline_tokens_in_avg], [90000, 130000, 12, 110000]);
    assert.deepEqual([none.tc_tokens_in_p50, none.tc_baseline_turns, none.tc_baseline_tokens_in_avg], [null, 0, null]);
  });
});

describe("ops-level — memory needs adherence once measured", () => {
  it("M3 without tc data stays M3 (no data ⇒ no effect)", () => {
    assert.equal(levelsOf(ST, W()).memory, 3);
    assert.equal(levelsOf(ST, W({ tc_turns: 150, tc_adherence_rate: 0.5 })).memory, 3);
  });
  it("≥ 200 turns: < 0.90 caps at M2; ≥ 0.90 keeps M3; M4 needs ≥ 0.97 and no invented code", () => {
    assert.equal(levelsOf(ST, W({ tc_turns: 300, tc_adherence_rate: 0.85 })).memory, 2);
    assert.equal(levelsOf(ST, W({ tc_turns: 300, tc_adherence_rate: 0.92 })).memory, 3);
    assert.equal(levelsOf(ST, W({ stable_days: 14, tc_turns: 300, tc_adherence_rate: 0.95 })).memory, 3);
    assert.equal(levelsOf(ST, W({ stable_days: 14, tc_turns: 300, tc_adherence_rate: 0.98, tc_ref_hallucination: 1 })).memory, 3);
    assert.equal(levelsOf(ST, W({ stable_days: 14, tc_turns: 300, tc_adherence_rate: 0.98, tc_ref_hallucination: 0 })).memory, 4);
  });
});

describe("support snapshot + defaults (D132-21 / D132-22)", () => {
  it("an expired snapshot is removed, a live one and the rest of the diagnostic stay", () => {
    const meta = (until: string) => JSON.stringify({ skill_probe: { x: 1 }, turn_context: { route: "direct:read_document", snapshot: "<TurnContext/>", snapshot_until: until } });
    const now = Date.parse("2026-10-24T10:00:00.000Z");
    const out = JSON.parse(withoutExpiredSnapshot(meta("2026-10-24T09:00:00.000Z"), now)!);
    assert.deepEqual(out, { skill_probe: { x: 1 }, turn_context: { route: "direct:read_document" } });
    assert.equal(withoutExpiredSnapshot(meta("2026-10-24T11:00:00.000Z"), now), null);
    assert.equal(withoutExpiredSnapshot("{bad", now), null);
  });
  it("diagnostics kept 168 h by default; snapshot off by default and clamped to 0…168", () => {
    assert.deepEqual([TURN_CONTEXT_DEFAULTS.diagRetentionH, TURN_CONTEXT_DEFAULTS.snapshotH], [168, 0]);
    assert.equal(normalizeTurnContextSettings({ snapshotH: 999 }).snapshotH, 168);
    assert.equal(normalizeTurnContextSettings({ snapshotH: "x" }).snapshotH, 0);
  });
});
