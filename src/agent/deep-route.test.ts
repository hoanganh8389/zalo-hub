// [2026-10-12 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P28 (doc 70 §3.2) — luật bác sĩ cho phân tích sâu: R1–R6
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asksToCancelDeep, decideDeepRoute, parseDeepPick, scoreDeepTools } from "./deep-route.js";
import type { FocusDecision } from "./notebook-focus.js";

const T = 60;
const results = (ids: number[]): FocusDecision => ({ kind: "results", rule: "F3", ids });
const choice: FocusDecision = { kind: "need_choice", rule: "F5", round: 1, options: [{ id: 1, title: "Zalo · 01/10" }, { id: 3, title: "Zalo · 03/10" }], open: false };

describe("deep-route: trục công cụ", () => {
  it("ca 22:05: «phân tích sâu theo notebook» + câu hỏi về dinh dưỡng của bé ⇒ nutri, cần phạm vi sổ", () => {
    const t = scoreDeepTools({
      question: "Phân tích sâu tình trạng tăng trưởng, cân nặng và dinh dưỡng của bé dựa trên notebook",
      ownerText: "phân tích sâu theo notebook",
      modelVertical: "notebooks",
    });
    assert.equal(t.scores[0]!.pick, "nutri");
    assert.ok(t.scores[0]!.score >= T);
    assert.equal(t.notebookSignal, true);
  });

  it("chỉ ngữ cảnh mấy tin trước nói về bé ⇒ điểm thấp hơn, không đủ ngưỡng một mình", () => {
    const t = scoreDeepTools({ question: "phân tích sâu giúp anh", context: "bé 3 tuổi nặng 10 kg, còi xương", modelVertical: "notebooks" });
    assert.equal(t.scores[0]!.pick, "nutri");
    assert.ok(t.scores[0]!.score < T);
  });

  it("số liệu kinh doanh ⇒ harness", () => {
    const t = scoreDeepTools({ question: "phân tích sâu vì sao doanh thu tháng này giảm", modelVertical: "woo_bizops" });
    assert.equal(t.scores[0]!.pick, "harness");
  });

  it("«theo sổ» không có lĩnh vực ⇒ notebooks 70", () => {
    const t = scoreDeepTools({ question: "phân tích sâu những gì anh ghi trong sổ tuần này", modelVertical: "notebooks" });
    assert.deepEqual([t.scores[0]!.pick, t.scores[0]!.score], ["notebooks", 70]);
  });

  it("không tín hiệu gì ⇒ chỉ còn đoán của model, 30 điểm", () => {
    const t = scoreDeepTools({ question: "phân tích sâu giúp anh", modelVertical: "notebooks" });
    assert.deepEqual([t.scores[0]!.pick, t.scores[0]!.score], ["notebooks", 30]);
  });

  it("chủ gọi tên MPR + lĩnh vực ⇒ explicit", () => {
    assert.equal(scoreDeepTools({ question: "dinh dưỡng của bé", ownerText: "chạy MPR dinh dưỡng cho bé" }).explicit, true);
  });
});

