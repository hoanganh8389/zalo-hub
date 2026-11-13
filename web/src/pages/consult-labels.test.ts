/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7/CU2 — đích chỉ số, nhãn đề xuất, khoá nhu cầu, kết quả ứng viên
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { candidateVerdict, consultKpiState, needKeys, pct, proposalStatus } from "./consult-labels";

describe("consult-labels", () => {
  it("đích doc 70 §0: ≤ 2 câu · ≥ 50 % · ≤ 5 %; chưa có phiên ⇒ trung tính", () => {
    assert.equal(consultKpiState("questions_before_first_suggestion", 1.6, 2, 10), "good");
    assert.equal(consultKpiState("questions_before_first_suggestion", 2.4, 2, 10), "bad");
    assert.equal(consultKpiState("chosen_rate", 0.54, 0.5, 10), "good");
    assert.equal(consultKpiState("chosen_rate", 0.3, 0.5, 10), "bad");
    assert.equal(consultKpiState("no_match_rate", 0.07, 0.05, 10), "bad");
    assert.equal(consultKpiState("no_match_rate", 0.07, 0.05, 0), "none");
    assert.equal(pct(0.538), "54%");
  });
  it("nhãn: trạng thái đề xuất, khoá nhu cầu (không giá trị), ứng viên", () => {
    assert.equal(proposalStatus("pending").label, "chờ duyệt");
    assert.equal(proposalStatus("lạ").label, "lạ");
    assert.equal(needKeys(["age", "constraints", "x"]), "độ tuổi, điều cần tránh, x");
    assert.equal(needKeys([]), "(chưa nêu)");
    assert.equal(candidateVerdict({ ref: "a:1", score: 0, excluded: true }, 60, []).label, "loại · chống chỉ định");
    assert.equal(candidateVerdict({ ref: "a:1", score: 99, excluded: false }, 60, ["a:1"]).label, "gợi ý");
    assert.equal(candidateVerdict({ ref: "a:2", score: 27, excluded: false }, 60, ["a:1"]).label, "dưới ngưỡng");
    assert.equal(candidateVerdict({ ref: "a:3", score: 75, excluded: false }, 60, ["a:1"]).label, "ngoài top");
  });
});
