/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — từ điển khen / chê (doc 35 C-BM3): có dấu / không dấu, emoji, tin ngắn ≤ 80 ký tự,
// tin dài chỉ khớp nguyên cụm, chê thắng khen, phủ định, ngoại lệ "chuẩn bị" / "giới thiệu", tín hiệu RFT ⇒ redo, từ điển hỏng bị loại.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUNDLED_DICT, classifyGuruFeedback, detectGuruFeedback, sanitizeDict, TERM_ID_RE } from "./guru-feedback-detect.js";

const k = (t: string) => detectGuruFeedback(t);

describe("guru-feedback-dict@1 (đóng gói)", () => {
  it("mọi term có id hợp lệ, không trùng, kind praise|complaint, có ít nhất một cụm / emoji", () => {
    const ids = new Set<string>();
    for (const t of BUNDLED_DICT.terms) {
      assert.match(t.id, TERM_ID_RE, t.id);
      assert.ok(!ids.has(t.id), `trùng id ${t.id}`);
      ids.add(t.id);
      assert.ok(t.kind === "praise" || t.kind === "complaint");
      assert.ok((t.phrases?.length ?? 0) + (t.accented?.length ?? 0) + (t.emoji?.length ?? 0) > 0, t.id);
    }
    assert.equal(BUNDLED_DICT.max_chars, 80);
    assert.deepEqual(sanitizeDict(BUNDLED_DICT)?.terms.length, BUNDLED_DICT.terms.length);
  });
});

describe("detectGuruFeedback — khen", () => {
  for (const [t, term] of [
    ["Cảm ơn bạn nhiều nhé", "p_cam_on"],
    ["cam on ban", "p_cam_on"],
    ["CÁM ƠN", "p_cam_on"],
    ["thanks", "p_thanks"],
    ["Tốt lắm em", "p_tot_lam"],
    ["tot lam", "p_tot_lam"],
    ["tuyệt vời", "p_tuyet"],
    ["Tuyệt!", "p_tuyet"],
    ["hay quá", "p_hay_qua"],
    ["ok bạn", "p_ok_ban"],
    ["Chuẩn", "p_chuan"],
    ["chuẩn luôn", "p_chuan"],
    ["giỏi quá", "p_gioi"],
    ["👍", "p_emoji"],
    ["❤️", "p_emoji"],
    ["🥰🥰", "p_emoji"],
    ["/-strong", "p_emoji"],
  ] as const) {
    it(`"${t}" ⇒ ${term}`, () => assert.deepEqual(k(t), { kind: "praise", term }));
  }
  it("không khen: câu hỏi thường, phủ định, 'chuẩn bị', 'giới thiệu', 'tuyết' (không đúng dấu)", () => {
    for (const t of ["Shop còn hàng không?", "không tốt lắm", "chưa chuẩn lắm", "em chuẩn bị gửi", "giới thiệu cho chị sản phẩm", "tuyết rơi", "ok", "không, cảm ơn", ""]) {
      assert.equal(k(t), null, t);
    }
  });
  it("tin dài > 80 ký tự: cụm ≥ 2 từ vẫn trúng (khớp nguyên cụm), từ đơn / emoji thì không", () => {
    const tail = " giờ cho mình hỏi thêm về giá sản phẩm bên shop có giao hàng tới quận 7 vào cuối tuần này không ạ";
    assert.ok([...`👍${tail}`].length > 80);
    assert.deepEqual(k(`Cảm ơn em${tail}`), { kind: "praise", term: "p_cam_on" });
    assert.equal(k(`Chuẩn${tail}`), null);
    assert.equal(k(`👍${tail}`), null);
  });
});

describe("detectGuruFeedback — chê", () => {
  for (const [t, term] of [
    ["sai rồi", "c_sai_roi"],
    ["sai roi em oi", "c_sai_roi"],
    ["không đúng", "c_khong_dung"],
    ["dở quá", "c_do"],
    ["chán", "c_chan"],
    ["tệ thật", "c_te"],
    ["không hiểu gì luôn", "c_khong_hieu"],
    ["trả lời gì vậy", "c_tra_loi_gi"],
    ["👎", "c_emoji"],
    ["😡", "c_emoji"],
  ] as const) {
    it(`"${t}" ⇒ ${term}`, () => assert.deepEqual(k(t), { kind: "complaint", term }));
  }
  it("chê thắng khen trong cùng tin; từ ngắn không dấu không trùng nhầm (kinh tế, do đó, chân)", () => {
    assert.deepEqual(k("cảm ơn nhưng sai rồi"), { kind: "complaint", term: "c_sai_roi" });
    for (const t of ["kinh te", "do do", "chan ga", "không dùng nữa"]) assert.equal(k(t), null, t);
  });
});

describe("classifyGuruFeedback — thêm tín hiệu right-first-time@1", () => {
  it("làm lại / gửi lại / sửa ⇒ redo với term rft_<followup>", () => {
    assert.deepEqual(classifyGuruFeedback("làm lại đi em"), { kind: "redo", term: "rft_redo" });
    assert.deepEqual(classifyGuruFeedback("ý anh là file tháng 9"), { kind: "redo", term: "rft_correction" });
  });
  it("chê theo từ điển đi trước RFT; khen chỉ khi không có tín hiệu làm lại", () => {
    assert.deepEqual(classifyGuruFeedback("sai rồi, làm lại"), { kind: "complaint", term: "c_sai_roi" });
    assert.deepEqual(classifyGuruFeedback("cảm ơn, gửi lại giúp anh bản pdf"), { kind: "redo", term: "rft_redo" });
    assert.deepEqual(classifyGuruFeedback("cảm ơn em"), { kind: "praise", term: "p_cam_on" });
    assert.equal(classifyGuruFeedback("cho anh xem giá áo"), null);
  });
});

describe("sanitizeDict (bản sửa ở DATA_DIR)", () => {
  it("bỏ term sai id / kind; rỗng hoặc hỏng ⇒ null; max_chars ngoài khoảng ⇒ 80", () => {
    assert.equal(sanitizeDict(null), null);
    assert.equal(sanitizeDict({ terms: [{ id: "Bad Id", kind: "praise", phrases: ["x"] }] }), null);
    const d = sanitizeDict({ max_chars: 9999, terms: [{ id: "p_x", kind: "praise", phrases: ["ngon"] }, { id: "c_y", kind: "meh", phrases: ["a"] }] })!;
    assert.equal(d.terms.length, 1);
    assert.equal(d.max_chars, 80);
    assert.deepEqual(detectGuruFeedback("ngon", d), { kind: "praise", term: "p_x" });
  });
});
