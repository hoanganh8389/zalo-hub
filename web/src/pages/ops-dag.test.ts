/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U2 — DAG levels + gate ladder of the job detail page.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dagLevels, ladderOf, layerTone } from "./ops-dag";

const L5 = (r: "pass" | "fail") => ["G1", "G2", "G3", "G4", "G5"].map((g) => ({ g: g as "G1", r }));

describe("PHASE-0.128 S128-U2 job DAG", () => {
  it("S1 ∥ S2 ⇒ S3 waits for both ⇒ S4 after S3; plan order kept inside a level", () => {
    assert.deepEqual(dagLevels([{ id: "s1", depends_on: [] }, { id: "s2", depends_on: [] }, { id: "s3", depends_on: ["s1", "s2"] }, { id: "s4", depends_on: ["s3"] }]), [["s1", "s2"], ["s3"], ["s4"]]);
  });

  it("an unknown dependency is ignored; a cycle never hangs (it lands on a deep level, every step still drawn once)", () => {
    assert.deepEqual(dagLevels([{ id: "a", depends_on: ["ghost"] }, { id: "b", depends_on: ["a"] }]), [["a"], ["b"]]);
    const cyc = dagLevels([{ id: "x", depends_on: ["y"] }, { id: "y", depends_on: ["x"] }]);
    assert.deepEqual(cyc.flat().sort(), ["x", "y"]);
  });

  it("the ladder is the newest attempt that has all five layers; none ⇒ null", () => {
    const at = [{ attempt: 1, trace: { gate: { layers: L5("fail") } } }, { attempt: 2, trace: { gate: { layers: L5("pass") } } }, { attempt: 3, trace: { gate: {} } }];
    assert.deepEqual(ladderOf(at)?.map((l) => l.r), ["pass", "pass", "pass", "pass", "pass"]);
    assert.equal(ladderOf([{ attempt: 1, trace: null }]), null);
    assert.deepEqual(["pass", "warn", "refuse", "skip"].map((r) => layerTone(r as "pass")), ["green", "amber", "red", "gray"]);
  });
});
