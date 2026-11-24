/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.95 D95-16 v1.1 — ca thật: "dưới 200k có không" ⇒ món 234k phải được NÊU là gần nhất vượt ngân sách, không giấu
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityConsultBlock, bizcityConsultNearBudget } from "./consult-block.js";
import { bizcityPickConsult } from "./consult-pick.js";
import type { BizCityConsultItem } from "./consult-result.js";

const item = (ref: string, price: number, score: number, excluded: string[] = []): BizCityConsultItem =>
  ({ ref, title: ref, facts: { price, currency: "VND", stock: "instock" }, match: { score, basis: "advice", reasons: [], gaps: [], excluded_by: excluded }, media: {}, link: `https://shop.vn/${ref}/` }) as unknown as BizCityConsultItem;

describe("bizcityConsultNearBudget (pure)", () => {
  const items = [item("ostelin", 234000, 56), item("dat", 400000, 70), item("xa", 250000, 30), item("cam", 210000, 58, ["sỏi thận"])];
  it("picks the item that only misses on price (score ≥ min−10, price ≤ 150 % budget, not contraindicated)", () => {
    assert.equal(bizcityConsultNearBudget(items, 60, 200000)?.ref, "ostelin");
  });
  it("no budget ⇒ none; price over 150 % ⇒ none", () => {
    assert.equal(bizcityConsultNearBudget(items, 60, undefined), null);
    assert.equal(bizcityConsultNearBudget([item("dat", 400000, 70)], 60, 200000), null);
  });
});

describe("bizcityConsultBlock with budget", () => {
  const result = { domain: "product", as_of: "2026-10-11", items: [item("ostelin", 234000, 56)], truncated: false } as never;
  it("below threshold + near item ⇒ says it is over budget by how much and allows its card", () => {
    const pick = bizcityPickConsult<BizCityConsultItem>(result, { minScore: 60 });
    const near = bizcityConsultNearBudget((result as { items: BizCityConsultItem[] }).items, 60, 200000);
    const text = bizcityConsultBlock(result, pick, 60, { budgetMax: 200000, near });
    assert.match(text, /vượt 34\.000đ/);
    assert.match(text, /được gửi thẻ ostelin/);
    assert.doesNotMatch(text, /KHÔNG gợi ý món, KHÔNG gửi thẻ/);
  });
  it("a pick over budget ⇒ instruction to say by how much", () => {
    const r = { domain: "product", as_of: "", items: [item("ostelin", 234000, 66)], truncated: false } as never;
    const text = bizcityConsultBlock(r, bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60 }), 60, { budgetMax: 200000 });
    assert.match(text, /Ngân sách khách nói: 200\.000đ/);
  });
});

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] D95-16 v1.1b — ca thật 13:45: món canxi + D3 điểm 54 (ngưỡng 60), trong ngân sách ⇒ "gần đạt", không nói "chưa có"
import { bizcityConsultNearFit } from "./consult-block.js";
describe("bizcityConsultNearFit (pure)", () => {
  it("within budget, score in [max(40, min−20), min), not contraindicated ⇒ the near-fit item; otherwise none", () => {
    const items = [item("ostelin", 234000, 54), item("kem", 200000, 35), item("cam", 150000, 58, ["sỏi thận"])];
    assert.equal(bizcityConsultNearFit(items, 60, 300000)?.ref, "ostelin");
    assert.equal(bizcityConsultNearFit(items, 60, 200000), null, "over budget is the near-budget path, not near-fit");
    assert.equal(bizcityConsultNearFit([item("kem", 200000, 35)], 60, undefined), null, "below 40 never");
  });
  it("block says near-fit cautiously and allows the card", () => {
    const r = { domain: "product", as_of: "", items: [item("ostelin", 234000, 54)], truncated: false } as never;
    const pick = bizcityPickConsult<BizCityConsultItem>(r, { minScore: 60 });
    const text = bizcityConsultBlock(r, pick, 60, { budgetMax: 300000, nearFit: bizcityConsultNearFit((r as { items: BizCityConsultItem[] }).items, 60, 300000) });
    assert.match(text, /GẦN ĐẠT \(điểm 54/);
    assert.match(text, /THẬN TRỌNG/);
    assert.match(text, /được gửi thẻ ostelin/);
  });
});
