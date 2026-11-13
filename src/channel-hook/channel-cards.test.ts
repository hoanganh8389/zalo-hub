// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-2 — product cards on Messenger (test, not shipped logic)
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import * as G from "./fb-graph.js";
import { createChannelProductCardTool, bizcityChannelCardOf } from "../agent/tools/channel-product-card-tool.js";
import { bizcityChannelHasCards } from "../agent/consult/consult-turn.js";
import { bizcityConsultBlock } from "../agent/consult/consult-block.js";

const CARD = { ref: "product:412", title: "Sữa hạt dinh dưỡng 800g", subtitle: "420.000đ · còn hàng", imageUrl: "https://shop.test/a.jpg", link: "https://shop.test/p/412" };
const CARD2 = { ...CARD, ref: "product:413", title: "B", imageUrl: "", link: "" };

type Req = { url: string; body: any };
let reqs: Req[] = [];
let answer: (body: any) => { status: number; body: unknown } = () => ({ status: 200, body: { message_id: "m_1" } });
const install = (): void => {
  reqs = [];
  answer = () => ({ status: 200, body: { message_id: "m_1" } });
  G.bizcitySetGraphFetch(async (url, init) => {
    const body = JSON.parse(init.body ?? "{}");
    reqs.push({ url, body });
    const a = answer(body);
    return { status: a.status, text: async () => JSON.stringify(a.body) };
  });
};
afterEach(() => G.bizcitySetGraphFetch(null));

describe("bizcityCardTemplateBody", () => {
  it("generic template: title ≤ 80, subtitle, ảnh https, nút Xem sản phẩm; ≤ 3 phần tử; link/ảnh không https bị bỏ", () => {
    const b = G.bizcityCardTemplateBody("24681357", [{ ...CARD, title: "x".repeat(200) }, CARD2, CARD, CARD, CARD]) as any;
    const els = b.message.attachment.payload.elements;
    assert.equal(b.message.attachment.payload.template_type, "generic");
    assert.equal(els.length, 3);
    assert.ok(els[0].title.length <= 80);
    assert.equal(els[0].image_url, CARD.imageUrl);
    assert.equal(els[0].buttons[0].url, CARD.link);
    assert.equal("image_url" in els[1], false);
    assert.deepEqual(els[1].buttons.map((x: any) => x.title), ["Đặt hàng"], "không có link: chỉ còn nút Đặt hàng");
    assert.equal(b.messaging_type, "RESPONSE");
  });
});

describe("bizcitySendCards", () => {
  it("template nhận ⇒ một lời gọi, via=template", async () => {
    install();
    const r = await G.bizcitySendCards("tok-tok-tok-tok", "1", [CARD]);
    assert.deepEqual([r.sent, r.via, reqs.length], [1, "template", 1]);
  });

  it("template bị từ chối (lỗi không cứng) ⇒ ảnh từng thẻ + dòng chữ", async () => {
    install();
    answer = (b) => (b.message?.attachment?.type === "template" ? { status: 400, body: { error: { code: 100, error_subcode: 0, message: "bad" } } } : { status: 200, body: { message_id: "m" } });
    // code 100 is classified "recipient" (hard) by the cell: use a soft code so the fallback runs
    answer = (b) => (b.message?.attachment?.type === "template" ? { status: 400, body: { error: { code: 1, message: "no template" } } } : { status: 200, body: { message_id: "m" } });
    const r = await G.bizcitySendCards("tok-tok-tok-tok", "1", [CARD]);
    assert.equal(r.sent, 1);
    assert.equal(r.via, "image");
    assert.equal(reqs.length, 3, "template, image, text");
    assert.equal(reqs[1]!.body.message.attachment.type, "image");
    assert.match(reqs[2]!.body.message.text, /Sữa hạt/);
  });

  it("ảnh cũng bị từ chối ⇒ chỉ chữ (tên · giá · link)", async () => {
    install();
    answer = (b) => (b.message?.text !== undefined ? { status: 200, body: { message_id: "m" } } : { status: 400, body: { error: { code: 1, message: "x" } } });
    const r = await G.bizcitySendCards("tok-tok-tok-tok", "1", [CARD]);
    assert.deepEqual([r.sent, r.via], [1, "text"]);
    assert.match(reqs.at(-1)!.body.message.text, /shop\.test\/p\/412/);
  });

  it("cửa sổ 24 h đóng ⇒ dừng ngay, không thử cách khác", async () => {
    install();
    answer = () => ({ status: 400, body: { error: { code: 10, error_subcode: 2018278, message: "window" } } });
    const r = await G.bizcitySendCards("tok-tok-tok-tok", "1", [CARD]);
    assert.equal(r.sent, 0);
    assert.equal(r.failed?.kind, "window_closed");
    assert.equal(reqs.length, 1);
  });
});

