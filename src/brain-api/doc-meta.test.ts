/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:44 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B9 / B10 / B11 — entry-meta@1.1 extras + the code gates, against the shared fixture and DOC-TYPES-v1.json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { clipDoc, clipPoints11, clipRead, DOC_TYPES, DOC_TYPE_INFO, readMetaOf } from "./doc-meta.js";
import { isEmail, isTaxId, isVnPhone, maskDigits, moneyTrusted, runDocGates, vnMoney, vnWordsToNumber } from "./doc-gates.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const docTypes = JSON.parse(readFileSync(`${root}contracts/DOC-TYPES-v1.json`, "utf8")) as { types: { key: string; targets: string[]; folder: string; sensitive: boolean; fields: string[] }[] };
const fixture = JSON.parse(readFileSync(`${root}contracts/fixtures/s140/entry-meta.v1_1.json`, "utf8")) as { valid: Record<string, unknown>[] };

test("DOC_TYPES = contracts/DOC-TYPES-v1.json (keys, targets, folder, sensitive, fields)", () => {
  assert.deepEqual([...DOC_TYPES], docTypes.types.map((t) => t.key));
  for (const t of docTypes.types) {
    const info = DOC_TYPE_INFO[t.key as keyof typeof DOC_TYPE_INFO];
    assert.deepEqual([...info.targets], t.targets, t.key);
    assert.equal(info.folder, t.folder, t.key);
    assert.equal(info.sensitive, t.sensitive, t.key);
    assert.deepEqual([...info.fields], t.fields, t.key);
  }
});

test("fixture entry-meta@1.1 valid blocks: clipDoc / clipRead / points leave them unchanged", () => {
  for (const block of fixture.valid) {
    // the cell leaves out empty defaults (uncertain: [], sensitive: false); same meaning
    const lean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => !(Array.isArray(v) && v.length === 0) && v !== false));
    if (block.doc) assert.deepEqual(clipDoc(block.doc), lean(block.doc as Record<string, unknown>));
    if (block.read) assert.deepEqual(clipRead(block.read), block.read);
    if (block.points) assert.deepEqual(clipPoints11(block.points), block.points);
  }
});

test("clipDoc: unknown type ⇒ other, bad date / amount dropped, sensitive by type, limits", () => {
  const d = clipDoc({ type: "lottery", date: "20/10/2026", totals: { amount: "nhiều" }, parties: Array.from({ length: 9 }, (_, i) => ({ role: "x", name: `P${i}` })), book: { state: "maybe" } })!;
  assert.equal(d.type, "other");
  assert.equal(d.date, undefined);
  assert.equal(d.totals, undefined);
  assert.equal(d.parties!.length, 6);
  assert.equal(d.parties![0]!.role, "other");
  assert.equal(d.book, undefined);
  assert.equal(clipDoc({ type: "id_card" })!.sensitive, true);
  assert.equal(clipDoc(null), null);
});

test("readMetaOf: partial read keeps failed pages + progress when pages are pending", () => {
  const r = readMetaOf({ status: "partial", method: "ocr", pages_total: 60, pages_read: 30, pages_failed: [7], pending: [31, 32], pages: [{ quality: 0.9, method: "ocr" }, { quality: 0.7, method: "ocr" }] })!;
  assert.deepEqual(r, { status: "partial", method: "ocr", pages: 60, pages_read: 30, pages_failed: [7], score: 0.8, progress: { pages_read: 30, pages_total: 60 } });
  assert.equal(readMetaOf({ status: "failed", method: "none", pages_total: 1, pages_read: 0, pages_failed: [1] }), null);
});

test("vnMoney: the ways people write money", () => {
  const cases: [string | number, number | null][] = [
    ["1.200.000", 1_200_000], ["1,200,000 đ", 1_200_000], ["1.320.000 VNĐ", 1_320_000], ["1tr2", 1_200_000], ["1,2tr", 1_200_000], ["1.2 triệu", 1_200_000],
    ["500k", 500_000], ["500 nghìn", 500_000], ["500 ngàn", 500_000], ["2 tỷ", 2_000_000_000], ["1 tỷ 2", 1_200_000_000], ["5 triệu 500", 5_500_000],
    ["1200", 1200], ["1.200.000,00", 1_200_000], [350000, 350000], ["abc", null], ["", null],
  ];
  for (const [raw, want] of cases) assert.equal(vnMoney(raw), want, String(raw));
});

test("vnWordsToNumber", () => {
  assert.equal(vnWordsToNumber("Một triệu ba trăm hai mươi nghìn đồng chẵn"), 1_320_000);
  assert.equal(vnWordsToNumber("Năm triệu đồng"), 5_000_000);
  assert.equal(vnWordsToNumber("Một trăm linh năm nghìn"), 105_000);
  assert.equal(vnWordsToNumber("Mười lăm triệu"), 15_000_000);
  assert.equal(vnWordsToNumber("Hai mươi mốt nghìn"), 21_000);
  assert.equal(vnWordsToNumber("Một tỷ hai trăm triệu"), 1_200_000_000);
  assert.equal(vnWordsToNumber("không có số"), 0);
  assert.equal(vnWordsToNumber("chẵn"), null);
});

