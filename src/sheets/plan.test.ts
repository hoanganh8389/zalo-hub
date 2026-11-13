import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FAMILIES, TEMPLATES } from "./book-templates.js";
import { PLAN_COLUMNS, activePlans, actualKey, monthRange, preparePlan, summarizePlan } from "./plan.js";

/** PHASE-0.117 T117-K* — the plan: targets only (append-only), actuals come from the cash book by code, judged against the time-proportional pace. */
// [2026-10-17 04:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1

const ctx = { ownerUserRef: "a".repeat(64), sourceRef: "chat:k1", source: "chat", nowIso: "2026-10-17T08:00:00.000Z", today: "2026-10-17" };
const rows = (...entries: Record<string, unknown>[]) => {
  const p = preparePlan(entries, ctx);
  assert.ok(p.ok, JSON.stringify(p));
  return [[...PLAN_COLUMNS], ...(p.ok ? p.rows : [])];
};

describe("PHASE-0.117 plan — targets", () => {
  it("K1 registry + month shortcut + rows: J = source_ref, plan_ ids from the source, formulas defused", () => {
    assert.equal(FAMILIES.plan.newTemplate, "plan_v1");
    assert.equal(TEMPLATES.plan_v1.columns[9], "source_ref");
    assert.deepEqual(monthRange("2026-02"), { start: "2026-02-01", end: "2026-02-28" });
    assert.equal(monthRange("2026-13"), null);
    const r = rows({ name: "=x", metric: "income", target: "50 triệu", month: "2026-10" });
    assert.equal(r[1]!.length, 14);
    assert.match(r[1]![0]!, /^plan_[0-9a-f]{16}$/);
    assert.equal(r[1]![3], "50000000");
    assert.equal(r[1]![6], "2026-10-01");
    assert.equal(r[1]![7], "2026-10-31");
    assert.equal(r[1]![5], "'=x");
  });

  it("K2 unsure input is REFUSED: target, period, order, span; cancel writes a void row", () => {
    const bad = (e: Record<string, unknown>) => preparePlan([e], ctx).ok;
    assert.equal(bad({ name: "A", metric: "income", target: "nhiều", month: "2026-10" }), false);
    assert.equal(bad({ name: "A", metric: "income", target: 0, month: "2026-10" }), false);
    assert.equal(bad({ name: "A", metric: "income", target: 1000 }), false, "thiếu kỳ ⇒ hỏi lại");
    assert.equal(bad({ name: "A", metric: "income", target: 1000, period_start: "2026-10-10", period_end: "2026-10-01" }), false);
    assert.equal(bad({ name: "A", metric: "income", target: 1000, period_start: "2026-01-01", period_end: "2027-12-31" }), false);
    assert.equal(bad({ name: "A", metric: "profit", target: 1000, month: "2026-10" }), false);
    const v = rows({ name: "A", metric: "income", target: 1000, month: "2026-10", cancel: true });
    assert.equal(v[1]![13], "void");
  });
});

describe("PHASE-0.117 plan — active plans", () => {
  it("K3 the newest row per (name, metric, period) wins; accents/case ignored; a void row retires the plan; bad rows listed", () => {
    const base = rows({ name: "Doanh thu", metric: "income", target: 40_000_000, month: "2026-10" });
    const rev = rows({ name: "doanh thu", metric: "income", target: 50_000_000, month: "2026-10" });
    base[1]![1] = "2026-10-01";
    rev[1]![1] = "2026-10-12"; // later
    const gone = rows({ name: "Chi", metric: "expense", target: 10_000_000, month: "2026-10" });
    const gone2 = rows({ name: "Chi", metric: "expense", target: 10_000_000, month: "2026-10", cancel: true });
    gone[1]![1] = "2026-10-10";
    gone2[1]![1] = "2026-10-15";
    const all = [base[0]!, base[1]!, rev[1]!, gone[1]!, gone2[1]!, ["x", "y"]];
    const a = activePlans(all);
    assert.equal(a.plans.length, 1);
    assert.equal(a.plans[0]!.target, 50_000_000);
    assert.equal(a.plans[0]!.revisions, 2);
    assert.deepEqual(a.bad_rows, [6]);
  });
});

describe("PHASE-0.117 plan — judged by code", () => {
  const plan = (metric: string, target: number) => activePlans(rows({ name: "KH", metric, target, month: "2026-10" }));
  const act = (metric: "income" | "expense" | "net", v: number | null) => new Map([[actualKey(metric, "2026-10-01", "2026-10-31"), v]]);

  it("K4 income: 17/31 days elapsed ⇒ pace; achieved / on_track / behind", () => {
    const p = plan("income", 31_000_000); // 1M per day ⇒ expected by day 17 = 17M
    const st = (v: number) => summarizePlan(p, "2026-10-17", act("income", v)).plans[0]!;
    assert.equal(st(17_000_000).status, "on_track");
    assert.equal(st(16_000_000).status, "on_track", "trên 90% nhịp");
    assert.equal(st(10_000_000).status, "behind");
    assert.equal(st(31_000_000).status, "achieved");
    assert.equal(st(17_000_000).expected_by_now, 17_000_000);
    assert.equal(st(17_000_000).percent, 55);
    assert.equal(st(17_000_000).remaining, 14_000_000);
    assert.equal(st(17_000_000).days_left, 14);
  });

  it("K5 expense is a CEILING: on_track / at_risk / over_budget; after the period within_budget", () => {
    const p = plan("expense", 31_000_000);
    const st = (v: number, today = "2026-10-17") => summarizePlan(p, today, act("expense", v)).plans[0]!;
    assert.equal(st(17_000_000).status, "on_track");
    assert.equal(st(25_000_000).status, "at_risk");
    assert.equal(st(32_000_000).status, "over_budget");
    assert.equal(st(20_000_000, "2026-11-02").status, "within_budget");
  });

  it("K6 after the period: income missed; before it starts: not_started; no actual ⇒ unknown with the reason (never a made-up number)", () => {
    const p = plan("income", 10_000_000);
    assert.equal(summarizePlan(p, "2026-11-05", act("income", 4_000_000)).plans[0]!.status, "missed");
    assert.equal(summarizePlan(p, "2026-09-20", new Map()).plans[0]!.status, "not_started");
    const u = summarizePlan(p, "2026-10-17", act("income", null), true).plans[0]!;
    assert.equal(u.status, "unknown");
    assert.equal(u.actual, null);
    assert.match(u.why ?? "", /chưa có sổ thu chi/);
  });
});