describe("deep-route: quyết định R1–R6", () => {
  const nutri = scoreDeepTools({ question: "dinh dưỡng và cân nặng của bé trong sổ", ownerText: "phân tích sâu theo notebook" });

  it("R1: đủ rõ mảng + sổ ⇒ chạy luôn, câu «Hiểu» nêu mảng và sổ", () => {
    const r = decideDeepRoute({ ...nutri, focus: results([1, 3, 7]), threshold: T, round: 0, titles: new Map([[1, "Zalo · 01/10"]]) });
    assert.equal(r.kind, "run");
    if (r.kind !== "run") return;
    assert.equal(r.rule, "R1");
    assert.equal(r.pick, "nutri");
    assert.deepEqual(r.notebookIds, [1, 3, 7]);
    assert.match(r.understood, /MPR, mảng dinh dưỡng\) trên 3 sổ: Zalo · 01\/10/);
    assert.match(r.understood, /dừng phân tích/);
  });

  it("R2: mảng rõ, sổ chưa rõ ⇒ hỏi chọn sổ", () => {
    const r = decideDeepRoute({ ...nutri, focus: choice, threshold: T, round: 0 });
    assert.equal(r.kind, "ask");
    if (r.kind === "ask") {
      assert.equal(r.rule, "R2");
      assert.match(r.question, /1\. Zalo · 01\/10/);
    }
  });

  it("R3: không nhắc sổ, mảng chưa rõ ⇒ hỏi cách làm, ≤ 3 lựa chọn, có «trả lời nhanh»", () => {
    const t = scoreDeepTools({ question: "phân tích sâu giúp anh", context: "bé còi xương", modelVertical: "med" });
    const r = decideDeepRoute({ ...t, focus: null, threshold: T, round: 0 });
    assert.equal(r.kind, "ask");
    if (r.kind === "ask") {
      assert.equal(r.rule, "R3");
      assert.ok(r.options.length <= 3);
      assert.equal(r.options.at(-1), "quick");
    }
  });

  it("R4: cả hai chưa rõ ⇒ MỘT câu gộp", () => {
    const t = scoreDeepTools({ question: "phân tích sâu sổ của anh", modelVertical: "med" });
    const weak = { ...t, scores: t.scores.map((s) => ({ ...s, score: 30 })) };
    const r = decideDeepRoute({ ...weak, focus: choice, threshold: T, round: 0 });
    assert.equal(r.kind, "ask");
    if (r.kind === "ask") {
      assert.equal(r.rule, "R4");
      assert.match(r.question, /sổ gần nhất: Zalo · 01\/10/);
    }
  });

  it("R5: đã hỏi 2 vòng ⇒ chạy lựa chọn khớp nhất, nói rõ", () => {
    const t = scoreDeepTools({ question: "phân tích sâu giúp anh", modelVertical: "notebooks" });
    const r = decideDeepRoute({ ...t, focus: choice, threshold: T, round: 2 });
    assert.equal(r.kind, "run");
    if (r.kind === "run") {
      assert.equal(r.rule, "R5");
      assert.match(r.understood, /chưa chọn được/);
    }
  });

  it("R6: chủ gọi tên MPR ⇒ chạy, không hỏi", () => {
    const t = scoreDeepTools({ question: "dinh dưỡng của bé", ownerText: "chạy MPR dinh dưỡng" });
    const r = decideDeepRoute({ ...t, focus: null, threshold: T, round: 0 });
    assert.deepEqual([r.kind, r.kind === "run" ? r.rule : ""], ["run", "R6"]);
  });

  it("chủ trả lời câu hỏi bằng số ⇒ chạy đúng lựa chọn; chọn «nhanh» ⇒ quick", () => {
    const t = scoreDeepTools({ question: "phân tích sâu giúp anh", modelVertical: "notebooks" });
    const r = decideDeepRoute({ ...t, focus: null, threshold: T, round: 1, picked: parseDeepPick("2", ["med", "nutri", "quick"]) });
    assert.deepEqual([r.kind, r.kind === "run" ? r.pick : ""], ["run", "nutri"]);
    assert.equal(decideDeepRoute({ ...t, focus: null, threshold: T, round: 1, picked: "quick" }).kind, "quick");
  });

  it("số liệu kinh doanh ⇒ chuyển sang harness, không xếp MPR", () => {
    const t = scoreDeepTools({ question: "phân tích sâu doanh thu và đơn hàng tháng 9" });
    assert.equal(decideDeepRoute({ ...t, focus: null, threshold: T, round: 0 }).kind, "harness");
  });

  it("lĩnh vực đọc được sổ nhưng chủ không nhắc sổ: chỉ thêm sổ khi khoanh vùng chắc, không bao giờ hỏi sổ", () => {
    const t = scoreDeepTools({ question: "chế độ dinh dưỡng cho trẻ còi xương" });
    const strong = decideDeepRoute({ ...t, focus: results([5]), threshold: T, round: 0 });
    assert.deepEqual(strong.kind === "run" ? strong.notebookIds : null, [5]);
    const unsure = decideDeepRoute({ ...t, focus: choice, threshold: T, round: 0 });
    assert.deepEqual([unsure.kind, unsure.kind === "run" ? unsure.notebookIds : null], ["run", []]);
  });
});

describe("deep-route: lời chủ", () => {
  it("parseDeepPick: số, thứ tự, «nhanh», tên mảng", () => {
    const o = ["med", "nutri", "quick"];
    assert.equal(parseDeepPick("1", o), "med");
    assert.equal(parseDeepPick("cái thứ hai", o), "nutri");
    assert.equal(parseDeepPick("trả lời nhanh thôi", o), "quick");
    assert.equal(parseDeepPick("dinh dưỡng", o), "nutri");
    assert.equal(parseDeepPick("ok", o), null);
  });

  it("nhận ra «dừng phân tích» / «huỷ phân tích»", () => {
    assert.equal(asksToCancelDeep("dừng phân tích nhé"), true);
    assert.equal(asksToCancelDeep("Huỷ phân tích"), true);
    assert.equal(asksToCancelDeep("dừng xe"), false);
  });
});