describe("send_channel_card (công cụ)", () => {
  const items = [
    { ref: "product:412", title: CARD.title, facts: { price: 420000, currency: "VND", stock: "instock" }, media: { image_url: CARD.imageUrl, gallery: [] }, link: CARD.link },
    { ref: "product:413", title: "B", facts: {}, media: {}, link: "" },
  ];
  const run = async (axis: any, refs: string[]) => {
    const t = createChannelProductCardTool({ axis } as never);
    return (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ refs }, { toolCallId: "1", messages: [] });
  };

  it("chỉ nhận ref của lượt này; ref lạ ⇒ lỗi, không xếp thẻ; không bao giờ nhận URL từ model", async () => {
    const axis: any = { consultItems: items };
    const bad = JSON.stringify(await run(axis, ["product:999"]));
    assert.match(bad, /consult_card_unknown_ref/);
    assert.equal(axis.outboundCards, undefined);
    await run(axis, ["product:412", "product:412"]);
    assert.equal(axis.outboundCards.length, 1, "trùng ref chỉ xếp một thẻ");
    assert.equal(axis.outboundCards[0].link, CARD.link, "link lấy từ dữ liệu site của lượt");
  });

  it("xếp hàng tối đa 3 thẻ trên cả lượt", async () => {
    const many = ["a", "b", "c", "d"].map((x) => ({ ...items[1]!, ref: `product:${x}1` }));
    const axis: any = { consultItems: many };
    await run(axis, ["product:a1", "product:b1", "product:c1"]);
    await run(axis, ["product:d1"]);
    assert.equal(axis.outboundCards.length, 3);
  });

  it("thẻ: phụ đề = giá · tình trạng (không lặp tên/link)", () => {
    assert.equal(bizcityChannelCardOf(items[0] as never).subtitle, "420.000đ · còn hàng");
  });
});

describe("khối tư vấn trên kênh chat", () => {
  it("kênh chat có thẻ trừ khi chủ page tắt send_channel_card; Zalo/web không đổi", () => {
    assert.equal(bizcityChannelHasCards({ surface: "channel", toolsOff: [] }), true);
    assert.equal(bizcityChannelHasCards({ surface: "channel", toolsOff: ["send_channel_card"] }), false);
    assert.equal(bizcityChannelHasCards({ surface: "zalo_personal" }), true);
    assert.equal(bizcityChannelHasCards(undefined), true);
  });
  it("khối nêu đúng tên công cụ của kênh", () => {
    const it = { ref: "product:412", title: "A", facts: { price: 1000, currency: "VND" }, media: {}, link: "https://s.test/p", advice: null, match: { score: 90, basis: "text", reasons: [], gaps: [], excluded_by: [] }, next_tool: "none", compliance: "" } as never;
    const txt = bizcityConsultBlock({ domain: "commerce", as_of: "", items: [it], truncated: false } as never, { picks: [it], belowThreshold: false, askNext: [], excluded: [], named: [] } as never, 60, { cards: true, cardTool: "send_channel_card" });
    assert.match(JSON.stringify(txt), /send_channel_card/);
  });
});

// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3 — "Đặt hàng" button = postback → the customer's own words
import { bizcityParseFbWebhook, bizcityOrderFromPostback } from "./fb-webhook-parse.js";

