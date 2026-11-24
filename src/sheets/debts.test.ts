import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FAMILIES, TEMPLATES, familyFromInput } from "./book-templates.js";
import { DEBT_COLUMNS, prepareDebts, summarizeDebts } from "./debts.js";

/** PHASE-0.117 T117-D* — the debt book: words → rows (refused when unsure), balances added up BY CODE, FIFO, accent-insensitive names. */
// [2026-10-17 03:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-D1

const ctx = { ownerUserRef: "a".repeat(64), sourceRef: "chat:d1", source: "chat", nowIso: "2026-10-17T08:00:00.000Z", today: "2026-10-17" };
const open = (party: string, amount: string | number, extra: Record<string, unknown> = {}) => ({ kind: "open", direction: "receivable", party, amount, occurred_at: "2026-09-01", ...extra });
const pay = (party: string, amount: string | number, extra: Record<string, unknown> = {}) => ({ kind: "settle", direction: "receivable", party, amount, occurred_at: "2026-09-20", ...extra });
const table = (...entries: Record<string, unknown>[]) => {
  const p = prepareDebts(entries, ctx);
  assert.ok(p.ok, JSON.stringify(p));
  return [[...DEBT_COLUMNS], ...(p.ok ? p.rows : [])];
};

describe("PHASE-0.117 debts — registry", () => {
  it("D1 the registry knows both families and their templates; an absent `book` means the cash book", () => {
    assert.equal(FAMILIES.debts.newTemplate, "debts_v1");
    assert.equal(TEMPLATES.debts_v1.columns.length, 16);
    assert.equal(TEMPLATES.debts_v1.columns[9], "source_ref", "source_ref ở cột J như sổ thu chi (chống trùng dùng chung)");
    assert.equal(familyFromInput({}), "cashbook");
    assert.equal(familyFromInput({ book: "debts" }), "debts");
    assert.equal(familyFromInput({ book: "xyz" }), null);
  });
});

describe("PHASE-0.117 debts — words to rows", () => {
  it("D2 rows follow the template: debt_ ids from the SOURCE, 16 columns, created_by = 8 hex, no formulas", () => {
    const p = prepareDebts([open("Khách A", "5 triệu", { due_date: "2026-09-30", note: "=HYPERLINK(1)" })], ctx);
    assert.ok(p.ok);
    if (!p.ok) return;
    const r = p.rows[0]!;
    assert.equal(r.length, 16);
    assert.match(r[0]!, /^debt_[0-9a-f]{16}$/);
    assert.equal(r[3], "5000000");
    assert.equal(r[12], "aaaaaaaa");
    assert.equal(r[10], "'=HYPERLINK(1)");
    const again = prepareDebts([open("Khách A", "5 triệu", { due_date: "2026-09-30", note: "=HYPERLINK(1)" })], ctx);
    assert.ok(again.ok && again.rows[0]![0] === r[0], "cùng lời nói ⇒ cùng mã dòng");
  });

  it("D3 an unsure amount, a bad date or a due date before the debt is REFUSED (the assistant asks again)", () => {
    const bad = (e: Record<string, unknown>) => prepareDebts([e], ctx);
    assert.equal(bad(open("A", "5 củ")).ok, false);
    assert.equal(bad(open("A", "5 triệu", { occurred_at: "17/10/2026" })).ok, false);
    assert.equal(bad(open("A", "5 triệu", { due_date: "2026-08-01" })).ok, false);
    assert.equal(bad(open("A", "5 triệu", { occurred_at: "2026-12-30" })).ok, false);
    assert.equal(bad({ kind: "borrow", direction: "receivable", party: "A", amount: 1000 }).ok, false);
    assert.equal(bad(open("", "5 triệu")).ok, false);
    assert.equal(bad(open("A", "900 triệu")).ok, false, "vượt trần");
  });
});

