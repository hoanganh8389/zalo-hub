/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 11:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo S128-U15 / U17 (doc 68 ⑭ ⑱) — new file.
//
// Two OWNER copies built from the same facts as the ops day (ops-day.ts loadJobFacts + computeOpsMetrics), read by the site through the Hub:
//   track-view@1.0.0   ⑭ "Theo dõi hoàn thành" of ONE number: the week ring (jobs verified / all), the gate numbers (first-pass · asked the owner ·
//                      no rescue), the owner's feedback ⇒ lessons. Counts and rates only.
//   bot-accounts@1.0.0 ⑱ "Tài khoản bot" of a tenant (the site lets only its admin see it): every number's status, today's jobs, staff, 7-day numbers.
// Never tokens, money or maturity levels (assertOwnerSafe — doc 52 §6.1), never a Zalo uid, phone or thread.

import { listAccountsOfTenant, type AccountConfig } from "../config/account-store.js";
import { staffCounts } from "../config/owner-agent-block.js";
import { staffQuestOn } from "../config/agent-config.js";
import { currentPresence } from "../brain-core/presence/presence-store.js";
import { dayBoundsUtc } from "../brain-core/activity/activity-rollup.js";
import { prevDay } from "../brain-core/ledger/ledger-close.js";
import { todayKey } from "../shared/zone-time.js";
import { assertOwnerSafe, computeOpsMetrics, loadJobFacts, type JobFact } from "./ops-day.js";

export const TRACK_VIEW_CONTRACT = "track-view@1.0.0";
export const BOT_ACCOUNTS_CONTRACT = "bot-accounts@1.0.0";
/** the Gate Engine layers and worker roles the cell runs (0.128 W1 / W2) — shown as "5/5 tầng cổng · 8 vai" */
export const GATE_LAYERS = 5;
export const WORKER_ROLES = 8;
const RECENT_FEEDBACK = 5;

const r3 = (v: number | null): number | null => (v === null ? null : Math.round(v * 1000) / 1000);
const maskText = (s: string, max: number): string => {
  const t = s.replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}/g, "***").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** the last 7 bot days ending today: [from, to] day keys + the UTC bounds */
export function weekWindow(tz: string, now: Date = new Date()): { from: string; to: string; fromUtc: string; toUtc: string; todayUtc: string } {
  const to = todayKey(tz, now);
  let from = to;
  for (let i = 0; i < 6; i++) from = prevDay(from);
  return { from, to, fromUtc: dayBoundsUtc(from, tz).from, toUtc: dayBoundsUtc(to, tz).to, todayUtc: dayBoundsUtc(to, tz).from };
}

export type TrackView = {
  ok: true;
  contract: typeof TRACK_VIEW_CONTRACT;
  window: { from: string; to: string };
  week: { total: number; verified: number; partial: number; failed: number; cancelled: number; running: number; pct: number | null };
  gates: { first_pass_rate: number | null; owner_asked_rate: number | null; no_rescue_rate: number | null; layers: number; workers: number };
  feedback: { up: number; down: number; lessons: number; recent: { job_id: string; verdict: "up" | "down" | "fix"; lesson: string | null }[] };
};

/** pure: ⑭ from the jobs of one number in the window */
export function trackViewOf(jobs: readonly JobFact[], window: { from: string; to: string }): TrackView {
  const m = computeOpsMetrics({ day: `${window.from}..${window.to}`, turns: [], jobs: [...jobs], orch: null });
  const by = (s: string) => jobs.filter((j) => j.status === s).length;
  const verified = by("completed_verified");
  const fin = new Set(["completed_verified", "completed_partial", "failed", "cancelled"]);
  const recent = [...jobs]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .flatMap((j) => (j.feedback ?? []).map((f) => ({ job_id: j.job_id, verdict: f.verdict, lesson: f.lesson ? maskText(f.lesson, 120) : null })))
    .slice(0, RECENT_FEEDBACK);
  const fb = jobs.flatMap((j) => j.feedback ?? []);
  const v: TrackView = {
    ok: true,
    contract: TRACK_VIEW_CONTRACT,
    window: { from: window.from, to: window.to },
    week: {
      total: jobs.length,
      verified,
      partial: by("completed_partial"),
      failed: by("failed"),
      cancelled: by("cancelled"),
      running: jobs.filter((j) => !fin.has(j.status)).length,
      pct: jobs.length ? Math.round((verified / jobs.length) * 100) : null,
    },
    gates: { first_pass_rate: r3(m.gate_first_pass_rate), owner_asked_rate: r3(m.owner_asked_rate), no_rescue_rate: r3(m.jobs_no_rescue_rate), layers: GATE_LAYERS, workers: WORKER_ROLES },
    feedback: { up: fb.filter((f) => f.verdict === "up").length, down: fb.filter((f) => f.verdict !== "up").length, lessons: fb.filter((f) => !!f.lesson).length, recent },
  };
  assertOwnerSafe(v);
  return v;
}

