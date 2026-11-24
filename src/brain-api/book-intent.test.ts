/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B14 / B28 — book-intent@1 on the cases of doc 30 §5 (+ the mockup ④ gate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { clipDoc } from "./doc-meta.js";
import { runDocGates } from "./doc-gates.js";
import { bizcityBookIntent, bookAnswerInstruction, bookIntentGate, bookOfferAnswer, bookOfferText, bookRecordCalls, offerOptions } from "./book-intent.js";

const NOW = new Date("2026-10-25T12:00:00Z");
const gated = (raw: Record<string, unknown>) => runDocGates(clipDoc(raw)!, NOW).doc;
const INVOICE = gated({ type: "invoice", title: "Hoá đơn tiền điện T10", date: "2026-10-20", parties: [{ role: "seller", name: "Cty Điện lực Demo" }], fields: { subtotal: 1_200_000, vat: 120_000, total: 1_320_000 } });
const base = { ref: "TL-123", senderRole: "owner" as const, today: "2026-10-25" };

test("gate BI-1…4 (mockup ④ parity): type, money, sender, declined", () => {
  assert.equal(bookIntentGate({ doc: gated({ type: "drawing", fields: { drawing_number: "KT-01" } }), senderRole: "owner" }).gate, "BI-1");
  assert.equal(bookIntentGate({ doc: gated({ type: "invoice", fields: { subtotal: 1, vat: 1, total: 99_999 } }), senderRole: "owner" }).gate, "BI-2");
  assert.equal(bookIntentGate({ doc: INVOICE, senderRole: "customer" }).gate, "BI-3");
  assert.equal(bookIntentGate({ doc: INVOICE, senderRole: "owner", declined: true }).gate, "BI-4");
  assert.equal(bookIntentGate({ doc: INVOICE, senderRole: "staff" }).pass, true);
  assert.equal(bookIntentGate({ doc: gated({ type: "id_card", fields: { full_name: "X" } }), senderRole: "owner" }).gate, "BI-1");
  assert.equal(bookIntentGate({ doc: gated({ type: "photo" }), senderRole: "owner" }).gate, "BI-1");
});

test("invoice, owner is the buyer (model says out) ⇒ one CHI line in Sổ thu chi; card + answer ok ⇒ book_record expense", async () => {
  let prompt = "";
  const i = await bizcityBookIntent({ ...base, doc: INVOICE, generate: async (p) => ((prompt = p), JSON.stringify({ direction: "out", family: "cashbook", lines: [{ text: "Tiền điện T10", direction: "out" }], confidence: 0.86 })) });
  assert.match(prompt, /<tai_lieu>/);
  assert.equal(i.offer, true);
  assert.equal(i.family, "cashbook");
  assert.deepEqual(i.lines, [{ date: "2026-10-20", amount: 1_320_000, direction: "out", text: "Tiền điện T10", party: "Cty Điện lực Demo" }]);
  const text = bookOfferText(i, { title: "Hoá đơn GTGT — Cty Điện lực Demo · 20/10/2026", summary: "• Tiền điện tháng 10: 1.320.000 đ", folder: "70 Tài chính" });
  assert.match(text, /^📄 Hoá đơn GTGT/);
  assert.match(text, /1\. CHI 1\.320\.000 đ — Tiền điện T10 — Cty Điện lực Demo vào Sổ thu chi \(em đề xuất\)/);
  assert.match(text, /0\. Không ghi$/);
  const opt = bookOfferAnswer("ok", i)!;
  assert.equal(opt.n, 1);
  assert.deepEqual(bookRecordCalls(i, opt.act), [{ book: "cashbook", entries: [{ type: "expense", amount: 1_320_000, occurred_at: "2026-10-20", description: "Tiền điện T10 · nguồn TL-123", counterparty: "Cty Điện lực Demo" }] }]);
  assert.match(bookAnswerInstruction(i, opt, "ok")!, /book_record với book="cashbook"/);
});

test("direction unknown (no model) ⇒ card offers CHI (1) and THU (2); 2 flips to income", async () => {
  const i = await bizcityBookIntent({ ...base, doc: INVOICE });
  const opts = offerOptions(i);
  assert.match(opts[0]!.label, /^Ghi CHI 1\.320\.000 đ/);
  assert.match(opts[1]!.label, /^Ghi THU 1\.320\.000 đ/);
  const two = bookOfferAnswer("2", i)!;
  assert.equal(two.act, "book_flip");
  assert.equal(bookRecordCalls(i, two.act)[0]!.entries[0]!.type, "income");
  assert.equal(bookOfferAnswer("không ghi", i)!.n, 0);
  assert.equal(bookAnswerInstruction(i, bookOfferAnswer("0", i)!, "0"), null);
});

test("receipt_in ⇒ THU known from the type, no model call", async () => {
  const doc = gated({ type: "receipt_in", date: "2026-10-24", fields: { amount: "5.000.000", amount_words: "Năm triệu đồng", payer: "Nguyễn Văn Demo" } });
  const i = await bizcityBookIntent({ ...base, doc, generate: async () => assert.fail("no model call") });
  assert.equal(i.lines[0]!.direction, "in");
  assert.match(offerOptions(i)[0]!.label, /^THU 5\.000\.000 đ/);
});

test("contract 3 dues ⇒ Sổ công nợ + customer profile in ONE card (two targets)", async () => {
  const doc = gated({ type: "contract", title: "HĐ bán hàng Cty ABC", date: "2026-10-20", parties: [{ role: "party_a", name: "Hộ KD Demo" }, { role: "party_b", name: "Cty ABC Demo" }], fields: { value: 114_000_000 }, dues: [{ date: "2026-11-01", amount: 38_000_000 }, { date: "2026-12-01", amount: 38_000_000 }, { date: "2027-01-01", amount: 38_000_000 }] });
  const i = await bizcityBookIntent({ ...base, doc, generate: async () => JSON.stringify({ direction: "in", family: "debts" }) });
  assert.equal(i.family, "debts");
  assert.equal(i.customer?.full_name, "Cty ABC Demo");
  assert.deepEqual(i.deal, { stage: "contract", amount: 114_000_000 });
  const opt = offerOptions(i)[0]!;
  assert.equal(opt.act, "both");
  assert.match(opt.label, /vào Sổ công nợ và lưu vào hồ sơ Cty ABC Demo/);
  assert.deepEqual(bookRecordCalls(i, "both")[0]!.entries[0], { kind: "open", direction: "receivable", party: "Hộ KD Demo", amount: 114_000_000, occurred_at: "2026-10-20", note: "HĐ bán hàng Cty ABC · nguồn TL-123" });
  assert.match(bookAnswerInstruction(i, opt, "ok")!, /lưu khách vào hồ sơ/);
});

test("handwritten money lines ⇒ ≤ 5 lines in one card; the model gives each line its direction", async () => {
  const doc = gated({ type: "handwritten_note", fields: { money_lines: [{ text: "xăng", amount: "300k" }, { text: "cơm", amount: "120k" }, { text: "thu chị Lan", amount: "2tr" }] } });
  const i = await bizcityBookIntent({ ...base, doc, generate: async () => JSON.stringify({ lines: [{ direction: "out" }, { direction: "out" }, { direction: "in", text: "Thu chị Lan" }] }) });
  assert.equal(i.lines.length, 3);
  assert.deepEqual(i.lines.map((l) => l.direction), ["out", "out", "in"]);
  const text = bookOfferText(i, { title: "Ghi chú tay" });
  assert.match(text, /1\) CHI 300\.000 đ — xăng/);
  assert.match(text, /3\) THU 2\.000\.000 đ — Thu chị Lan/);
  assert.match(text, /1\. Ghi cả 3 dòng vào Sổ thu chi \(em đề xuất\)/);
});