describe("PHASE-0.117 debts — balances by code", () => {
  it("D4 payments are applied to the OLDEST open debt first (FIFO)", () => {
    const rows = table(open("Khách A", "5 triệu", { occurred_at: "2026-09-01", due_date: "2026-09-30" }), open("Khách A", "3 triệu", { occurred_at: "2026-10-01", due_date: "2026-11-15" }), pay("Khách A", "6 triệu"));
    const s = summarizeDebts(rows, "2026-10-17");
    const a = s.by_party[0]!;
    assert.equal(a.opened, 8_000_000);
    assert.equal(a.settled, 6_000_000);
    assert.equal(a.outstanding, 2_000_000);
    assert.equal(a.overdue, 0, "6 triệu đã trả hết khoản cũ (5 triệu) ⇒ khoản còn lại chưa tới hạn");
    assert.equal(a.next_due, "2026-11-15");
    assert.equal(s.receivable.outstanding, 2_000_000);
  });

  it("D5 overdue = what is still owed AFTER payments and past its due date; days counted from the oldest", () => {
    const rows = table(open("Khách A", "5 triệu", { occurred_at: "2026-09-01", due_date: "2026-09-30" }), pay("Khách A", "2 triệu"));
    const a = summarizeDebts(rows, "2026-10-17").by_party[0]!;
    assert.equal(a.outstanding, 3_000_000);
    assert.equal(a.overdue, 3_000_000);
    assert.equal(a.oldest_overdue_days, 17);
  });

  it("D6 receivable and payable never mix; the same person can be on both sides", () => {
    const rows = table(open("Anh Nam", "4 triệu"), { kind: "open", direction: "payable", party: "Anh Nam", amount: "1 triệu", occurred_at: "2026-09-02" });
    const s = summarizeDebts(rows, "2026-10-17");
    assert.equal(s.receivable.outstanding, 4_000_000);
    assert.equal(s.payable.outstanding, 1_000_000);
    assert.equal(s.by_party.length, 2);
    assert.equal(summarizeDebts(rows, "2026-10-17", { direction: "payable" }).by_party.length, 1);
  });

  it("D7 names match ignoring case, spaces and accents (a payment typed without accents still settles the debt) and the spellings are reported", () => {
    const rows = table(open("Hoàng Anh", "5 triệu"), pay("hoang  anh", "5 triệu"));
    const s = summarizeDebts(rows, "2026-10-17");
    assert.equal(s.by_party.length, 1);
    assert.equal(s.by_party[0]!.outstanding, 0);
    assert.deepEqual(s.by_party[0]!.spellings?.sort(), ["Hoàng Anh", "hoang  anh"].sort());
  });

  it("D8 overpaid is shown, never a negative debt; one party can be asked for alone", () => {
    const rows = table(open("A", "1 triệu"), pay("A", "3 triệu"), open("B", "2 triệu"));
    const s = summarizeDebts(rows, "2026-10-17");
    assert.equal(s.by_party.find((x) => x.party === "A")!.outstanding, 0);
    assert.equal(s.by_party.find((x) => x.party === "A")!.overpaid, 2_000_000);
    assert.deepEqual(summarizeDebts(rows, "2026-10-17", { party: "b" }).by_party.map((x) => x.party), ["B"]);
  });

  it("D9 a damaged row is listed (never silently dropped), void rows are skipped, an empty line is not an error, a foreign tab is not summed", () => {
    const rows = table(open("A", "1 triệu"), open("B", "2 triệu"));
    rows.push(["x", "2026-09-01", "open", "năm triệu", "VND", "receivable", "C", "", "", "", "", "", "", "", "", "active"]);
    const voided = [...(rows[1] as string[])];
    voided[15] = "void";
    rows.push(voided, []);
    const s = summarizeDebts(rows, "2026-10-17");
    assert.deepEqual(s.bad_rows, [4]);
    assert.equal(s.receivable.opened, 3_000_000, "dòng void không cộng lần nữa");
    assert.equal(summarizeDebts([["a", "b"], ["1", "2"]], "2026-10-17").rows_used, 0);
  });
});
