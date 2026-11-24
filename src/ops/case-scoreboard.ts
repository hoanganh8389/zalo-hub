/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B15 (doc 50 §2–§3, doc 55 §5, doc 56 §7, fixture case-feedback.v1.json scoreboard_response) — new file.
//
// The case scoreboard of the cell: `caseScore` / `verdict` / `userSuccess` are copied AS IS from
// core/channel-gateway/docs/PHASE-0.145-VAULT-BATCH-FIND-ALL/tools/PHASE-0.145-scoreboard.mjs (same self-test cases in case-scoreboard.test.ts) +
// a reader of audit_log action='case.feedback' inside FEEDBACK_DAYS_MAX (ops-feedback.ts), with an optional survey-round filter, a by-role split
// (D145-17: every role counts the same; only shown apart) and `mine` (the latest verdict per case of one principal). Codes + numbers only.
import { getDb, type SqlParam } from "../db/index.js";
import { CASE_FEEDBACK_ACTION, CASE_IDS, DEFAULT_ROUND, type CaseFeedbackDetail } from "./case-feedback.js";
import type { OpsScope } from "./ops-day.js";
import { FEEDBACK_DAYS_MAX } from "./ops-feedback.js";

const WEIGHTS = { C1: 25, C2: 15, C3: 20, C4: 10, C5: 10, C6: 10, C7: 5, C8: 5 };
const REQUIRED = ["C1", "C2", "C3"];
const GATE: Record<string, number> = { P0: 85, P1: 80 };
export const P1_CASES: readonly string[] = ["B145-27", "B145-30", "B145-31", "B145-32", "B145-37"]; // [2026-10-28 01:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G: 37 is P1

export type Marks = Partial<Record<keyof typeof WEIGHTS, number | null>>;

/** doc 50 §2 — điểm trên tiêu chí đã đo, chuẩn về 100; null khi chưa đo gì. */
export function caseScore(marks: Marks | null | undefined): number | null {
  let got = 0, max = 0;
  for (const [c, w] of Object.entries(WEIGHTS)) {
    const m = marks?.[c as keyof typeof WEIGHTS];
    if (m === null || m === undefined) continue;
    if (!Number.isFinite(m) || m < 0 || m > 5) throw new Error(`mark ${c}=${m} ngoài 0..5`);
    got += (w * m) / 5; max += w;
  }
  return max === 0 ? null : Math.round((100 * got) / max * 10) / 10;
}

export type CaseRun = { priority?: string; marks?: Marks; fatal?: boolean };
export type CaseVerdict = { score: number | null; status: "FATAL" | "NOT_MEASURED" | "INCOMPLETE" | "PASS" | "FAIL"; note?: string };

export function verdict(run: CaseRun): CaseVerdict {
  const score = caseScore(run.marks);
  if (run.fatal) return { score, status: "FATAL" };
  const missing = REQUIRED.filter((c) => run.marks?.[c as keyof typeof WEIGHTS] === null || run.marks?.[c as keyof typeof WEIGHTS] === undefined);
  if (score === null) return { score, status: "NOT_MEASURED" };
  if (missing.length) return { score, status: "INCOMPLETE", note: "chưa đo " + missing.join(",") };
  return { score, status: score >= (GATE[run.priority ?? "P0"] ?? GATE.P0!) ? "PASS" : "FAIL" };
}

export type FeedbackVote = { principal: string; verdict: string; at: string; run_kind: string; turn_ref?: string | null; reasons?: readonly string[] };
export type UserSuccess = { votes: number; rate: number | null; low_confidence: boolean; alarm: boolean };

/** doc 55 §5 — phiếu mới nhất mỗi principal; up=1, fix=0.5, down=0; trọng số 1 có turn_ref, 0.5 unlinked; chỉ user|qa. */
export function userSuccess(feedbacks: readonly FeedbackVote[]): UserSuccess {
  const last = new Map<string, FeedbackVote>();
  for (const f of [...feedbacks].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    if (f.run_kind !== "user" && f.run_kind !== "qa") continue;
    last.set(f.principal, f);
  }
  let num = 0, den = 0;
  for (const f of last.values()) {
    const w = f.turn_ref ? 1 : 0.5;
    num += w * (f.verdict === "up" ? 1 : f.verdict === "fix" ? 0.5 : 0);
    den += w;
  }
  const votes = last.size;
  return { votes, rate: den ? Math.round((1000 * num) / den) / 10 : null, low_confidence: votes < 5, alarm: [...last.values()].some((f) => f.verdict === "down" && (f.reasons || []).some((r) => r === "sai_ket_qua" || r === "thay_tai_lieu_nguoi_khac")) };
}

/* ───────── reader + view ───────── */

export type FeedbackRow = FeedbackVote & { id: number; tenant_id: number; account_id: string; case: string; round: string; role: string; channel: string };
export type CaseRow = { case: string; votes: number; rate: number | null; low_confidence: boolean; alarm: boolean; by_role: Record<string, { votes: number; rate: number | null }> };
export type CaseScoreboard = { days: number; round: string | null; total: number; cases: CaseRow[]; mine: Record<string, string> };