test("format checks + masking", () => {
  assert.ok(isTaxId("0100000000") && isTaxId("0100000000-001") && !isTaxId("123"));
  assert.ok(isVnPhone("0912 345 678") && isVnPhone("+84912345678") && !isVnPhone("12345"));
  assert.ok(isEmail("a@b.vn") && !isEmail("a@b"));
  assert.equal(maskDigits("STK 0123456789 tại VCB"), "STK •••6789 tại VCB");
});

const now = new Date("2026-10-25T12:00:00Z");

test("gates: invoice sums pass ⇒ totals filled, money trusted", () => {
  const doc = clipDoc({ type: "invoice", date: "2026-10-20", fields: { lines: [{ name: "Điện", amount: 1_200_000 }], subtotal: "1.200.000", vat: 120000, total: "1.320.000", seller_tax_id: "0100000000" } })!;
  const g = runDocGates(doc, now);
  assert.equal(g.gates.lines_eq_subtotal, true);
  assert.equal(g.gates.subtotal_plus_vat_eq_total, true);
  assert.equal(g.doc.totals!.amount, 1_320_000);
  assert.equal(g.doc.totals!.vat, 120000);
  assert.ok(moneyTrusted(g.doc));
});

test("gates: invoice total that does not add up ⇒ uncertain, not trusted; future date flagged", () => {
  const g = runDocGates(clipDoc({ type: "invoice", date: "2027-01-01", fields: { subtotal: 1_000_000, vat: 100_000, total: 1_500_000, seller_tax_id: "12" } })!, now);
  assert.equal(g.gates.subtotal_plus_vat_eq_total, false);
  assert.equal(g.gates.date_not_future, false);
  assert.equal(g.gates.seller_tax_id_format, false);
  assert.ok(g.doc.uncertain!.includes("total"));
  assert.equal(moneyTrusted(g.doc), false);
});

test("gates: receipt — words win over digits; direction from the type", () => {
  const g = runDocGates(clipDoc({ type: "receipt_in", fields: { amount: "500.000", amount_words: "Năm triệu đồng" } })!, now);
  assert.equal(g.gates.amount_digits_eq_words, false);
  assert.equal(g.doc.totals!.amount, 5_000_000);
  assert.equal(g.doc.totals!.direction, "in");
  assert.ok(g.doc.uncertain!.includes("amount"));
});

test("gates: contract dues must add up and go forward", () => {
  const ok = runDocGates(clipDoc({ type: "contract", fields: { value: 120_000_000 }, dues: [{ date: "2026-11-01", amount: 40_000_000 }, { date: "2026-12-01", amount: 40_000_000 }, { date: "2027-01-01", amount: 40_000_000 }] })!, now);
  assert.equal(ok.gates.dues_sum_eq_value, true);
  assert.equal(ok.gates.dues_ascending, true);
  const bad = runDocGates(clipDoc({ type: "contract", fields: { value: 120_000_000 }, dues: [{ date: "2026-12-01", amount: 40_000_000 }, { date: "2026-11-01", amount: 40_000_000 }] })!, now);
  assert.equal(bad.gates.dues_sum_eq_value, false);
  assert.equal(bad.gates.dues_ascending, false);
});

test("gates: handwritten money lines parsed (1tr2, 500k), unparsable ⇒ uncertain; money trusted without a total", () => {
  const g = runDocGates(clipDoc({ type: "handwritten_note", fields: { money_lines: [{ text: "xăng", amount: "300k" }, { text: "thu chị Lan", amount: "1tr2" }, { text: "cơm", amount: "??" }] } })!, now);
  const lines = g.doc.fields!.money_lines as { amount: unknown }[];
  assert.equal(lines[0]!.amount, 300_000);
  assert.equal(lines[1]!.amount, 1_200_000);
  assert.ok(g.doc.uncertain!.includes("money_lines.2"));
  assert.ok(moneyTrusted(g.doc));
});

test("gates: id card keeps only the last 4 digits; bank statement masked + running balance", () => {
  const id = runDocGates(clipDoc({ type: "id_card", fields: { full_name: "Nguyễn Văn Demo", number: "001234567890" } })!, now);
  assert.equal(id.doc.fields!.number, undefined);
  assert.equal(id.doc.fields!.id_last4, "7890");
  assert.equal(id.doc.sensitive, true);
  const st = runDocGates(clipDoc({ type: "bank_statement", fields: { account: "STK 0123456789", transactions: [{ amount: 0, balance: 1_000_000 }, { amount: "-200.000", balance: 800_000 }, { amount: 500_000, balance: 1_300_000 }] } })!, now);
  assert.equal(st.gates.running_balance, true);
  assert.equal(st.doc.fields!.account, "STK •••6789");
});

test("gates: business card needs a name + a way to reach; bad phone flagged", () => {
  const g = runDocGates(clipDoc({ type: "business_card", fields: { full_name: "Trần Thị Demo", phone: "0912 345 678", email: "demo@xyz.vn" } })!, now);
  assert.equal(g.gates.has_contact, true);
  assert.equal(g.gates.phone_format, true);
  const bad = runDocGates(clipDoc({ type: "business_card", fields: { full_name: "X", phone: "123" } })!, now);
  assert.equal(bad.gates.phone_format, false);
  assert.equal(bad.gates.has_contact, false);
});
