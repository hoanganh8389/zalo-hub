import { z } from "zod";
import { MAX_AMOUNT_VND, parseVnd, recordId } from "./sheet-ledger.js";
import type { Issue, Prepared, PrepareCtx } from "./debts.js";

/**
 * PHASE-0.117 S117-K1 — `plan_v1`: the plan (kế hoạch). TARGETS for a period; the ACTUAL numbers are never typed here — they are read from the
 * person's cash book BY CODE when the report runs ("kế hoạch thu tháng 10 là 50 triệu, đã thu 32 triệu = 64%"). Money ⇒ append-only: changing a target is a
 * NEW row for the same (name, metric, period); the newest row wins, a `void` row retires the plan. Same column positions as the other books (B · C · D · J).
 *   metric   income  (thu — reach the target)  ·  expense (chi — a CEILING)  ·  net (thu − chi — reach the target)
 * Doc: core/channel-gateway/docs/PHASE-0.117-.../65-FOUR-ROLES-SHEETS-NOTEBOOK-CELL-LEDGER-CALENDAR.md §10.
 */
// [2026-10-17 03:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1

export const PLAN_COLUMNS = ["record_id", "created_at", "type", "target", "metric", "name", "period_start", "period_end", "source", "source_ref", "note", "job_id", "created_by", "status"] as const;
export const PLAN_TAB = "KeHoach";
export const PLAN_METRICS = ["income", "expense", "net"] as const;
export type PlanMetric = (typeof PLAN_METRICS)[number];
export const PLAN_MAX_SPAN_DAYS = 366;

export const planEntrySchema = z.object({
  name: z.string().trim().min(1).max(120),
  metric: z.enum(PLAN_METRICS),
  target: z.union([z.number(), z.string()]),
  /** "YYYY-MM" = the whole month (shortcut); otherwise period_start + period_end */
  month: z.string().optional(),
  period_start: z.string().optional(),
  period_end: z.string().optional(),
  cancel: z.boolean().optional(),
  note: z.string().max(200).optional(),
});

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string): boolean => ISO.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const cell = (v: string): string => (/^[=+\-@]/.test(v) ? `'${v}` : v);
const dayNum = (s: string): number => Math.round(Date.parse(`${s}T00:00:00Z`) / 86_400_000);
const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();

/** "2026-10" → first and last day of that month */
export function monthRange(m: string): { start: string; end: string } | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return null;
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { start: `${m}-01`, end: `${m}-${String(last).padStart(2, "0")}` };
}

export function preparePlan(raw: readonly unknown[], c: PrepareCtx): Prepared {
  const issues: Issue[] = [];
  const out: { name: string; metric: PlanMetric; target: number; start: string; end: string; note: string; void: boolean }[] = [];
  raw.forEach((r, i) => {
    const p = planEntrySchema.safeParse(r);
    if (!p.success) {
      for (const x of p.error.issues) issues.push({ path: [i, ...x.path.map((k) => (typeof k === "symbol" ? String(k) : k))], message: x.message });
      return;
    }
    const e = p.data;
    const target = parseVnd(e.target);
    if (target === null || target <= 0) return void issues.push({ path: [i, "target"], message: "mục tiêu chưa rõ hoặc không dương — hỏi lại người dùng" });
    if (target > MAX_AMOUNT_VND) return void issues.push({ path: [i, "target"], message: "mục tiêu vượt trần — hỏi lại người dùng" });
    let start = e.period_start ?? "";
    let end = e.period_end ?? "";
    if (e.month !== undefined) {
      const mr = monthRange(e.month);
      if (!mr) return void issues.push({ path: [i, "month"], message: "tháng phải dạng YYYY-MM" });
      start = mr.start;
      end = mr.end;
    }
    if (!validDate(start) || !validDate(end)) return void issues.push({ path: [i, "period_start"], message: "cần month (YYYY-MM) hoặc period_start + period_end (YYYY-MM-DD) — hỏi lại người dùng" });
    if (end < start) return void issues.push({ path: [i, "period_end"], message: "kết thúc trước bắt đầu" });
    if (dayNum(end) - dayNum(start) + 1 > PLAN_MAX_SPAN_DAYS) return void issues.push({ path: [i, "period_end"], message: `kỳ kế hoạch tối đa ${PLAN_MAX_SPAN_DAYS} ngày` });
    out.push({ name: e.name, metric: e.metric, target, start, end, note: e.note ?? "", void: e.cancel === true });
  });
  if (issues.length) return { ok: false, issues };
  const rows = out.map((e, i) => [recordId(c.ownerUserRef, c.sourceRef, i + 1, "plan"), c.today, "plan", String(e.target), e.metric, cell(e.name), e.start, e.end, c.source, c.sourceRef, cell(e.note), c.jobId ?? "", c.ownerUserRef.slice(0, 8), e.void ? "void" : "active"]);
  return { ok: true, rows, count: rows.length };
}

const METRIC_LABEL: Record<string, string> = { income: "THU", expense: "CHI (tối đa)", net: "LÃI (thu − chi)" };
export function previewPlan(rows: readonly string[][]): string {
  return rows.map((r) => `${r[13] === "void" ? "HỦY kế hoạch" : "Kế hoạch"} “${r[5]}”: ${METRIC_LABEL[r[4] ?? ""] ?? r[4]} ${Number(r[3] ?? 0).toLocaleString("vi-VN")} ₫ · ${r[6]} → ${r[7]}${r[10] ? ` · ${r[10]}` : ""}`).join("\n");
}

/* ---------------- active plans + judgement, by code ---------------- */

