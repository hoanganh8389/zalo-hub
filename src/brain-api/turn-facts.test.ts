/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B17 — Facts of an attachment: derived metadata only, budget kept, sensitive papers minimal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clipDoc } from "./doc-meta.js";
import { bizcityFactsOf, factsXml, FACTS_MAX_CHARS } from "./turn-facts.js";

test("invoice ⇒ type, title, date, total, direction, party, read, book state; XML escaped", () => {
  const doc = clipDoc({ type: "invoice", title: 'Hoá đơn GTGT 0001234 — Cty "Điện lực"', date: "2026-10-20", parties: [{ role: "seller", name: "Cty Điện lực" }], totals: { amount: 1320000, direction: "out" } })!;
  const f = bizcityFactsOf({ doc, read: { status: "full", method: "ocr", pages: 1, pages_read: 1, pages_failed: [] } }, "offered")!;
  assert.deepEqual(f, { doc_type: "invoice", title: "Hoá đơn GTGT 0001234 — Cty Điện lực", doc_date: "2026-10-20", total: 1320000, currency: "VND", direction: "out", party: "Cty Điện lực", read: "full", book_state: "offered" });
  assert.match(factsXml(f), /^<Facts doc_type="invoice" title="Hoá đơn GTGT 0001234 — Cty Điện lực" doc_date="2026-10-20" total="1320000"/);
  assert.equal(bizcityFactsOf({ doc }, "recorded", ["TC-45"])!.book_state, "recorded:TC-45");
});

test("sensitive ⇒ no money / party; no doc ⇒ null; budget ≤ 300", () => {
  assert.deepEqual(bizcityFactsOf({ doc: clipDoc({ type: "id_card", title: "CCCD", fields: { id_last4: "7890" } })! }), { doc_type: "id_card", title: "CCCD" });
  assert.equal(bizcityFactsOf({ doc: null }), null);
  const long = bizcityFactsOf({ doc: clipDoc({ type: "contract", title: "x".repeat(160), parties: [{ role: "party_a", name: "y".repeat(120) }], totals: { amount: 1 }, uncertain: ["a".repeat(60)] })! })!;
  assert.ok(JSON.stringify(long).length <= FACTS_MAX_CHARS);
});