describe("nút Đặt hàng (postback)", () => {
  it("thẻ có nút Đặt hàng (postback) cạnh nút Xem sản phẩm; thẻ không link vẫn có nút Đặt hàng", () => {
    const b = G.bizcityCardTemplateBody("1", [CARD, CARD2]) as any;
    const [a, c] = b.message.attachment.payload.elements;
    assert.deepEqual(a.buttons.map((x: any) => x.title), ["Xem sản phẩm", "Đặt hàng"]);
    assert.equal(a.buttons[1].type, "postback");
    assert.ok(a.buttons[1].payload.length < 1000);
    assert.deepEqual(c.buttons.map((x: any) => x.title), ["Đặt hàng"]);
  });

  it("bấm nút ⇒ một tin của khách 'Mình muốn đặt hàng: <tên> (mã <ref>)', cùng PSID/page, mid của postback", () => {
    const payload = G.bizcityOrderPostbackPayload(CARD);
    const r = bizcityParseFbWebhook({ object: "page", entry: [{ id: "109638961896174", messaging: [{ sender: { id: "24681357" }, timestamp: 1_700_000_000_000, postback: { mid: "m_pb1", title: "Đặt hàng", payload } }] }] });
    assert.equal(r.messages.length, 1);
    assert.deepEqual([r.messages[0]!.pageId, r.messages[0]!.psid, r.messages[0]!.mid], ["109638961896174", "24681357", "m_pb1"]);
    assert.equal(r.messages[0]!.text, "Mình muốn đặt hàng: Sữa hạt dinh dưỡng 800g (mã product:412)");
    assert.deepEqual(r.ignored, {});
  });

  it("postback khác (GET_STARTED), ref sai dạng, hoặc từ chính page ⇒ vẫn bỏ; tiêu đề chỉ là chữ hiển thị", () => {
    assert.equal(bizcityOrderFromPostback({ payload: "GET_STARTED" }), null);
    assert.equal(bizcityOrderFromPostback({ payload: "BZC_ORDER|<script>|x" }), null);
    assert.equal(bizcityOrderFromPostback({ payload: "BZC_ORDER|product:1|" }), "Mình muốn đặt hàng: sản phẩm này (mã product:1)");
    const self = bizcityParseFbWebhook({ object: "page", entry: [{ id: "55555", messaging: [{ sender: { id: "55555" }, postback: { payload: G.bizcityOrderPostbackPayload(CARD) } }] }] });
    assert.equal(self.messages.length, 0);
  });
});

// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S70-3b — pay for the order the customer placed: site answer → text + QR + button
import { bizcityPaymentOf, createSendOrderPaymentTool } from "../agent/tools/channel-order-payment-tool.js";
import * as hubClient from "../brain-core/mcp/hub-mcp-client.js";

const PAY = { orderId: 901, number: "901", total: 420000, currency: "VND", payUrl: "https://bonbon.test/checkout/order-pay/901/?key=k", qrImageUrl: "https://api.vietqr.io/970436/0011/420000/ABC901/qr_only.jpg", bankName: "Vietcombank", accountNumber: "0011001234567", accountName: "CONG TY BONBON", note: "ABC901" };

