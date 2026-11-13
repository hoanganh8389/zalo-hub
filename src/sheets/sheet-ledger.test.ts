import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CASHBOOK_COLUMNS, buildRows, checkEntry, extractUpdatedRange, extractValues, parseVnd, recordId, reversalRows, summarize, verifyReadBack, type LedgerEntry } from "./sheet-ledger.js";

/** PHASE-0.117 T117-L* — sheet-ledger@1 pure rules (money, ids, rows, correction, report). */
// [2026-10-16 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S2/S3/S5/S6

const U = "a".repeat(64);
const ctx = { template: "cashbook_v2" as const, ownerUserRef: U, sourceRef: "chat:abc", source: "chat", nowIso: "2026-10-16T15:00:00.000Z" };
const inc: LedgerEntry = { type: "income", amount: 5_000_000, occurred_at: "2026-10-16", category: "tiền hàng", counterparty: "Khách A" };
const exp: LedgerEntry = { type: "expense", amount: 800_000, occurred_at: "2026-10-16", category: "vận chuyển" };

describe("PHASE-0.117 sheet-ledger — money", () => {
  it("L1 Vietnamese amounts parse to whole VND, anything unsure is null (ask again)", () => {
    const ok: [string, number][] = [["850k", 850_000], ["800 nghìn", 800_000], ["5 triệu", 5_000_000], ["5tr", 5_000_000], ["5 triệu rưỡi", 5_500_000], ["1,5 triệu", 1_500_000], ["850.000", 850_000], ["850.000đ", 850_000], ["1,250,000", 1_250_000], ["5tr2", 5_200_000], ["2k5", 2_500], ["2 tỷ", 2_000_000_000]];
    for (const [t, v] of ok) assert.equal(parseVnd(t), v, t);
    for (const t of ["5", "12", "5 củ", "năm triệu", "", "abc", "1.500 nghìn", "0", "-5 triệu", "1e9"]) assert.equal(parseVnd(t), null, t);
    assert.equal(parseVnd(800000), 800000);
    assert.equal(parseVnd(1.5), null);
    assert.equal(parseVnd(2e12), null);
  });
});

describe("PHASE-0.117 sheet-ledger — ids and rows", () => {
  it("L2 record_id derives from the SOURCE: same words ⇒ same id, a different job changes nothing", () => {
    assert.equal(recordId(U, "chat:abc", 1), recordId(U, "chat:abc", 1));
    assert.notEqual(recordId(U, "chat:abc", 1), recordId(U, "chat:abc", 2));
    assert.notEqual(recordId(U, "chat:abc", 1), recordId("b".repeat(64), "chat:abc", 1));
    const a = buildRows([inc, exp], { ...ctx, jobId: "job_1" });
    const b = buildRows([inc, exp], { ...ctx, jobId: "job_2" });
    assert.deepEqual(a.ids, b.ids);
  });

  it("L3 rows follow the template column order; created_by is 8 hex, never a name", () => {
    const { rows } = buildRows([inc], ctx);
    assert.equal(rows[0]?.length, CASHBOOK_COLUMNS.cashbook_v2.length);
    assert.equal(rows[0]?.[3], "5000000");
    assert.equal(rows[0]?.[11], "aaaaaaaa");
    assert.equal(rows[0]?.[14], "active");
    assert.equal(buildRows([inc], { ...ctx, template: "cashbook_v1" }).rows[0]?.length, 13);
  });

  it("L4 a typed formula never becomes a formula", () => {
    const { rows } = buildRows([{ ...inc, description: "=HYPERLINK(\"http://x\")", counterparty: "+84" }], ctx);
    assert.equal(rows[0]?.[6], "'=HYPERLINK(\"http://x\")");
    assert.equal(rows[0]?.[7], "'+84");
  });

  it("L5 data check: amount, type, date, ceiling, text length", () => {
    const today = "2026-10-16";
    assert.deepEqual(checkEntry(inc, 0, today, 500_000_000), []);
    assert.equal(checkEntry({ ...inc, amount: 600_000_000 }, 0, today, 500_000_000)[0]?.field, "amount");
    assert.equal(checkEntry({ ...inc, amount: 0 }, 0, today, 500_000_000)[0]?.field, "amount");
    assert.equal(checkEntry({ ...inc, amount: 1.5 }, 0, today, 500_000_000)[0]?.field, "amount");
    assert.equal(checkEntry({ ...inc, occurred_at: "2026-10-30" }, 0, today, 500_000_000)[0]?.field, "occurred_at");
    assert.equal(checkEntry({ ...inc, occurred_at: "16/10/2026" }, 0, today, 500_000_000)[0]?.field, "occurred_at");
    assert.equal(checkEntry({ ...inc, description: "x".repeat(201) }, 0, today, 500_000_000)[0]?.field, "description");
    assert.deepEqual(checkEntry({ ...inc, occurred_at: "2026-10-17" }, 0, today, 500_000_000), [], "ngày mai (lệch múi giờ) vẫn nhận");
  });
});

