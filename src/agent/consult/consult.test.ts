/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G1/G2 — consult-result parser, điểm D95-16, chọn ≤ 3, khối prompt ≤ 3 KB; fixture consult/* dùng chung với PHP
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { consultDir } from "../../../contracts/checksum.js";
import { bizcityConsultBlock, CONSULT_BLOCK_MAX_BYTES } from "./consult-block.js";
import { bizcityClampMinScore, bizcityNamedMatches, bizcityOnConsultPicked, bizcityPickConsult } from "./consult-pick.js";
import { parseConsultResult, type BizCityConsultItem } from "./consult-result.js";
import { bizcityConsultHasTerm, bizcityConsultNorm, bizcityConsultScore, type BizCityScoreInput } from "./consult-score.js";

const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(consultDir(), f), "utf8")) as T;
const score = read<{ cases: { name: string; input: BizCityScoreInput; expect: Record<string, unknown> }[] }>("search.score.json");
const pick = read<{ cases: { name: string; min_score: number; items: { ref: string; score: number; excluded_by?: string[] }[]; expect: { picks: string[]; below_threshold: boolean; excluded: string[] } }[] }>("consult.pick.json");
const product = read<{ example: Record<string, unknown> }>("consult.product.json");

describe("consult-score = fixture search.score.json (mọi ca, đúng từng số)", () => {
  for (const c of score.cases) {
    it(c.name, () => {
      assert.deepEqual(bizcityConsultScore(c.input), c.expect);
    });
  }
  it("chuẩn hoá + đồng nghĩa hai chiều", () => {
    assert.equal(bizcityConsultNorm("  Đạm   Sữa BÒ "), "dam sua bo");
    assert.equal(bizcityConsultHasTerm("bé hay khó tiêu", "táo bón", ["tao bon=kho tieu"]), true);
    assert.equal(bizcityConsultHasTerm("bé hay táo bón", "khó tiêu", ["tao bon=kho tieu"]), true);
    assert.equal(bizcityConsultHasTerm("dễ tiêu", "táo bón", ["tao bon=kho tieu"]), false);
  });
});

describe("bizcityPickConsult = fixture consult.pick.json", () => {
  for (const c of pick.cases) {
    it(c.name, () => {
      const items = c.items.map((x) => ({ ref: x.ref, match: { score: x.score, excluded_by: x.excluded_by ?? [] } }));
      const r = bizcityPickConsult({ items, ask_next: ["Bé mấy tuổi?"] }, { minScore: c.min_score });
      assert.deepEqual(r.picks.map((p) => p.ref), c.expect.picks);
      assert.equal(r.belowThreshold, c.expect.below_threshold);
      assert.deepEqual(r.excluded, c.expect.excluded);
      assert.deepEqual(r.askNext, ["Bé mấy tuổi?"]);
    });
  }
  it("ngưỡng kẹp 40–90, sai kiểu ⇒ 60; cùng điểm ⇒ ref tăng dần", () => {
    assert.equal(bizcityClampMinScore(30), 40);
    assert.equal(bizcityClampMinScore(95), 90);
    assert.equal(bizcityClampMinScore("abc"), 60);
    assert.equal(bizcityClampMinScore(undefined), 60);
    const r = bizcityPickConsult({ items: [{ ref: "product:9", match: { score: 70 } }, { ref: "product:10", match: { score: 70 } }] }, { minScore: 60 });
    assert.deepEqual(r.picks.map((p) => p.ref), ["product:10", "product:9"]);
  });
  it("móc vết tư vấn là no-op, không ném", () => {
    assert.doesNotThrow(() => bizcityOnConsultPicked({ tenantId: 1, accountId: "a", personRef: "0".repeat(16), domain: "product", needKeys: [], candidates: [], suggested: [], excluded: [], belowThreshold: true, askNext: [] }));
  });
});

describe("parseConsultResult (consult-result@1)", () => {
  it("fixture consult.product.json ⇒ đủ món, sắp theo điểm, khoá lạ bỏ", () => {
    const r = parseConsultResult({ ...product.example, extra: "x", items: [...(product.example.items as unknown[]), { title: "thiếu ref" }] });
    assert.ok(r);
    assert.equal(r.domain, "product");
    assert.deepEqual(r.items.map((i) => i.ref), ["product:412", "product:801"]);
    assert.equal(r.items[0]!.match.score, 92);
    assert.equal(r.items[0]!.advice?.pitch?.startsWith("Có chất xơ"), true);
    assert.equal(r.items[1]!.advice, null);
    assert.deepEqual(r.ask_next, ["Bé có hay táo bón không?"]);
    assert.equal("extra" in r, false);
  });
  it("chuỗi JSON cũng nhận; sai hợp đồng / không có items ⇒ null", () => {
    assert.ok(parseConsultResult(JSON.stringify(product.example)));
    assert.equal(parseConsultResult({ ...product.example, contract: "consult-result@2.0.0" }), null);
    assert.equal(parseConsultResult({ contract: "consult-result@1.0.0", domain: "product" }), null);
    assert.equal(parseConsultResult("không phải json"), null);
  });
  it("link/ảnh không phải http(s) bị bỏ, next_tool lạ ⇒ none", () => {
    const r = parseConsultResult({ contract: "consult-result@1.0.0", domain: "product", items: [{ ref: "product:1", title: "A", link: "javascript:alert(1)", media: { image_url: "data:x" }, next_tool: "rm -rf", match: { score: 70 } }] });
    assert.equal(r?.items[0]!.link, "");
    assert.equal(r?.items[0]!.media.image_url, "");
    assert.equal(r?.items[0]!.next_tool, "none");
  });
});

describe("bizcityConsultBlock (≤ 3 KB, advice bọc dữ liệu ngoài)", () => {
  const r = parseConsultResult(product.example)!;
  it("món đã chọn + ref cho thẻ + advice nằm trong khối dữ liệu ngoài", () => {
    const p = bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60 });
    const b = bizcityConsultBlock(r, p, 60);
    assert.match(b, /\[product:412\]/);
    assert.match(b, /send_product_card\) chỉ nhận đúng các ref trên: product:412, product:801/);
    assert.match(b, /<noi_dung_ngoai[^>]*>[\s\S]*Có chất xơ GOS[\s\S]*<\/noi_dung_ngoai>/);
    assert.ok(Buffer.byteLength(b, "utf8") <= CONSULT_BLOCK_MAX_BYTES);
  });
  it("dưới ngưỡng ⇒ không gợi ý, dặn hỏi một câu từ ask_next", () => {
    const p = bizcityPickConsult<BizCityConsultItem>(r, { minScore: 90 + 5 });
    const b = bizcityConsultBlock(r, { ...p, picks: [], belowThreshold: true, named: [] }, 90);
    assert.match(b, /KHÔNG gợi ý món/);
    assert.match(b, /Bé có hay táo bón không\?/);
  });
  // [2026-10-09 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q1 (Q95-2, T95-47) — giá ẩn/rỗng ⇒ "giá liên hệ", không bao giờ "0đ" hay số bịa
  it("price null ⇒ «giá liên hệ», không có số tiền", () => {
    const items = (product.example.items as Record<string, unknown>[]).map((it) => ({ ...it, facts: { ...(it.facts as Record<string, unknown>), price: null, regular_price: null } }));
    const rr = parseConsultResult({ ...product.example, items })!;
    const b = bizcityConsultBlock(rr, bizcityPickConsult<BizCityConsultItem>(rr, { minScore: 60 }), 60);
    assert.match(b, /giá liên hệ/);
    assert.doesNotMatch(b, /\d[\d.]*\s?(đ|VND)(?![a-zà-ỹ])/i);
  });
  it("advice rất dài ⇒ vẫn ≤ 3 KB", () => {
    const big = { ...product.example, items: (product.example.items as Record<string, unknown>[]).map((it, i) => ({ ...it, ref: `product:${900 + i}`, title: "T".repeat(190), advice: { pitch: "P".repeat(300), audience: ["a".repeat(40), "b".repeat(40)], goals: ["g".repeat(40)], avoid_for: ["x".repeat(40)] }, compliance: "C".repeat(200), match: { score: 80, basis: "advice", reasons: ["age_fit", "audience_fit", "budget_fit"], gaps: [] } })) };
    const rr = parseConsultResult({ ...big, items: [...big.items, { ...big.items[0], ref: "product:999" }] })!;
    const b = bizcityConsultBlock(rr, bizcityPickConsult<BizCityConsultItem>(rr, { minScore: 60 }), 60);
    assert.ok(Buffer.byteLength(b, "utf8") <= CONSULT_BLOCK_MAX_BYTES, `bytes ${Buffer.byteLength(b, "utf8")}`);
  });
});

// [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b — R-BCB-9 ngoại lệ: khách gọi ĐÚNG TÊN món ⇒ gợi ý + gửi thẻ luôn, không áp ngưỡng
// (chat thật "brain eye ?": shop CÓ món, khách chưa nêu nhu cầu ⇒ điểm ~48 < 60 ⇒ trước đây nói "shop chưa có")
describe("khách gọi đúng tên món — bỏ ngưỡng, gợi ý luôn", () => {
  const raw = [
    { ref: "product:7193", title: "Thực phẩm bảo vệ sức khỏe SprinGen Super Eye - Brain Drops", facts: { price: 0, currency: "VND", stock: "instock" }, next_tool: "order", match: { score: 48, basis: "attrs", reasons: [], gaps: ["age", "goals"], excluded_by: [] } },
    { ref: "product:7200", title: "Sữa bột Alpha 800g", facts: { price: 545000, currency: "VND", stock: "instock" }, next_tool: "order", match: { score: 52, basis: "attrs", reasons: [], gaps: [], excluded_by: [] } },
    { ref: "product:7201", title: "Sữa bột Beta 800g", facts: { price: 520000, currency: "VND", stock: "instock" }, next_tool: "order", match: { score: 51, basis: "attrs", reasons: [], gaps: [], excluded_by: [] } },
    { ref: "product:7202", title: "Sữa bột Gamma 400g", facts: { price: 300000, currency: "VND", stock: "instock" }, next_tool: "order", match: { score: 50, basis: "attrs", reasons: [], gaps: [], excluded_by: [] } },
    { ref: "product:7203", title: "Sữa tươi E 1L", facts: { price: 38000, currency: "VND", stock: "instock" }, next_tool: "order", match: { score: 49, basis: "attrs", reasons: [], gaps: [], excluded_by: [] } },
  ];
  const r = parseConsultResult({ contract: "consult-result@1.0.0", domain: "product", items: raw })!;

  it("tên chứa đủ ≥ 2 từ khách nhắc (không dấu, không phân biệt hoa thường)", () => {
    assert.deepEqual(bizcityNamedMatches(r.items, "brain eye").map((x) => x.ref), ["product:7193"]);
    assert.deepEqual(bizcityNamedMatches(r.items, "BRAIN  Eye ?").map((x) => x.ref), ["product:7193"]);
    assert.deepEqual(bizcityNamedMatches(r.items, "super eye brain drops").map((x) => x.ref), ["product:7193"]);
    assert.deepEqual(bizcityNamedMatches(r.items, "dha dầu cá"), [], "không món nào có tên như vậy");
    assert.deepEqual(bizcityNamedMatches(r.items, ""), []);
    assert.deepEqual(bizcityNamedMatches(r.items, undefined), []);
  });

  it("tên NHÓM / chưa rõ món nào: một từ hoặc khớp ≥ 2 món ⇒ đi đường điểm + ngưỡng như cũ", () => {
    assert.deepEqual(bizcityNamedMatches(r.items, "sữa"), [], "một từ");
    assert.deepEqual(bizcityNamedMatches(r.items, "sữa bột"), [], "khớp 3 món ⇒ còn phải hỏi món nào");
    assert.deepEqual(bizcityNamedMatches(r.items, "sữa bột alpha").map((x) => x.ref), ["product:7200"], "đủ tên ⇒ đúng 1 món");
  });

  it("món bị loại vì chống chỉ định không bao giờ được chọn theo tên", () => {
    const eye = r.items.find((x) => x.ref === "product:7193")!; // parseConsultResult xếp theo điểm ⇒ không dựa vào chỉ số
    const ex = [{ ...eye, match: { ...eye.match, excluded_by: ["dị ứng"] } }];
    assert.deepEqual(bizcityNamedMatches(ex, "brain eye"), []);
    const p = bizcityPickConsult<BizCityConsultItem>({ items: ex, ask_next: [] }, { minScore: 60, query: "brain eye" });
    assert.deepEqual(p.picks, []);
    assert.deepEqual(p.excluded, ["product:7193"]);
  });

  it("pick: gọi đúng tên ⇒ chọn món đó dù điểm < ngưỡng, không kèm món khác; không gọi tên ⇒ như cũ", () => {
    const named = bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60, query: "brain eye" });
    assert.deepEqual(named.picks.map((x) => x.ref), ["product:7193"]);
    assert.equal(named.belowThreshold, false);
    assert.deepEqual(named.named, ["product:7193"]);
    const plain = bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60, query: "sữa" });
    assert.deepEqual(plain.picks, []);
    assert.equal(plain.belowThreshold, true);
    assert.deepEqual(plain.named, []);
    assert.deepEqual(bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60 }).named, [], "không có query ⇒ không có món gọi tên");
  });

  it("khối chữ: gọi đúng tên ⇒ dặn nói shop có, gửi thẻ ngay, không hỏi thêm, không món khác; giá 0 ⇒ giá liên hệ", () => {
    const p = bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60, query: "brain eye" });
    const b = bizcityConsultBlock(r, p, 60);
    assert.match(b, /ĐÚNG TÊN món/);
    assert.match(b, /gửi thẻ ngay/);
    assert.ok(b.includes("[product:7193] Thực phẩm bảo vệ sức khỏe SprinGen Super Eye"));
    assert.match(b, /giá liên hệ/);
    assert.ok(b.includes("(send_product_card) chỉ nhận đúng các ref trên: product:7193"));
    assert.doesNotMatch(b, /product:7200/);
    assert.doesNotMatch(b, /KHÔNG gợi ý món, KHÔNG gửi thẻ/);
    const none = bizcityConsultBlock(r, bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60, query: "dha dầu cá" }), 60);
    assert.doesNotMatch(none, /ĐÚNG TÊN món/);
    assert.match(none, /KHÔNG gợi ý món/);
    assert.ok(Buffer.byteLength(b, "utf8") <= CONSULT_BLOCK_MAX_BYTES);
  });
});
