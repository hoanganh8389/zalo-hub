// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P14 — test: hàm chọn sổ của cell phải ra đúng như mockup (fixture sinh từ panel ⑤).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  asksToChangeNotebook,
  clearFocusFact,
  decideFocus,
  FOCUS_FACT_TTL_MS,
  focusFactKey,
  focusQuestion,
  focusThreshold,
  parsePick,
  readFocusFact,
  scoreNotebooks,
  writeFocusFact,
  type FocusCandidate,
} from "./notebook-focus.js";

type Case = {
  query: string;
  dayKey: string | null;
  round: number;
  pick: string;
  role: "owner" | "staff" | "customer";
  candidates: FocusCandidate[];
  expect: { scores: Record<string, number>; decision: { kind: string; rule: string; ids?: number[]; options?: number[]; round?: number; open?: boolean; more?: number } };
};

const fixture = JSON.parse(fs.readFileSync(path.resolve("contracts/fixtures/notebook-focus/1.0.0/cases.json"), "utf8")) as { now: string; threshold: number; cases: Case[] };
const NOW = Date.parse(fixture.now);

describe("notebook-focus — doctor rule for picking notebooks (doc 60, fixture = mockup panel ⑤)", () => {
  for (const c of fixture.cases) {
    it(`${c.role} r${c.round} "${c.query}"${c.pick ? ` pick "${c.pick}"` : ""} ⇒ ${c.expect.decision.rule}`, () => {
      const scored = scoreNotebooks(c.query, c.candidates, { now: NOW, focus: [], dayKey: c.dayKey });
      assert.deepEqual(Object.fromEntries(scored.map((s) => [String(s.id), s.score])), c.expect.scores);
      const d = decideFocus(scored, { threshold: fixture.threshold, round: c.round, pick: c.pick, role: c.role });
      assert.equal(d.kind, c.expect.decision.kind);
      assert.equal(d.rule, c.expect.decision.rule);
      if (d.kind === "results") {
        assert.deepEqual(d.ids, c.expect.decision.ids);
        assert.ok(d.ids.length <= 5, "fence: never more than 5 notebooks");
      } else {
        assert.deepEqual(d.options.map((o) => o.id), c.expect.decision.options);
        assert.ok(d.options.length <= 3, "doctor rule: at most 3 options");
        assert.equal(d.round, c.expect.decision.round);
        assert.equal(d.open, c.expect.decision.open);
      }
    });
  }

  it("a customer is never asked (F9) even when nothing scores", () => {
    const d = decideFocus(scoreNotebooks("xyz", [{ id: 1, layer: "L0", title: "Bảng giá", updatedAt: "2026-01-01" }], { now: NOW }), { threshold: 60, round: 0, role: "customer" });
    assert.equal(d.kind, "results");
  });

  it("the threshold is the number's doctor-rule score, clamped 40–90", () => {
    assert.equal(focusThreshold(undefined), 60);
    assert.equal(focusThreshold(10), 40);
    assert.equal(focusThreshold(95), 90);
    assert.equal(focusThreshold(72), 72);
  });

  it("pick understands numbers, ordinals and names; nothing else is a pick", () => {
    const offered = [{ id: 11, title: "Sổ tay 10/10" }, { id: 22, title: "Hợp đồng khách A" }, { id: 21, title: "Báo cáo Q3" }];
    assert.deepEqual(parsePick("1 và 3", offered), [11, 21]);
    assert.deepEqual(parsePick("cái thứ hai", offered), [22]);
    assert.deepEqual(parsePick("hợp đồng nhé", offered), [22]);
    assert.equal(parsePick("tất cả gần đây", offered), "all");
    assert.equal(parsePick("không biết", offered), null);
    assert.equal(parsePick("7", offered), null);
  });

  it("the question carries ≤ 3 numbered options and the way out", () => {
    const q = focusQuestion({ kind: "need_choice", rule: "F5", round: 1, open: false, options: [{ id: 1, title: "A" }, { id: 2, title: "B" }] }, new Map([[1, "3 ghi chú khớp"]]));
    assert.match(q, /^Boss muốn em tra trong sổ nào ạ\?\n1\. A — 3 ghi chú khớp\n2\. B\n/);
    assert.match(q, /tất cả gần đây/);
  });

  it("the fact lives 30 minutes and can be cleared; 'đổi sổ' is recognised", () => {
    const k = focusFactKey(1, "acc", "thread", "h");
    writeFocusFact(k, { offered: [], round: 1, chosen: [5], at: 1_000 });
    assert.equal(readFocusFact(k, 1_000 + FOCUS_FACT_TTL_MS)?.round, 1);
    assert.equal(readFocusFact(k, 1_001 + FOCUS_FACT_TTL_MS), null);
    writeFocusFact(k, { offered: [], round: 1, chosen: [5], at: 1_000 });
    clearFocusFact(k);
    assert.equal(readFocusFact(k, 1_000), null);
    assert.equal(asksToChangeNotebook("Đổi sổ khác giúp anh"), true);
    assert.equal(asksToChangeNotebook("doanh thu"), false);
  });

  it("a notebook in focus gets +15", () => {
    const c: FocusCandidate[] = [{ id: 1, layer: "L2", title: "Kho", updatedAt: "2026-01-01" }];
    const a = scoreNotebooks("tồn", c, { now: NOW })[0]!.score;
    const b = scoreNotebooks("tồn", c, { now: NOW, focus: [1] })[0]!.score;
    assert.equal(b - a, 15);
  });
});
