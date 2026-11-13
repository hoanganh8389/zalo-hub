/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C5 — cổng nguyên liệu = fixture automation/scenario.ask.json (cùng ca với PHP) + chạy trong lời gọi
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { automationDir } from "../../../contracts/checksum.js";
import { cleanPackItems, type AutomationScenarioInput, type AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import type { HubMcpResult } from "../../brain-core/mcp/hub-mcp-client.js";
import {
  askMarker,
  bizcityAskGateText,
  bizcityAskRoundsFromHistory,
  bizcityConfirmStageInputs,
  bizcityConsentConfirmedFromHistory,
  bizcityContactKnownOf,
  bizcityHaveFromContactKnown,
  bizcitySanitizeScenarioAsk,
  bizcityScenarioAskPlan,
  readbackMarker,
} from "./scenario-ask-gate.js";
import { bizcityScenarioAskGate, resetContactKnownCacheForTest } from "./scenario-ask-turn.js";

type AskFx = {
  sanitize: { name: string; in: unknown; expect: unknown }[];
  inputs: AutomationScenarioInput[];
  cases: { name: string; ask: unknown; have: Record<string, unknown>; confirmed: string[]; rounds_done: number; expect: { ask: string[]; readback: string[]; give_up: boolean } }[];
};
const fx = JSON.parse(fs.readFileSync(path.join(automationDir(), "scenario.ask.json"), "utf8")) as AskFx;

describe("bizcitySanitizeScenarioAsk = fixture sanitize", () => {
  for (const c of fx.sanitize) it(c.name, () => assert.deepEqual(bizcitySanitizeScenarioAsk(c.in), c.expect));
});

describe("bizcityScenarioAskPlan = fixture cases (một câu hỏi gộp ≤ max ý, đọc lại consent, quá vòng)", () => {
  for (const c of fx.cases) {
    it(c.name, () => {
      const p = bizcityScenarioAskPlan({ inputs: fx.inputs, ask: c.ask, have: c.have, confirmed: c.confirmed, roundsDone: c.rounds_done });
      assert.deepEqual({ ask: p.ask, readback: p.readback, give_up: p.giveUp }, c.expect);
    });
  }
});

describe("pack cleaner 1.5.0: crm_field / consent / ask", () => {
  it("giữ khoá đúng, bỏ khoá sai", () => {
    const [it0] = cleanPackItems("automation", [{ slug: "woo_order_close", name: "Chốt đơn", roles: ["customer"], inputs: [{ name: "shipping_phone", required: true, source: "ask_user", crm_field: "phone", consent: true }, { name: "x", required: true, crm_field: "cmnd", consent: "yes" }], ask: { max_questions_per_message: 9, max_rounds: 2, lookup_before_ask: ["crm", "web"] } }]) as AutomationScenarioItem[];
    assert.equal(it0!.inputs[0]!.crm_field, "phone");
    assert.equal(it0!.inputs[0]!.consent, true);
    assert.equal(it0!.inputs[1]!.crm_field, undefined);
    assert.equal(it0!.inputs[1]!.consent, undefined);
    assert.deepEqual(it0!.ask, { max_questions_per_message: 3, max_rounds: 2, lookup_before_ask: ["crm"] });
  });
});

describe("lịch sử: số vòng + consent ok (không trạng thái riêng)", () => {
  const H = (role: string, content: string) => ({ role, content });
  it("đếm ghi chú ẩn của đúng slug", () => {
    const h = [H("assistant", askMarker("woo_order_close")), H("user", "Lan"), H("assistant", askMarker("fb_post")), H("assistant", `${askMarker("woo_order_close")} ${readbackMarker("woo_order_close")}`)];
    assert.equal(bizcityAskRoundsFromHistory(h, "woo_order_close"), 2);
  });
  it("ok SAU ghi chú đọc lại trong 6 tin ⇒ confirmed; ok trước / quá xa / chữ khác ⇒ không", () => {
    assert.equal(bizcityConsentConfirmedFromHistory([H("assistant", readbackMarker("s")), H("user", "ok em")], "s"), true);
    assert.equal(bizcityConsentConfirmedFromHistory([H("user", "ok"), H("assistant", readbackMarker("s"))], "s"), false);
    assert.equal(bizcityConsentConfirmedFromHistory([H("assistant", readbackMarker("s")), H("user", "để anh xem")], "s"), false);
    const far = [H("assistant", readbackMarker("s")), H("user", "đúng rồi"), ...Array.from({ length: 6 }, () => H("user", "x"))];
    assert.equal(bizcityConsentConfirmedFromHistory(far, "s"), false);
  });
  it("contact_known ở data.preview (site S95-A3) hoặc mức trên cùng; SĐT luôn che", () => {
    assert.equal(bizcityContactKnownOf({ preview: { contact_known: { phone_masked: "0912345678" } } })?.phone_masked, "…678");
    assert.equal(bizcityContactKnownOf({ contact_known: { name: "Lan" } })?.name, "Lan");
    assert.equal(bizcityContactKnownOf({ status: "done" }), null);
  });
  it("contact_known ⇒ have theo crm_field (đã che); câu hỏi gộp một câu", () => {
    const have = bizcityHaveFromContactKnown(fx.inputs, { name: "Lan", phone_masked: "…678", address_masked: "", has_email: false });
    assert.deepEqual(have, { shipping_name: "Lan", shipping_phone: "…678" });
    const plan = bizcityScenarioAskPlan({ inputs: fx.inputs, have: { items: "[…]", ...have }, confirmed: [], roundsDone: 0 });
    const t = bizcityAskGateText({ name: "Chốt đơn", inputs: fx.inputs }, plan, { ...have });
    assert.match(t, /đúng MỘT câu gộp/);
    assert.match(t, /…678/);
    assert.doesNotMatch(t, /0912/);
  });
});

describe("bizcityScenarioAskGate trong lời gọi (xem trước sớm lấy contact_known, ghi chú ẩn, bỏ cuộc)", () => {
  const ITEM = { slug: "woo_order_close", name: "Chốt đơn", one_line: "", keywords: [], roles: ["customer", "owner"], audience: "guest", effects: ["order"], reply: "verbatim", eta_seconds: 5, inputs: fx.inputs, ask: { max_questions_per_message: 3, max_rounds: 2, lookup_before_ask: ["crm"] } } as unknown as AutomationScenarioItem;
  const preview = (known: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data: { status: "needs_confirmation", confirm_token: "t", preview: { summary: "", contact_known: known } } } } }) as unknown as HubMcpResult;
  beforeEach(() => resetContactKnownCacheForTest());

  it("CRM biết tên + SĐT ⇒ một lần xem trước sớm, chỉ hỏi địa chỉ + thanh toán, ghi chú ẩn hỏi + đọc lại", async () => {
    const notes: string[] = [];
    let previews = 0;
    const r = await bizcityScenarioAskGate([ITEM], { scenario: "woo_order_close", input: { items: "[…]" } }, { accountId: "a", threadId: "t", needsReadBack: true }, {
      history: async () => [],
      preview: async (a) => {
        previews++;
        assert.equal("confirm_token" in a, false);
        return preview({ name: "Lan", phone_masked: "…678" });
      },
      note: (n) => notes.push(n),
    });
    assert.equal(previews, 1);
    assert.ok(r.applies && r.block);
    assert.match(r.block!, /Địa chỉ|shipping_addr1/);
    assert.deepEqual(notes, [`${askMarker("woo_order_close")} ${readbackMarker("woo_order_close")}`]);
  });
  it("đủ, consent chưa ok, kịch bản có xem trước ⇒ qua cổng, dòng đọc lại gộp vào bản xem trước; crmKnown cho cổng kiểu cũ", async () => {
    const r = await bizcityScenarioAskGate([ITEM], { scenario: "woo_order_close", input: { items: "[…]", shipping_addr1: "12 Lý Tự Trọng, Q1", payment_method: "cod" } }, { accountId: "a", threadId: "t", needsReadBack: true }, {
      history: async () => [],
      preview: async () => preview({ name: "Lan", phone_masked: "…678" }),
    });
    assert.ok(r.applies && !r.block);
    assert.deepEqual(r.crmKnown, ["shipping_name", "shipping_phone"]);
    assert.match(r.appendToPreview!, /…678/);
    assert.match(r.appendToPreview!, /12 Lý Tự Trọ…/);
  });
  it("đã hỏi 2 vòng mà vẫn thiếu ⇒ bỏ cuộc, đề nghị nhân viên, không ghi chú hỏi thêm", async () => {
    const notes: string[] = [];
    const r = await bizcityScenarioAskGate([ITEM], { scenario: "woo_order_close", input: { items: "[…]" } }, { accountId: "a", threadId: "t", needsReadBack: true }, {
      history: async () => [{ role: "assistant", content: askMarker("woo_order_close") }, { role: "assistant", content: askMarker("woo_order_close") }],
      preview: async () => preview({}),
      note: (n) => notes.push(n),
    });
    assert.ok(r.applies && r.block);
    assert.match(r.block!, /scenario_ask_gave_up/);
    assert.deepEqual(notes, []);
  });
  // [2026-10-09 10:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-Q4 (Q95-5, T95-50) — thanh toán hỏi ở tin xác nhận tổng, mặc định COD vào bản xem trước
  const PAY = { name: "payment_method", label: "Thanh toán", type: "choice", required: true, source: "ask_user", ask: "Thanh toán COD hay chuyển khoản?", options: ["cod", "bacs"], ask_at: "confirm", default: "cod" } as AutomationScenarioInput;
  const ITEM_Q4 = { ...ITEM, inputs: [...fx.inputs.filter((i) => i.name !== "payment_method"), PAY] } as AutomationScenarioItem;
  it("Q95-5: thiếu tên/SĐT/địa chỉ ⇒ câu hỏi gộp KHÔNG có thanh toán (≤ 3 ý)", async () => {
    const r = await bizcityScenarioAskGate([ITEM_Q4], { scenario: "woo_order_close", input: { items: "[…]" } }, { accountId: "a", threadId: "t", needsReadBack: true }, {
      history: async () => [],
      preview: async () => preview({}),
    });
    assert.ok(r.applies && r.block);
    assert.doesNotMatch(r.block!, /COD|chuyển khoản|Thanh toán/);
  });
  it("Q95-5: đủ giao hàng ⇒ qua cổng, điền COD vào bản xem trước, dặn tin xác nhận nêu và hỏi gộp thanh toán", async () => {
    const r = await bizcityScenarioAskGate([ITEM_Q4], { scenario: "woo_order_close", input: { items: "[…]", shipping_name: "Lan", shipping_phone: "0912345678", shipping_addr1: "12 Lý Tự Trọng" } }, { accountId: "a", threadId: "t", needsReadBack: true }, {
      history: async () => [{ role: "assistant", content: readbackMarker("woo_order_close") }, { role: "user", content: "ok" }],
      preview: async () => preview({}),
    });
    assert.ok(r.applies && !r.block);
    assert.deepEqual(r.fillDefaults, { payment_method: "cod" });
    assert.match(r.appendToPreview!, /Tin xác nhận tổng/);
    assert.match(r.appendToPreview!, /Thanh toán: cod/);
    assert.match(r.appendToPreview!, /cod \/ bacs/);
  });
  it("Q95-5: người dùng đã nói chuyển khoản ⇒ không điền đè, tin xác nhận nêu đúng lựa chọn đó", () => {
    const s = bizcityConfirmStageInputs([PAY], { payment_method: "bacs" });
    assert.deepEqual(s.fill, {});
    assert.match(s.note, /Thanh toán: bacs/);
    assert.deepEqual(bizcityConfirmStageInputs([{ ...PAY, ask_at: undefined }], {}), { fill: {}, note: "" });
  });
  it("Q95-5: pack giữ ask_at + default; default ngoài options bị bỏ", () => {
    const base = { slug: "woo_order_close", name: "Chốt đơn", one_line: "x", keywords: [], roles: ["owner"], audience: "owner_agent", effects: ["order"], reply: "verbatim", eta_seconds: 5 };
    const [ok] = cleanPackItems("automation", [{ ...base, inputs: [{ ...PAY }] }]) as AutomationScenarioItem[];
    assert.deepEqual([ok.inputs[0].ask_at, ok.inputs[0].default], ["confirm", "cod"]);
    const [bad] = cleanPackItems("automation", [{ ...base, inputs: [{ ...PAY, default: "bitcoin" }] }]) as AutomationScenarioItem[];
    assert.equal(bad.inputs[0].default, undefined);
  });
  it("kịch bản cũ (không khai 1.5.0) ⇒ không áp", async () => {
    const old = { ...ITEM, ask: undefined, inputs: [{ name: "topic", required: true, source: "ask_user" }] } as AutomationScenarioItem;
    const r = await bizcityScenarioAskGate([old], { scenario: "woo_order_close" }, { accountId: "a", threadId: "t", needsReadBack: false }, { history: async () => [], preview: async () => preview({}) });
    assert.deepEqual(r, { applies: false });
  });
});
