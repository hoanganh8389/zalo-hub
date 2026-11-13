/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL3 — mô hình view "⑩ Khen & chê": chuẩn hoá thân, che lần hai, query lọc, nhãn term.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guruFeedbackQuery, maskAgain, normalizeGuruFeedback, termLabel } from "./ops-guru-feedback-model";
// [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL4 — panel "📖 Từ điển khen / chê"
import { addPhrase, cleanPhrase, customTermId, dictChanges, dictPayload, normalizeDict, phraseError, phraseListOf, removePhrase, termsOfKind } from "./ops-guru-feedback-model";

describe("ops-guru-feedback-model", () => {
  it("chuẩn hoá: bỏ dòng sai kind, turn_ref ⇒ turn_id, che lần hai, terms sắp theo số lần", () => {
    const m = normalizeGuruFeedback({
      days: 30,
      total: 3,
      counts: { praise: 2, complaint: 1, redo: 0, reviewed: 1 },
      terms: { p_cam_on: 1, c_sai_roi: 2 },
      gurus: [0, 12],
      items: [
        { id: 9, at: "2026-10-28T03:00:00Z", day: "2026-10-28", tenant_id: 42, account_id: "100001", guru_id: 12, kind: "praise", term: "p_cam_on", turn_ref: "agent_turns:55", customer_text: "cảm ơn, số em 0912345678", guru_reply: null, tools: ["a"], reviewed: true },
        { id: 10, kind: "meh" },
        { id: 11, kind: "redo", turn_ref: "bad", customer_text: "x@y.com" },
      ],
    });
    assert.equal(m.items.length, 2);
    assert.equal(m.items[0]!.turn_id, 55);
    assert.equal(m.items[0]!.customer_text, "cảm ơn, số em ***");
    assert.equal(m.items[1]!.turn_id, null);
    assert.equal(m.items[1]!.customer_text, "***@***");
    assert.deepEqual(m.terms, [["c_sai_roi", 2], ["p_cam_on", 1]]);
    assert.deepEqual(m.counts, { praise: 2, complaint: 1, redo: 0, reviewed: 1 });
    assert.deepEqual(normalizeGuruFeedback(null).items, []);
  });
  it("query bỏ trường rỗng, 7 ngày mặc định; nhãn term; maskAgain null-safe", () => {
    assert.equal(guruFeedbackQuery({ days: 7 }), "");
    assert.equal(guruFeedbackQuery({ days: 30, tenant: "42", kind: "praise", term: "", tool: "yes" }), "?days=30&tenant=42&kind=praise&tool=yes");
    assert.equal(termLabel("p_cam_on"), "cam on");
    assert.equal(termLabel("rft_redo"), "RFT redo");
    assert.equal(maskAgain(null), null);
  });
});