/** PURE — one audit row ⇒ a vote (null when unreadable / not this contract) */
export function feedbackRowOf(r: { id: number; tenant_id: number; account_id: string; detail: string; created_at: string }): FeedbackRow | null {
  try {
    const d = JSON.parse(r.detail) as Partial<CaseFeedbackDetail>;
    if (d.contract !== "case-feedback@1" || typeof d.case !== "string" || typeof d.principal !== "string" || typeof d.verdict !== "string") return null;
    return {
      id: Number(r.id),
      tenant_id: Number(r.tenant_id),
      account_id: r.account_id,
      case: d.case,
      principal: d.principal,
      verdict: d.verdict,
      at: typeof d.at === "string" ? d.at : r.created_at,
      run_kind: d.run_kind ?? "user",
      turn_ref: d.turn_ref ?? null,
      reasons: Array.isArray(d.reasons) ? d.reasons : [],
      round: d.round ?? DEFAULT_ROUND,
      role: d.principal_role ?? d.survey?.respondent_role ?? "unknown",
      channel: d.channel ?? "",
    };
  } catch {
    return null;
  }
}

/** PURE — the scoreboard of a set of votes (fixture `scoreboard_response`); cases without a vote are left out */
export function buildCaseScoreboard(rows: readonly FeedbackRow[], o: { days: number; round?: string | null; principal?: string | null }): CaseScoreboard {
  const inRound = o.round ? rows.filter((r) => r.round === o.round) : rows;
  const byCase = new Map<string, FeedbackRow[]>();
  for (const r of inRound) byCase.set(r.case, [...(byCase.get(r.case) ?? []), r]);
  const cases: CaseRow[] = [];
  for (const id of CASE_IDS) {
    const list = byCase.get(id);
    if (!list?.length) continue;
    const u = userSuccess(list);
    const roles = new Map<string, FeedbackRow[]>();
    for (const r of list) roles.set(r.role, [...(roles.get(r.role) ?? []), r]);
    const by_role: CaseRow["by_role"] = {};
    for (const [role, rs] of roles) {
      const s = userSuccess(rs);
      by_role[role] = { votes: s.votes, rate: s.rate };
    }
    cases.push({ case: id, votes: u.votes, rate: u.rate, low_confidence: u.low_confidence, alarm: u.alarm, by_role });
  }
  const mine: Record<string, string> = {};
  if (o.principal) for (const r of [...inRound].sort((a, b) => a.at.localeCompare(b.at))) if (r.principal === o.principal) mine[r.case] = r.verdict;
  return { days: o.days, round: o.round ?? null, total: inRound.length, cases, mine };
}

export const clampDays = (v: unknown): number => Math.min(Math.max(1, Math.trunc(Number(v)) || FEEDBACK_DAYS_MAX), FEEDBACK_DAYS_MAX);

/** audit_log action='case.feedback' of the window (≤ 5 000 rows), oldest first */
export async function loadCaseFeedback(scope: OpsScope, days: number, nowMs = Date.now()): Promise<FeedbackRow[]> {
  const from = new Date(nowMs - clampDays(days) * 86_400_000).toISOString();
  const t = scope === "all" ? null : scope;
  const where = ["action = ?", "created_at >= ?"];
  const args: SqlParam[] = [CASE_FEEDBACK_ACTION, from];
  if (t) {
    where.unshift("tenant_id = ?");
    args.unshift(t.tenantId);
    if (t.accountId) {
      where.push("account_id = ?");
      args.push(t.accountId);
    }
  }
  const rows = await getDb().all<{ id: number; tenant_id: number; account_id: string; detail: string; created_at: string }>(
    `SELECT id, tenant_id, account_id, detail, created_at FROM audit_log WHERE ${where.join(" AND ")} ORDER BY id ASC LIMIT 5000`,
    args,
  );
  return rows.map(feedbackRowOf).filter((r): r is FeedbackRow => r !== null);
}

/** the dashboard view (S145-C2): the scoreboard + the votes themselves (codes only; principal already a short hash), newest first, ≤ 200 */
export async function caseScoreboardForOps(scope: OpsScope, days: number, round: string | null, nowMs = Date.now()) {
  const d = clampDays(days);
  const rows = await loadCaseFeedback(scope, d, nowMs);
  const board = buildCaseScoreboard(rows, { days: d, round });
  const items = (round ? rows.filter((r) => r.round === round) : rows)
    .slice(-200)
    .reverse()
    .map((r) => ({ id: r.id, at: r.at, tenant_id: r.tenant_id, case: r.case, verdict: r.verdict, reasons: r.reasons ?? [], role: r.role, channel: r.channel, round: r.round, run_kind: r.run_kind, turn_ref: r.turn_ref ?? null, principal: r.principal.slice(0, 10) }));
  const rounds = [...new Set(rows.map((r) => r.round))].sort();
  return { ...board, rounds, p1_cases: P1_CASES, items };
}
