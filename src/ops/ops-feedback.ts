/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U5 (doc 50 ⑤, D127-8) — new file.
//
// "Phản hồi & học" of the cell dashboard: every feedback@1 item the owners gave on finished background jobs in the last N days (Zalo reply or Quest
// Map), newest first, with the lesson it left. Read from the assemble checkpoint (`output.data.feedback.items`) — no new table (D127-3). The words are
// the owner's own; the admin view masks phone numbers and cuts them short. Skill drafts made from a lesson live at the site (Q126-13): not here.
import { getDb } from "../db/index.js";
import { stepCheckpointOf, type StepRow } from "../jobs/job-store.js";
import type { OpsScope } from "./ops-day.js";

export const FEEDBACK_DAYS_MAX = 30;
const PHONE_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}/g;
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — export: view "⑩ Khen & chê" (guru-feedback.ts) che câu khách / câu Guru bằng ĐÚNG hàm này (doc 30 BM-9)
export const mask = (s: string, n: number): string => {
  const t = s.replace(PHONE_RE, "***").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export type FeedbackLine = { at: string; job_id: string; tenant_id: number; account_id: string; goal: string; job_status: string; verdict: "up" | "down" | "fix"; source: "zalo_reply" | "map" | "web"; text: string; lesson: string | null };
export type FeedbackList = { from: string; days: number; total: number; counts: { up: number; down: number; fix: number; lessons: number }; score: number | null; items: FeedbackLine[] };

type JobRow = { job_id: string; tenant_id: number; status: string; contract_json: string; finished_at: string };

/** pure: the feedback lines of one job's assemble row */
export function feedbackLinesOf(job: JobRow, assemble: Pick<StepRow, "output_json"> | undefined): FeedbackLine[] {
  if (!assemble) return [];
  const ck = stepCheckpointOf(assemble);
  const items = ((ck?.output.data as { feedback?: { items?: unknown } } | undefined)?.feedback?.items ?? []) as { verdict?: string; source?: string; at?: string; text?: string; lesson?: string | null }[];
  if (!Array.isArray(items) || !items.length) return [];
  let c: { origin?: { account_id?: string }; inputs?: { plan?: { goal?: string } } } = {};
  try {
    c = JSON.parse(job.contract_json) as typeof c;
  } catch {
    /* unreadable contract: still list the feedback */
  }
  return items
    .filter((x) => (x.verdict === "up" || x.verdict === "down" || x.verdict === "fix") && typeof x.at === "string")
    .map((x) => ({
      at: x.at!,
      job_id: job.job_id,
      tenant_id: Number(job.tenant_id),
      account_id: String(c.origin?.account_id ?? ""),
      goal: mask(String(c.inputs?.plan?.goal ?? ""), 120),
      job_status: job.status,
      verdict: x.verdict as FeedbackLine["verdict"],
      source: x.source === "map" || x.source === "web" ? x.source : "zalo_reply",
      text: mask(String(x.text ?? ""), 200),
      lesson: x.lesson ? mask(x.lesson, 240) : null,
    }));
}

/** the feedback of the last `days` days (by job finish time), newest first, ≤ 200 jobs read */
export async function feedbackList(scope: OpsScope, days: number, nowMs = Date.now()): Promise<FeedbackList> {
  const d = Math.min(Math.max(1, Math.trunc(days) || 7), FEEDBACK_DAYS_MAX);
  const from = new Date(nowMs - d * 86_400_000).toISOString();
  const t = scope === "all" ? null : scope.tenantId;
  const jobs = await getDb().all<JobRow>(
    `SELECT job_id, tenant_id, status, contract_json, finished_at FROM assistant_jobs WHERE skill_id LIKE 'plan:%' AND status IN ('completed_verified', 'completed_partial') AND finished_at >= ?${t === null ? "" : " AND tenant_id = ?"} ORDER BY finished_at DESC LIMIT 200`,
    t === null ? [from] : [from, t],
  );
  const items: FeedbackLine[] = [];
  for (const j of jobs) {
    const asm = await getDb().get<{ output_json: string | null }>("SELECT output_json FROM assistant_job_steps WHERE job_id = ? AND step_id = 'assemble'", [j.job_id]);
    const lines = feedbackLinesOf(j, asm ?? undefined);
    items.push(...(scope !== "all" && scope.accountId ? lines.filter((l) => l.account_id === scope.accountId) : lines));
  }
  items.sort((a, b) => b.at.localeCompare(a.at));
  const n = (v: FeedbackLine["verdict"]) => items.filter((x) => x.verdict === v).length;
  const counts = { up: n("up"), down: n("down"), fix: n("fix"), lessons: items.filter((x) => x.lesson).length };
  return { from, days: d, total: items.length, counts, score: items.length ? Math.round(((counts.up - counts.down - counts.fix) / items.length) * 100) / 100 : null, items: items.slice(0, 200) };
}
