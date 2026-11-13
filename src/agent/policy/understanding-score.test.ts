// [2026-10-12 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B1 — test: hàm độ hiểu phải ra đúng từng ca của fixture chung.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { bizcityHasValue, bizcityNeedHas, bizcityUnderstandingScore, type UnderstandingInput } from "./understanding-score.js";

type Case = {
  name: string;
  input: UnderstandingInput;
  expect: { score?: number; missing?: string[]; ask_points?: string[]; basis?: Record<string, string>; throws?: string };
};

const fixture = JSON.parse(fs.readFileSync(path.resolve("contracts/fixtures/policy/understanding.json"), "utf8")) as { contract: string; cases: Case[] };

describe("understanding-score — độ hiểu tất định (fixture contracts/fixtures/policy/understanding.json)", () => {
  it("fixture có ≥ 8 ca và đúng hợp đồng", () => {
    assert.equal(fixture.contract, "brain-policy@1.0.0");
    assert.ok(fixture.cases.length >= 8);
  });

  for (const c of fixture.cases) {
    it(c.name, () => {
      if (c.expect.throws) {
        assert.throws(() => bizcityUnderstandingScore(c.input), new RegExp(c.expect.throws));
        return;
      }
      const r = bizcityUnderstandingScore(c.input);
      assert.equal(r.score, c.expect.score);
      assert.deepEqual(r.missing, c.expect.missing);
      assert.deepEqual(r.ask_points, c.expect.ask_points);
      assert.deepEqual(r.basis, c.expect.basis);
      assert.ok(r.ask_points.length <= 3, "R-BCB-9: ≤ 3 ý mỗi tin hỏi");
    });
  }

  it("không bao giờ trả giá trị nhu cầu (R-CID-11) — chỉ tên trường và nguồn", () => {
    const r = bizcityUnderstandingScore({ need: { receiver: "Chị Hoa 0912345678" }, weights: { receiver: 60, address: 40 } });
    assert.ok(!JSON.stringify(r).includes("0912345678"));
  });

  it("giá trị rỗng / không rõ là chưa biết; số 0 và false là đã biết", () => {
    for (const v of [undefined, null, "", "  ", "Không rõ", "chưa biết", "?", [], {}, [""], { a: null }]) assert.equal(bizcityHasValue(v), false, JSON.stringify(v));
    for (const v of [0, false, "a", ["x"], { a: 1 }]) assert.equal(bizcityHasValue(v), true, JSON.stringify(v));
  });

  it("trường khớp theo hậu tố của schema tool (goal ⇐ goals, budget ⇐ budget_max)", () => {
    assert.equal(bizcityNeedHas({ goals: ["x"] }, "goal"), true);
    assert.equal(bizcityNeedHas({ budget_max: 300000 }, "budget"), true);
    assert.equal(bizcityNeedHas({ budgetary: 1 }, "budget"), false);
  });

  it("maxPoints kẹp 1–3", () => {
    const w = { a: 25, b: 25, c: 25, d: 25 };
    assert.equal(bizcityUnderstandingScore({ need: {}, weights: w, maxPoints: 9 }).ask_points.length, 3);
    assert.equal(bizcityUnderstandingScore({ need: {}, weights: w, maxPoints: 0 }).ask_points.length, 1);
  });
});