describe("ops-guru-feedback-model — từ điển (S144-CELL4)", () => {
  const raw = {
    source: "data_dir",
    updated_at: "2026-10-28T01:00:00Z",
    dict: {
      max_chars: 80,
      negations: ["khong"],
      terms: [
        { id: "p_cam_on", kind: "praise", phrases: ["cam on", "camon"] },
        { id: "p_tuyet", kind: "praise", accented: ["tuyệt"], except: ["tuyệt chủng"], short_only: true },
        { id: "c_sai_roi", kind: "complaint", phrases: ["sai roi"], emoji: ["👎"] },
        { id: "Bad", kind: "praise", phrases: ["x"] },
        { id: "p_meh", kind: "meh", phrases: ["x"] },
      ],
    },
    hits: { p_cam_on: 7, c_sai_roi: 2, "BAD KEY": 3 },
    hits_days: 30,
    limits: { str_max: 40, list_max: 3, kind_max: 300, terms_max: 100 },
  };
  it("normalizeDict: bỏ term sai, đếm trúng theo term, thứ tự từ điển giữ nguyên", () => {
    const m = normalizeDict(raw);
    assert.equal(m.source, "data_dir");
    assert.deepEqual(m.terms.map((t) => t.id), ["p_cam_on", "p_tuyet", "c_sai_roi"]);
    assert.deepEqual(m.hits, { p_cam_on: 7, c_sai_roi: 2 });
    assert.deepEqual(termsOfKind(m, "praise").map((x) => [x.term.id, x.hits]), [["p_cam_on", 7], ["p_tuyet", 0]]);
    assert.equal(normalizeDict(null).terms.length, 0);
    assert.equal(normalizeDict(null).source, "builtin");
  });
  it("phraseListOf: không dấu ⇒ phrases, có dấu ⇒ accented, emoji / mã sticker ⇒ emoji; phraseError chặn regex / điều khiển / quá dài", () => {
    assert.equal(phraseListOf("dinh cao"), "phrases");
    assert.equal(phraseListOf("đỉnh cao"), "accented");
    assert.equal(phraseListOf("cơ"), "accented");
    assert.equal(phraseListOf("🔥"), "emoji");
    assert.equal(phraseListOf("/-strong"), "emoji");
    assert.equal(cleanPhrase("  a   b "), "a b");
    assert.equal(phraseError("a.*b"), "Cụm là chữ thường (literal) — không dùng \\ ^ $ * + ? ( ) [ ] { } | < >.");
    assert.ok(phraseError("a\nb"));
    assert.ok(phraseError("x".repeat(41)));
    assert.ok(phraseError("   "));
    assert.equal(phraseError("5.0 điểm"), null);
  });
  it("addPhrase / removePhrase / dictPayload / dictChanges", () => {
    const saved = normalizeDict(raw);
    // vào nhóm có sẵn, tự xếp danh sách
    const a = addPhrase(saved, "praise", "p_cam_on", "  cám ơn  nhiều ");
    assert.equal(a.error, null);
    assert.equal(a.list, "accented");
    assert.deepEqual(a.model.terms[0]!.accented, ["cám ơn nhiều"]);
    assert.notEqual(a.model, saved, "không sửa mô hình cũ");
    assert.deepEqual(saved.terms[0]!.accented, []);
    // trùng (không phân biệt hoa thường) trong cùng loại ⇒ lỗi
    assert.match(addPhrase(a.model, "praise", "", "CAM ON").error ?? "", /Đã có trong nhóm cam on/);
    // không chọn nhóm ⇒ nhóm "từ thêm" tạo ở CUỐI
    const b = addPhrase(a.model, "complaint", "", "vô lý");
    assert.equal(b.error, null);
    assert.equal(b.model.terms.at(-1)!.id, customTermId("complaint"));
    assert.deepEqual(b.model.terms.at(-1)!.accented, ["vô lý"]);
    // nhóm khác loại ⇒ lỗi; giới hạn list_max = 3
    assert.ok(addPhrase(b.model, "complaint", "p_cam_on", "x y").error);
    const c1 = addPhrase(b.model, "praise", "p_cam_on", "cm on").model;
    assert.match(addPhrase(c1, "praise", "p_cam_on", "cmon").error ?? "", /đủ 3/);
    // bỏ hết cụm của c_sai_roi ⇒ dictPayload bỏ nhóm; except / short_only giữ nguyên
    const d = removePhrase(removePhrase(c1, "c_sai_roi", "phrases", "sai roi"), "c_sai_roi", "emoji", "👎");
    const body = dictPayload(d);
    assert.equal(body.contract, "guru-feedback-dict@1");
    assert.deepEqual(body.terms.map((t) => t.id), ["p_cam_on", "p_tuyet", "c_them"]);
    assert.deepEqual(body.terms[1], { id: "p_tuyet", kind: "praise", accented: ["tuyệt"], except: ["tuyệt chủng"], short_only: true });
    assert.deepEqual(body.negations, ["khong"]);
    assert.deepEqual(dictChanges(saved, d), { added: 3, removed: 2 });
    assert.deepEqual(dictChanges(saved, saved), { added: 0, removed: 0 });
  });
});