export async function buildTrackView(tenantId: number, accountId: string, tz: string, now: Date = new Date()): Promise<TrackView> {
  const w = weekWindow(tz, now);
  const jobs = await loadJobFacts({ tenantId, accountId }, w.fromUtc, w.toUtc);
  return trackViewOf(jobs, w);
}

export type BotAccountStatus = "online" | "qr_pending" | "offline" | "disabled";
export type BotAccountRow = {
  account_id: string;
  label: string;
  status: BotAccountStatus;
  /** when the number went up / down (presence), null = never recorded */
  state_since: string | null;
  jobs_today: number;
  staff: number;
  quest_staff: boolean;
  week: { jobs: number; first_pass_rate: number | null; owner_asked_rate: number | null };
};
export type BotAccounts = { ok: true; contract: typeof BOT_ACCOUNTS_CONTRACT; window: { from: string; to: string }; counts: { total: number; online: number; qr_pending: number }; accounts: BotAccountRow[] };

/** pure: the status the screen shows (disabled › waiting for the QR › running › anything else is offline) */
export function botStatusOf(a: Pick<AccountConfig, "enabled" | "status">, running: boolean): BotAccountStatus {
  if (!a.enabled) return "disabled";
  if (a.status === "pending_qr") return "qr_pending";
  return a.status === "connected" && running ? "online" : "offline";
}

/** pure: ⑱ from the tenant's numbers + their jobs of the window */
export function botAccountsOf(
  rows: readonly { account: Pick<AccountConfig, "id" | "label" | "enabled" | "status" | "ownerAgent">; running: boolean; since: string | null; questStaff: boolean }[],
  jobs: readonly JobFact[],
  window: { from: string; to: string; todayUtc: string },
): BotAccounts {
  const accounts = rows.map(({ account: a, running, since, questStaff }): BotAccountRow => {
    const mine = jobs.filter((j) => j.account_id === a.id);
    const m = computeOpsMetrics({ day: `${window.from}..${window.to}`, turns: [], jobs: mine, orch: null });
    return {
      account_id: a.id,
      label: maskText(a.label || "Số Zalo", 60),
      status: botStatusOf(a, running),
      state_since: since,
      jobs_today: mine.filter((j) => j.created_at >= window.todayUtc).length,
      staff: staffCounts(a.ownerAgent).total,
      quest_staff: questStaff,
      week: { jobs: mine.length, first_pass_rate: r3(m.gate_first_pass_rate), owner_asked_rate: r3(m.owner_asked_rate) },
    };
  });
  const v: BotAccounts = {
    ok: true,
    contract: BOT_ACCOUNTS_CONTRACT,
    window: { from: window.from, to: window.to },
    counts: { total: accounts.length, online: accounts.filter((x) => x.status === "online").length, qr_pending: accounts.filter((x) => x.status === "qr_pending").length },
    accounts,
  };
  assertOwnerSafe(v);
  return v;
}

export async function buildBotAccounts(tenantId: number, tz: string, isRunning: (accountId: string) => boolean, now: Date = new Date()): Promise<BotAccounts> {
  const w = weekWindow(tz, now);
  const list = await listAccountsOfTenant(tenantId);
  const jobs = await loadJobFacts({ tenantId }, w.fromUtc, w.toUtc);
  const rows = await Promise.all(
    list.map(async (a) => ({ account: a, running: isRunning(a.id), since: (await currentPresence(a.id).catch(() => null))?.since ?? null, questStaff: staffQuestOn(a.id) })),
  );
  return botAccountsOf(rows, jobs, w);
}
