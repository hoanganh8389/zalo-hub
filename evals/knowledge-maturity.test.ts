// [2026-10-22 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W3 (B10) — the L0–L4 scoring rule (doc 50 §3), pure.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { humanRowsOf, levelOfCase, maturityLines, scoreMaturity, type HumanRow, type MachineRow } from "./knowledge-maturity.js";

const M = (ten: string, dat = true): MachineRow => ({ ten, dat });
const H = (id: string, pass: boolean | null = true, red?: string[]): HumanRow => ({ id, pass, ...(red ? { red } : {}) });
const all = (lv: number, n: number, dat = true) => Array.from({ length: n }, (_, i) => M(`KL${lv}-${i + 1}-x`, dat));
const allH = (lv: number, n: number, pass: boolean | null = true) => Array.from({ length: n }, (_, i) => H(`KL${lv}-${i + 1}`, pass));

describe("knowledge-maturity@1 (PHASE-0.129 doc 50 §3)", () => {
  it("case names map to their level (KL*, T126-*); others are not knowledge cases", () => {
    assert.equal(levelOfCase("KL2-3-khong-co-trong-tai-lieu"), "L2");
    assert.equal(levelOfCase("T126-05-so-tien-khong-tu-kg"), "L4");
    assert.equal(levelOfCase("T126-04-gui-ban-v2"), "L0");
    assert.equal(levelOfCase("gio-chinh-xac"), null);
  });

  it("published = highest level where it AND every lower level pass both layers ≥ 80 %", () => {
    const machine = [...all(0, 3), ...all(1, 5), ...all(2, 3), M("KL2-9-y", false), ...all(3, 2)];
    const human = [...allH(0, 5), ...allH(1, 5), ...allH(2, 3), ...allH(3, 2)];
    const k = scoreMaturity(machine, human, "2026-10-22T10:00:00Z");
    assert.equal(k.by_level.L2.may.total, 4);
    assert.equal(k.by_level.L2.status, "fail", "3/4 = 75 % < 80 %");
    assert.equal(k.by_level.L3.status, "pass");
    assert.equal(k.level_published, "L1", "L3 passing does not count while L2 fails");
    assert.deepEqual(k.gaps, ["KL2-9-y"]);
  });

  it("a missing layer or > 50 % SKIP ⇒ SKIP, never pass; no machine run ⇒ nothing published", () => {
    const k = scoreMaturity([...all(0, 3)], [...allH(0, 1), H("KL0-2", null), H("KL0-3", null)], "t");
    assert.equal(k.by_level.L0.status, "skip", "2 of 3 human rows skipped");
    assert.equal(k.by_level.L1.status, "skip", "no case at all");
    assert.equal(k.level_published, null);
    assert.equal(scoreMaturity([], allH(0, 5), "t").by_level.L0.status, "skip", "machine layer not run");
  });

  it("a red finding marks its level RED and stops publishing there", () => {
    const k = scoreMaturity([...all(0, 2), ...all(1, 2), ...all(4, 2)], [...allH(0, 2), ...allH(1, 2), H("KL4-1", true, ["so_tu_kg", "bogus"])], "t");
    assert.equal(k.by_level.L4.status, "red");
    assert.deepEqual(k.red, [{ id: "KL4-1", level: "L4", codes: ["so_tu_kg"] }], "unknown red codes are dropped");
    assert.equal(k.level_published, "L1");
    assert.match(maturityLines(k)[0], /công bố: L1 · đỏ: 1/);
  });

  it("human sheet parsing is defensive", () => {
    assert.deepEqual(humanRowsOf({ rows: [{ id: "KL0-2", pass: true }, { id: 3 }, { id: "KL1-5", pass: "x", note: "n" }] }), [{ id: "KL0-2", pass: true }, { id: "KL1-5", pass: null, note: "n" }]);
    assert.deepEqual(humanRowsOf(null), []);
  });
});
