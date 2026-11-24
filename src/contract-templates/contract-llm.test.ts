import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clipMiddle, evalMoneyExpr, fieldsPrompt, parseFields, parseJson, parseValues, valuesPrompt } from "./contract-llm.js";
import { CONTRACT_FIELDS } from "./contract-docx-test-helper.js";

// [2026-10-18 13:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K4
describe("PHASE-0.120 contract-llm — prompts", () => {
  it("L1 the fields prompt carries the contract text and the rules; a retry lists the previous errors; long text keeps head + tail", () => {
    const p = fieldsPrompt("HỢP ĐỒNG DỊCH VỤ\nBÊN B: Công ty TNHH Biển Xanh");
    assert.match(p.system, /NGUYÊN VĂN/);
    assert.match(p.system, /role "party"/);
    assert.match(p.user, /Công ty TNHH Biển Xanh/);
    assert.equal(p.clipped, false);
    const r = fieldsPrompt("x", ['trường "ben_b": đoạn mẫu KHÔNG có trong file']);
    assert.match(r.user, /SỬA các lỗi này/);
    const long = "A".repeat(20_000) + "GIỮA" + "B".repeat(20_000);
    const c = clipMiddle(long, 1000);
    assert.equal(c.clipped, true);
    assert.ok(c.text.startsWith("AAAA") && c.text.endsWith("BBBB") && !c.text.includes("GIỮA"));
    assert.ok(c.text.length < 1100);
  });

  it("L2 the values prompt lists the fields (with the old sample), the owner's words in order, today's date and the headings", () => {
    const p = valuesPrompt(CONTRACT_FIELDS.slice(0, 3), ["công ty ABC, MST 0101", "phạt 8%/ngày"], "18/10/2026", ["Điều 1: Bên A cam kết", "Điều 2: Thanh toán"]);
    assert.match(p.user, /Hôm nay: 18\/10\/2026/);
    assert.match(p.user, /- so_hd \| Số hợp đồng \| text \| bắt buộc \| mẫu cũ: «16\/2026\/HĐDV-PN»/);
    assert.match(p.user, /1\. công ty ABC, MST 0101\n2\. phạt 8%\/ngày/);
    assert.match(p.user, /- Điều 2: Thanh toán/);
  });
});

describe("PHASE-0.120 contract-llm — parseFields", () => {
  const good = JSON.stringify({ fields: CONTRACT_FIELDS.map((f) => ({ ...f })) });

  it("F1 a clean list, a fenced list and string booleans are read; party/of/blank survive; blank only on text/number", () => {
    const a = parseFields(good);
    assert.ok(a.ok && a.fields.length === CONTRACT_FIELDS.length);
    const b = parseFields("```json\n" + JSON.stringify({ fields: [{ key: "so_hd", label: "Số hợp đồng", sample: "16/2026/HĐDV-PN", kind: "text", required: "true", blank: "true" }, { key: "ben_b", label: "Bên B", sample: "Công ty X", kind: "text", required: true, role: "party" }, { key: "tien", label: "Tiền", sample: "36.000.000", kind: "money", blank: true }] }) + "\n```");
    assert.ok(b.ok);
    if (b.ok) {
      assert.equal(b.fields[0]!.blank, true);
      assert.equal(b.fields[0]!.required, true);
      assert.equal(b.fields[1]!.role, "party");
      assert.equal(b.fields[2]!.blank, undefined);
    }
  });

  it("F2 garbage, no JSON, empty list, a wrong kind ⇒ not ok (the caller retries once with the errors)", () => {
    assert.equal(parseFields("xin lỗi, tôi không đọc được").ok, false);
    assert.equal(parseFields('{"fields":[]}').ok, false);
    assert.equal(parseFields('{"fields":[{"key":"a","label":"A","sample":"x","kind":"weird"}]}').ok, false);
    assert.equal(parseJson("no json here"), undefined);
  });
});

describe("PHASE-0.120 contract-llm — money expression and values", () => {
  it("M1 evalMoneyExpr: multiplication of integers only, with the VN thousand dots", () => {
    assert.equal(evalMoneyExpr("30 x 1.200.000"), 36_000_000);
    assert.equal(evalMoneyExpr("30×1200000"), 36_000_000);
    assert.equal(evalMoneyExpr("2 * 15 * 1.000.000"), 30_000_000);
    for (const bad of ["30", "30 + 1.200.000", "1.5 x 2", "0 x 5", "abc x 2", "2 x 3 x 4 x 5 x 6", "999.999.999 x 999.999.999"]) assert.equal(evalMoneyExpr(bad), null, bad);
  });

  it("V1 values: numbers become strings, unknown keys and money_words are dropped, a money expression is computed by CODE", () => {
    const f = CONTRACT_FIELDS;
    const r = parseValues(JSON.stringify({ values: { ben_b: "Công ty ABC", so_khach: 30, tong: "30 x 1.200.000", tong_chu: "ba mươi sáu triệu", khong_co: "x", mst: "  " }, missing: ["Địa chỉ bên B"] }), f);
    assert.ok(r.ok);
    if (r.ok) {
      assert.deepEqual(r.parsed.values, { ben_b: "Công ty ABC", so_khach: "30", tong: "36000000" });
      assert.deepEqual(r.parsed.missing, ["Địa chỉ bên B"]);
      assert.deepEqual(r.errors, []);
    }
  });

  it("V2 a money expression that cannot be computed is an ERROR for that field, never a guessed number", () => {
    const r = parseValues(JSON.stringify({ values: { tong: "khoảng 30 x một triệu hai" } }), CONTRACT_FIELDS);
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.parsed.values.tong, undefined);
      assert.match(r.errors[0] ?? "", /Tổng giá trị: biểu thức/);
    }
  });

  it("V3 extra clauses: trimmed, ≤ 600 chars, ≤ 5, empty ones dropped", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ after: "Điều 2", text: `Điều khoản ${i + 1}` }));
    const r = parseValues(JSON.stringify({ extra_clauses: [{ after: "  Điều 1 ", text: "  Phạt   8%  " }, { text: "" }, { text: "x".repeat(900) }, ...many] }), CONTRACT_FIELDS);
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.parsed.extra.length, 5);
      assert.deepEqual(r.parsed.extra[0], { after: "Điều 1", text: "Phạt 8%" });
      assert.equal(r.parsed.extra[1]!.text.length, 600);
    }
    assert.equal(parseValues("không phải JSON", CONTRACT_FIELDS).ok, false);
  });
});