describe("thanh toán đơn (S70-3b)", () => {
  it("bizcityPaymentOf: chỉ nhận dữ liệu site hợp lệ; link/QR không https bị bỏ; thiếu số tiền ⇒ null", () => {
    const ok = bizcityPaymentOf({ order_id: 901, number: "901", total: 420000, currency: "VND", pay_url: "https://s.test/p", qr_image_url: "http://s.test/q.jpg", bank: { name: "VCB", account_number: "1", account_name: "A" }, transfer_note: "ABC901" });
    assert.equal(ok?.payUrl, "https://s.test/p");
    assert.equal(ok?.qrImageUrl, "", "http bị bỏ");
    assert.equal(bizcityPaymentOf({ order_id: 901, total: 0 }), null);
    assert.equal(bizcityPaymentOf({ order_id: "x", total: 5 }), null);
  });

  it("gửi chữ (đủ tài khoản, tiền, nội dung) → ảnh QR → nút Thanh toán", async () => {
    install();
    const r = await G.bizcitySendPayment("tok-tok-tok-tok", "1", PAY);
    assert.deepEqual([r.sent, r.qr, r.button], [3, true, true]);
    assert.match(reqs[0]!.body.message.text, /Tổng 420\.000đ/);
    assert.match(reqs[0]!.body.message.text, /0011001234567/);
    assert.match(reqs[0]!.body.message.text, /ABC901/);
    assert.equal(reqs[1]!.body.message.attachment.type, "image");
    assert.equal(reqs[2]!.body.message.attachment.payload.template_type, "button");
    assert.equal(reqs[2]!.body.message.attachment.payload.buttons[0].url, PAY.payUrl);
  });

  it("ảnh bị từ chối ⇒ chữ + nút vẫn đi; cửa sổ 24 h đóng ở tin đầu ⇒ dừng, không gửi gì thêm", async () => {
    install();
    answer = (b) => (b.message?.attachment?.type === "image" ? { status: 400, body: { error: { code: 1, message: "img" } } } : { status: 200, body: { message_id: "m" } });
    const r = await G.bizcitySendPayment("tok-tok-tok-tok", "1", PAY);
    assert.deepEqual([r.sent, r.qr, r.button], [2, false, true]);
    install();
    answer = () => ({ status: 400, body: { error: { code: 10, error_subcode: 2018278, message: "w" } } });
    const w = await G.bizcitySendPayment("tok-tok-tok-tok", "1", PAY);
    assert.equal(w.sent, 0);
    assert.equal(w.failed?.kind, "window_closed");
    assert.equal(reqs.length, 1);
  });

  it("header x-bizcity-customer: chỉ guru:public + kênh hợp lệ + psid là số; danh sách tool dùng chung không mang khách", () => {
    assert.deepEqual(hubClient.bizcityCustomerHeader({ principalHash: "guru:public", channel: "messenger:109638961896174", customer: "24681357" }), { "x-bizcity-customer": "24681357" });
    for (const bad of [
      { principalHash: "ab".repeat(32), channel: "messenger:109638961896174", customer: "24681357" },
      { principalHash: "guru:public", customer: "24681357" },
      { principalHash: "guru:public", channel: "messenger:109638961896174", customer: "24; x" },
      { principalHash: "guru:public", channel: "bad", customer: "24681357" },
    ]) assert.deepEqual(hubClient.bizcityCustomerHeader(bad as never), {});
  });

  it("công cụ: không nhận ra khách ⇒ lỗi, không gọi site; model chỉ đưa order_id", async () => {
    const t = createSendOrderPaymentTool({ axis: { role: "customer", tenantId: 7, accountId: "web-k", traceId: "t", userHash: "" }, isolated: false } as never);
    const out = JSON.stringify(await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ order_id: 901 }, { toolCallId: "1", messages: [] }));
    assert.match(out, /order_payment_unavailable/);
  });
});

describe("lỗi tham số (code 100) không phải lỗi cứng", () => {
  it("template bị Meta từ chối bằng code 100 ⇒ vẫn rơi về ảnh/chữ (không dừng, không coi là người nhận hỏng)", async () => {
    install();
    answer = (b) => (b.message?.attachment?.type === "template" ? { status: 400, body: { error: { code: 100, message: "Invalid parameter" } } } : { status: 200, body: { message_id: "m" } });
    const r = await G.bizcitySendCards("tok-tok-tok-tok", "1", [CARD]);
    assert.equal(r.sent, 1);
    assert.equal(r.failed, undefined);
  });
});

// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.111 S111-LC2 — prod graph_100: ask first_name,last_name, fall back to `name` only on code 100
describe("tên khách: không xin trường không tồn tại cùng lúc (graph_100)", () => {
  it("first_name,last_name trước; code 100 ⇒ thử name; cả hai lỗi ⇒ reason graph_100", async () => {
    const urls: string[] = [];
    G.bizcitySetGraphFetch(async (url) => {
      urls.push(url);
      if (url.includes("fields=first_name,last_name")) return { status: 400, text: async () => JSON.stringify({ error: { code: 100, message: "x" } }) };
      return { status: 200, text: async () => JSON.stringify({ name: "Lan Anh", id: "1" }) };
    });
    assert.deepEqual(await G.bizcityGraphProfile("tok-tok-tok-tok", "1"), { name: "Lan Anh" });
    assert.equal(urls.length, 2);
    assert.ok(urls[0]!.includes("fields=first_name,last_name") && !urls[0]!.endsWith(",name"));
    G.bizcitySetGraphFetch(async () => ({ status: 400, text: async () => JSON.stringify({ error: { code: 100, message: "x" } }) }));
    assert.deepEqual(await G.bizcityGraphProfile("tok-tok-tok-tok", "1"), { name: "", reason: "graph_100" });
  });
  it("first_name + last_name hợp lệ ⇒ một lời gọi", async () => {
    let n = 0;
    G.bizcitySetGraphFetch(async () => { n++; return { status: 200, text: async () => JSON.stringify({ first_name: "An", last_name: "Nguyễn", id: "1" }) }; });
    assert.deepEqual(await G.bizcityGraphProfile("tok-tok-tok-tok", "1"), { name: "Nguyễn An" });
    assert.equal(n, 1);
  });
});