test("business card ⇒ customer only (no money); quote ⇒ customer + deal", async () => {
  const card = await bizcityBookIntent({ ...base, doc: gated({ type: "business_card", fields: { full_name: "Trần Thị Demo", company: "Cty XYZ", phone: "0912345678" } }) });
  assert.equal(card.family, null);
  assert.equal(offerOptions(card)[0]!.act, "customer");
  assert.match(bookOfferText(card, { title: "Danh thiếp" }), /Lưu vào hồ sơ khách không Boss\?/);
  const quote = await bizcityBookIntent({ ...base, doc: gated({ type: "quote", parties: [{ role: "supplier", name: "NCC Demo" }], fields: { total: 114_000_000 } }) });
  assert.equal(quote.lines.length, 0, "a quote is not money yet");
  assert.deepEqual(quote.deal, { stage: "quote", amount: 114_000_000 });
});

test("BI-5 duplicate ⇒ no offer, the code is said", async () => {
  const i = await bizcityBookIntent({ ...base, doc: INVOICE, findDuplicate: async (q) => (q.amount === 1_320_000 && q.from === "2026-10-17" && q.to === "2026-10-23" ? "TC-12" : null) });
  assert.equal(i.offer, false);
  assert.equal(i.gate, "BI-5");
  assert.equal(i.dedupe, "TC-12");
});

test("after the model: lines that do not add up to the paper ⇒ no money offer", async () => {
  const i = await bizcityBookIntent({ ...base, doc: gated({ type: "invoice", fields: { total: 1_000_000 } }), generate: async () => JSON.stringify({ direction: "out", lines: [{ text: "x" }] }) });
  assert.equal(i.offer, true);
  assert.equal(i.lines[0]!.amount, 1_000_000);
  const future = await bizcityBookIntent({ ...base, doc: gated({ type: "bill", date: "2027-05-01", fields: { total: 50_000 } }) });
  assert.equal(future.offer, false, "a date in the future never becomes a line (gate after the model)");
});
