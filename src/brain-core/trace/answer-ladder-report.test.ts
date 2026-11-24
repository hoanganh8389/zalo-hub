// [2026-10-18 03:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1) — answer-ladder report: share stopping at T1, rung mix, p50/p95
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { answerLadderReport, ladderTurnOf, percentile } from "./answer-ladder-report.js";
import { bootWpTest, createTenantAccount, hdr, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

describe("answer-ladder report (pure)", () => {
  it("percentile is nearest-rank; empty ⇒ null", () => {
    assert.equal(percentile([], 50), null);
    assert.equal(percentile([100], 95), 100);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  });

  it("reads only well-formed traces (rung + t_done), ignores others", () => {
    assert.deepEqual(ladderTurnOf(JSON.stringify({ answer_ladder: { rung: "T2", docs: 3 }, spans: { t_done: 4200 } })), { rung: "T2", doneMs: 4200 });
    assert.deepEqual(ladderTurnOf(JSON.stringify({ answer_ladder: { rung: "T1" } })), { rung: "T1", doneMs: null });
    assert.equal(ladderTurnOf(JSON.stringify({ reply_kind: "agent" })), null);
    assert.equal(ladderTurnOf(JSON.stringify({ answer_ladder: { rung: "T9" } })), null);
    assert.equal(ladderTurnOf("{bad"), null);
  });

  it("share at T1, mix and times per rung", () => {
    const r = answerLadderReport([
      { rung: "T1", doneMs: 1000 }, { rung: "T1", doneMs: 2000 }, { rung: "T1", doneMs: null }, { rung: "T3", doneMs: 9000 },
    ]);
    assert.equal(r.turns, 4);
    assert.equal(r.stop_at_t1_pct, 75);
    assert.equal(r.by_rung.T3, 1);
    assert.deepEqual(r.ms.T1, { p50: 1000, p95: 2000, n: 2 });
    assert.deepEqual(r.ms.all, { p50: 2000, p95: 9000, n: 3 });
    assert.equal(answerLadderReport([]).stop_at_t1_pct, null);
  });
});

describe("GET /wp/brain/usage?group=ladder", () => {
  let ctx: WpTestContext;
  before(async () => {
    ctx = await bootWpTest();
    const A = await createTenantAccount(ctx.app, 121, "A", "acc-ladder-a");
    const usage = await import("../../conversation/usage-store.js");
    const turnMeta = await import("./turn-meta.js");
    for (const [rung, ms] of [["T1", 1500], ["T1", 2500], ["T2", 6000]] as const) {
      const id = await usage.openAgentTurn(A, "t1");
      await usage.finishAgentTurn(id, { inputTokens: 1, outputTokens: 1, totalTokens: 2, steps: 1, model: "m" });
      await turnMeta.saveTurnMeta(id, { reply_kind: "agent", answer_ladder: { rung, docs: 4 }, spans: { t_done: ms } } as never);
    }
    const plain = await usage.openAgentTurn(A, "t1");
    await turnMeta.saveTurnMeta(plain, { reply_kind: "agent" });
  });
  after(async () => {
    await ctx.close();
  });

  it("returns the report for the tenant's numbers (counts + ms only)", async () => {
    const res = await ctx.app.request("/wp/brain/usage?group=ladder", { headers: hdr(121) });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { report: { turns: number; stop_at_t1_pct: number; by_rung: Record<string, number> } };
    assert.equal(body.report.turns, 3);
    assert.equal(body.report.by_rung.T2, 1);
    assert.equal(Math.round(body.report.stop_at_t1_pct), 67);
    const other = await ctx.app.request("/wp/brain/usage?group=ladder", { headers: hdr(999) });
    assert.notEqual(other.status, 500);
  });
});