describe("PHASE-0.117 sheet-ledger — report and correction", () => {
  const header = [...CASHBOOK_COLUMNS.cashbook_v2];
  const range = { from: "2026-10-01", to: "2026-10-31" };

  it("L6 totals are computed by code: whole VND, by category and by day", () => {
    const rows = [header, ...buildRows([inc, exp], ctx).rows, ...buildRows([{ ...inc, amount: 2_000_000, occurred_at: "2026-10-15" }], { ...ctx, sourceRef: "chat:zzz" }).rows];
    const s = summarize(rows, "cashbook_v2", range);
    assert.equal(s.income, 7_000_000);
    assert.equal(s.expense, 800_000);
    assert.equal(s.net, 6_200_000);
    assert.equal(s.rows_used, 3);
    assert.deepEqual(s.by_day.map((d) => d.day), ["2026-10-15", "2026-10-16"]);
    assert.equal(s.by_category.find((c) => c.category === "vận chuyển")?.expense, 800_000);
  });

  it("L7 a correction is two rows; the report drops the reversed pair and keeps the right one", () => {
    const first = buildRows([exp], ctx);
    const orig = { record_id: first.ids[0] as string, type: "expense" as const, amount: 800_000, occurred_at: "2026-10-16" };
    const fix = reversalRows(orig, { ...exp, amount: 900_000 }, { ...ctx, n: 1, sourceRef: "chat:fix" });
    assert.equal(fix.length, 2);
    const s = summarize([header, ...first.rows, ...fix], "cashbook_v2", range);
    assert.equal(s.expense, 900_000);
    assert.equal(s.income, 0);
    assert.equal(s.reversed_pairs, 1);
    assert.equal(s.rows_used, 1);
    assert.throws(() => reversalRows(orig, null, { ...ctx, template: "cashbook_v1", n: 1 }));
  });

  it("L8 a damaged row is listed, never silently dropped; an empty line is not an error; out-of-range rows are skipped", () => {
    const good = buildRows([inc], ctx).rows[0] as string[];
    const bad = [...good];
    bad[3] = "năm triệu";
    const old = buildRows([{ ...inc, occurred_at: "2026-09-01" }], { ...ctx, sourceRef: "chat:old" }).rows[0] as string[];
    const s = summarize([header, good, bad, [], old], "cashbook_v2", range);
    assert.deepEqual(s.bad_rows, [3]);
    assert.equal(s.rows_used, 1);
    assert.equal(s.income, 5_000_000);
  });

  it("L9 a tab without the template header is not summed", () => {
    const s = summarize([["a", "b"], ["1", "2"]], "cashbook_v2", range);
    assert.equal(s.rows_used, 0);
    assert.equal(s.income, 0);
  });
});

describe("PHASE-0.117 sheet-ledger — Composio shapes and read-back", () => {
  it("L10 values / updatedRange are found wherever Composio nests them", () => {
    assert.deepEqual(extractValues({ data: { valueRanges: [{ range: "A1", values: [["x", 1]] }, { values: [["y"]] }] } }), [["x", "1"], ["y"]]);
    assert.deepEqual(extractValues({ values: [["a"]] }), [["a"]]);
    assert.deepEqual(extractValues({ nothing: true }), []);
    assert.equal(extractUpdatedRange({ response_data: { updates: { updatedRange: "ThuChi!A120:O121" } } }), "ThuChi!A120:O121");
    assert.equal(extractUpdatedRange({}), "");
  });

  it("L11 read-back must show the same ids, type, amount and date", () => {
    const { rows } = buildRows([inc, exp], ctx);
    assert.equal(verifyReadBack(rows, rows), true);
    assert.equal(verifyReadBack(rows, rows.slice(0, 1)), false);
    const tampered = rows.map((r) => [...r]);
    (tampered[1] as string[])[3] = "1";
    assert.equal(verifyReadBack(rows, tampered), false);
  });
});
