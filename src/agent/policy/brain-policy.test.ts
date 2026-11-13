// [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — test: khối policy (INTERFACES I-1) ⇒ chính sách của lượt; kẹp, trần, cắt 1 KB, khớp gói ↔ tool.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BRAIN_POLICY_MAX_BYTES, bizcityBrainPolicyBytes, bizcityBrainPolicyOf, bizcityPolicyNeedFor, bizcityPolicyOverview } from "./brain-policy.js";

const I1 = {
  contract: "brain-policy@1.0.0",
  version: "p-1a2b3c4d",
  ask: { threshold: 60, max_rounds: 2, max_points: 3, explain: true },
  match: { threshold: 60 },
  packs: {
    "order.create": { need: { product: 40, qty: 15, receiver: 20, address: 25 } },
    "commerce.search_products": { need: { for_whom: 35, goal: 25, facet: 15, budget: 10, constraints: 15 } },
  },
  guru_tools_off: ["video", "music"],
};

describe("brain-policy — bizcityBrainPolicyOf", () => {
  it("ví dụ INTERFACES I-1 đọc đủ", () => {
    const p = bizcityBrainPolicyOf(I1)!;
    assert.equal(p.version, "p-1a2b3c4d");
    assert.deepEqual(p.ask, { threshold: 60, maxRounds: 2, maxPoints: 3, explain: true });
    assert.equal(p.matchThreshold, 60);
    assert.deepEqual(Object.keys(p.packs), ["order.create", "commerce.search_products"]);
    assert.deepEqual(p.guruToolsOff, ["video", "music"]);
    assert.deepEqual(p.warnings, []);
  });

  it("vắng / sai kiểu / contract khác ⇒ null (fallback consult)", () => {
    assert.equal(bizcityBrainPolicyOf(undefined), null);
    assert.equal(bizcityBrainPolicyOf("x"), null);
    assert.equal(bizcityBrainPolicyOf([]), null);
    assert.equal(bizcityBrainPolicyOf({ contract: "other@1.0.0" }), null);
  });

  it("kẹp: threshold 40–90, rounds ≤ 2, points 1–3; sai kiểu ⇒ mặc định; match vắng ⇒ null", () => {
    const p = bizcityBrainPolicyOf({ ask: { threshold: 10, max_rounds: 9, max_points: 0, explain: "x" } })!;
    assert.deepEqual(p.ask, { threshold: 40, maxRounds: 2, maxPoints: 1, explain: true });
    assert.equal(p.matchThreshold, null);
    assert.equal(bizcityBrainPolicyOf({ ask: { threshold: 95 }, match: { threshold: "30" } })!.ask.threshold, 90);
    assert.equal(bizcityBrainPolicyOf({ match: { threshold: "30" } })!.matchThreshold, 40);
    assert.equal(bizcityBrainPolicyOf({ ask: { threshold: "abc" } })!.ask.threshold, 60);
  });

  it("need không cộng 100 / > 12 trường / tên lạ ⇒ bỏ gói đó + cảnh báo; gói không có need bỏ qua im lặng", () => {
    const thirteen = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`f${i}`, i === 0 ? 4 : 8]));
    const p = bizcityBrainPolicyOf({ packs: { a: { need: { x: 50, y: 40 } }, b: { need: thirteen }, c: { need: { "bad key": 100 } }, "knowledge.notebook": { when: "always" }, ok: { need: { x: "60", y: 40 } } } })!;
    assert.deepEqual(Object.keys(p.packs), ["ok"]);
    assert.deepEqual(p.packs.ok!.need, { x: 60, y: 40 });
    assert.equal(p.warnings.filter((w) => w.startsWith("policy_pack_need_invalid")).length, 3);
  });

  it("≤ 24 gói", () => {
    const packs = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, { need: { a: 100 } }]));
    const p = bizcityBrainPolicyOf({ packs })!;
    assert.ok(Object.keys(p.packs).length <= 24);
    assert.ok(p.warnings.includes("policy_packs_over_24"));
  });

  it("> 1 KB ⇒ cắt packs từ cuối, không từ chối", () => {
    const packs = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`action.tool_name_${i}`, { need: { field_alpha: 25, field_beta: 25, field_gamma: 25, field_delta: 25 } }]));
    const p = bizcityBrainPolicyOf({ version: "p-1", packs })!;
    assert.ok(bizcityBrainPolicyBytes(p) <= BRAIN_POLICY_MAX_BYTES);
    assert.ok(Object.keys(p.packs).length < 20 && Object.keys(p.packs).length > 0);
    assert.ok(p.packs["action.tool_name_0"], "cắt từ CUỐI");
    assert.ok(p.warnings.includes("policy_over_1kb_packs_cut"));
  });

  it("guru_tools_off: chỉ id [a-z0-9_], không trùng", () => {
    assert.deepEqual(bizcityBrainPolicyOf({ guru_tools_off: ["Video", "video", "bad id", 3, "music"] })!.guruToolsOff, ["video", "music"]);
  });
});

describe("brain-policy — bizcityPolicyNeedFor (khoá gói ↔ tool)", () => {
  const p = bizcityBrainPolicyOf({ packs: { "action.order.create": { need: { product: 100 } }, "knowledge.products": { need: { for_whom: 100 } }, booking_create: { need: { time: 100 } } } })!;
  it("tên MCP, khoá LLM, bỏ tiền tố action./knowledge., bí danh knowledge.products", () => {
    assert.equal(bizcityPolicyNeedFor(p, { key: "order_create", mcpName: "order.create" })?.pack, "action.order.create");
    assert.equal(bizcityPolicyNeedFor(p, { key: "order_create" })?.pack, "action.order.create");
    assert.equal(bizcityPolicyNeedFor(p, { key: "commerce_search_products", mcpName: "commerce.search_products" })?.pack, "knowledge.products");
    assert.equal(bizcityPolicyNeedFor(p, { key: "booking_create", mcpName: "booking.create" })?.pack, "booking_create");
    assert.equal(bizcityPolicyNeedFor(p, { key: "web_search" }), null);
    assert.equal(bizcityPolicyNeedFor(null, { key: "order_create" }), null);
  });
  it("overview không in trọng số", () => {
    assert.deepEqual(bizcityPolicyOverview(bizcityBrainPolicyOf(I1)), { version: "p-1a2b3c4d", ask_threshold: 60, packs: 2 });
    assert.equal(bizcityPolicyOverview(null), null);
  });
});
