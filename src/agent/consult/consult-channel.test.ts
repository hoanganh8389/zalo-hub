// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L30 — the doctor-rule block on a channel that cannot send product cards (test, not shipped logic)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityConsultBlock } from "./consult-block.js";
import { bizcityPickConsult } from "./consult-pick.js";
import { parseConsultResult } from "./consult-result.js";

const result = parseConsultResult({
  contract: "consult-result@1.0.0",
  domain: "product",
  as_of: "2026-10-15T00:00:00Z",
  items: [
    { ref: "product:412", title: "Kem hăm chàm sữa Bon Bon", facts: { price: 189000, currency: "VND", stock: "instock" }, media: { image_url: "https://shop.example/412.jpg" }, link: "https://shop.example/p/412", match: { score: 82, basis: "need", reasons: ["hăm"], gaps: [] }, next_tool: "order.create" },
    { ref: "product:801", title: "Sữa tắm dịu nhẹ", facts: { price: 99000, currency: "VND", stock: "instock" }, link: "https://shop.example/p/801", match: { score: 64, basis: "need", reasons: [], gaps: [] }, next_tool: "none" },
  ],
  ask_next: ["Bé mấy tháng?"],
})!;
const pick = bizcityPickConsult(result, { minScore: 60 });

describe("bizcityConsultBlock — kênh chat không có công cụ gửi thẻ (Messenger)", () => {
  it("cards:false ⇒ link nằm trong dòng dữ kiện, dặn ghi «tên · giá · tình trạng · link», KHÔNG nhắc send_product_card", () => {
    const text = bizcityConsultBlock(result, pick, 60, { cards: false });
    assert.match(text, /link: https:\/\/shop\.example\/p\/412/);
    assert.match(text, /Kênh này KHÔNG có công cụ gửi thẻ/);
    assert.doesNotMatch(text, /send_product_card/);
  });
  it("mặc định (Zalo) giữ nguyên: nhắc send_product_card, không in link vào dòng dữ kiện", () => {
    const text = bizcityConsultBlock(result, pick, 60);
    assert.match(text, /send_product_card/);
    assert.doesNotMatch(text, /link: https:/);
  });
  it("gọi đúng tên món trên kênh không có thẻ ⇒ ghi ngay trong câu trả lời, không bảo gửi thẻ", () => {
    const named = bizcityPickConsult(result, { minScore: 60, query: "kem hăm chàm sữa bon bon" });
    const text = bizcityConsultBlock(result, named, 60, { cards: false });
    assert.doesNotMatch(text, /send_product_card/);
    assert.match(text, /ghi ngay trong câu trả lời/);
  });
  it("khối vẫn ≤ 3 KB", () => {
    assert.ok(Buffer.byteLength(bizcityConsultBlock(result, pick, 60, { cards: false }), "utf8") <= 3072);
  });
});