export type ActivePlan = { name: string; metric: PlanMetric; target: number; start: string; end: string; note: string; revisions: number; spellings?: string[] };

/** Pure. `rows[0]` is the header. Newest row per (name, metric, period) wins; a `void` newest row retires it. Damaged rows are listed. */
export function activePlans(rows: readonly string[][]): { plans: ActivePlan[]; bad_rows: number[]; rows_read: number } {
  const header = rows[0] ?? [];
  const res = { plans: [] as ActivePlan[], bad_rows: [] as number[], rows_read: Math.max(0, rows.length - 1) };
  if (!PLAN_COLUMNS.every((c) => header.includes(c))) return res;
  const at = (r: readonly string[], c: (typeof PLAN_COLUMNS)[number]): string => r[header.indexOf(c)] ?? "";
  const map = new Map<string, { plan: ActivePlan; at: string; order: number; void: boolean; spellings: Set<string> }>();
  rows.slice(1).forEach((r, k) => {
    if (at(r, "record_id") === "" && at(r, "name") === "") return;
    const target = Number(at(r, "target"));
    const metric = at(r, "metric");
    const [s, e, created, name] = [at(r, "period_start"), at(r, "period_end"), at(r, "created_at"), at(r, "name").trim()];
    if (at(r, "type") !== "plan" || !(PLAN_METRICS as readonly string[]).includes(metric) || !Number.isSafeInteger(target) || target <= 0 || !validDate(s) || !validDate(e) || e < s || !validDate(created) || name === "" || !["active", "void"].includes(at(r, "status"))) return void res.bad_rows.push(k + 2);
    const key = `${strip(name)}|${metric}|${s}|${e}`;
    const cur = { plan: { name, metric: metric as PlanMetric, target, start: s, end: e, note: at(r, "note"), revisions: 1 }, at: created, order: k, void: at(r, "status") === "void", spellings: new Set([name]) };
    const had = map.get(key);
    if (!had) return void map.set(key, cur);
    cur.plan.revisions = had.plan.revisions + 1;
    cur.spellings = new Set([...had.spellings, name]);
    if (cur.at > had.at || (cur.at === had.at && cur.order > had.order)) map.set(key, cur);
    else map.set(key, { ...had, plan: { ...had.plan, revisions: cur.plan.revisions }, spellings: cur.spellings });
  });
  for (const v of map.values()) if (!v.void) res.plans.push({ ...v.plan, ...(v.spellings.size > 1 ? { spellings: [...v.spellings].slice(0, 3) } : {}) });
  res.plans.sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  return res;
}

export type PlanStatus = "not_started" | "on_track" | "behind" | "achieved" | "missed" | "within_budget" | "at_risk" | "over_budget" | "unknown";
export type PlanItem = {
  name: string;
  metric: PlanMetric;
  period: { start: string; end: string };
  target: number;
  actual: number | null;
  percent: number | null;
  /** target − actual for income/net, target − actual (budget left) for expense; negative = over */
  remaining: number | null;
  days_left: number;
  expected_by_now: number;
  status: PlanStatus;
  why?: string;
};
export type PlanSummary = { contract: "plan-summary@1"; as_of: string; rows_read: number; plans: PlanItem[]; bad_rows: number[]; missing_book: boolean };

export const actualKey = (metric: PlanMetric, start: string, end: string): string => `${metric}|${start}|${end}`;

/**
 * Pure. `actuals` maps actualKey → whole VND read from the cash book (null = could not be read). Judgement:
 *   income/net  achieved when actual ≥ target; otherwise behind when under 90 % of the time-proportional pace, else on_track; after the period: missed
 *   expense     over_budget when actual > target; at_risk when above 110 % of the pace; after the period within_budget
 */
export function summarizePlan(parsed: { plans: ActivePlan[]; bad_rows: number[]; rows_read: number }, today: string, actuals: ReadonlyMap<string, number | null>, missingBook = false): PlanSummary {
  const items: PlanItem[] = parsed.plans.map((p) => {
    const actual = actuals.get(actualKey(p.metric, p.start, p.end)) ?? null;
    const total = dayNum(p.end) - dayNum(p.start) + 1;
    const elapsed = Math.min(total, Math.max(0, dayNum(today) - dayNum(p.start) + 1));
    const expected = Math.round((p.target * elapsed) / total);
    const base: Omit<PlanItem, "status" | "why"> = { name: p.name, metric: p.metric, period: { start: p.start, end: p.end }, target: p.target, actual, percent: actual === null ? null : Math.round((actual / p.target) * 100), remaining: actual === null ? null : p.target - actual, days_left: Math.max(0, dayNum(p.end) - dayNum(today)), expected_by_now: expected };
    if (today < p.start) return { ...base, status: "not_started" as const };
    if (actual === null) return { ...base, status: "unknown" as const, why: missingBook ? "chưa có sổ thu chi để đối chiếu" : "chưa đọc được sổ thu chi" };
    const ended = today > p.end;
    if (p.metric === "expense") {
      if (actual > p.target) return { ...base, status: "over_budget" as const };
      if (ended) return { ...base, status: "within_budget" as const };
      return { ...base, status: actual > expected * 1.1 ? ("at_risk" as const) : ("on_track" as const) };
    }
    if (actual >= p.target) return { ...base, status: "achieved" as const };
    if (ended) return { ...base, status: "missed" as const };
    return { ...base, status: actual < expected * 0.9 ? ("behind" as const) : ("on_track" as const) };
  });
  return { contract: "plan-summary@1", as_of: today, rows_read: parsed.rows_read, plans: items, bad_rows: parsed.bad_rows, missing_book: missingBook };
}
