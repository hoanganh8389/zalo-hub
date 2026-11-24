import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CASH_KIND, JOB_ID_RE, cashbookJournalDrafts, journalItemsToCashRows, linkDraftsToJob, mirrorReport } from "./journal-map.js";
import { CASHBOOK_COLUMNS, buildRows, summarize } from "./sheet-ledger.js";

/** PHASE-0.117 T117-J* — the pure half of journal-first: rows the cash book is about to append → journal-entry@1.1.0 drafts (R-JN-15). */
// [2026-10-17 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1

const owner = "a".repeat(64);
const rows = (template: "cashbook_v1" | "cashbook_v2") =>
  buildRows(
    [
      { type: "income", amount: 5_000_000, occurred_at: "2026-10-17", category: "bán hàng", counterparty: "Xuân Huy" },
      { type: "expense", amount: 800_000, occurred_at: "2026-10-17", category: "vận chuyển" },
    ],
    { template, ownerUserRef: owner, sourceRef: "chat:j1", source: "chat", jobId: "job_ABCDEFGHIJKLM", nowIso: "2026-10-17T12:00:00.000Z" },
  ).rows;

describe("PHASE-0.117 journal map (cash book)", () => {
  it("J1 one draft per cash entry, in the journal-entry@1.1.0 shape, keyed by the record id (job: prefix, site adds the blog)", () => {
    for (const t of ["cashbook_v1", "cashbook_v2"] as const) {
      const d = cashbookJournalDrafts(rows(t), t);
      assert.equal(d.length, 2);
      assert.equal(d[0]!.contract, "journal-entry@1.1.0");
      assert.equal(d[0]!.kind, CASH_KIND);
      assert.equal(d[0]!.state, "captured");
      assert.equal(d[0]!.source_type, "job");
      assert.match(d[0]!.source_ref, /^cb_[0-9a-f]{16}$/);
      assert.equal(d[0]!.idempotency_key, `job:${d[0]!.source_ref}`);
      assert.equal(d[0]!.doc_date, "2026-10-17");
      assert.deepEqual(d[0]!.mirror, { sheet: "pending" });
      assert.equal(d[0]!.origin.ref, "job_ABCDEFGHIJKLM");
    }
  });

  it("J2 title + card carry what a person searches by (kind of entry, amount, who / what), amount is a number", () => {
    const d = cashbookJournalDrafts(rows("cashbook_v2"), "cashbook_v2");
    assert.match(d[0]!.title, /^Thu 5\.000\.000 ₫ — Xuân Huy$/);
    assert.match(d[1]!.title, /^Chi 800\.000 ₫ — vận chuyển$/);
    assert.deepEqual(d[0]!.card, { type: "income", amount: 5_000_000, currency: "VND", category: "bán hàng", counterparty: "Xuân Huy" });
    assert.equal(typeof d[1]!.card.amount, "number");
  });

  it("J3 the same words give the same keys (a retry can never make a second journal row)", () => {
    const a = cashbookJournalDrafts(rows("cashbook_v2"), "cashbook_v2").map((x) => x.idempotency_key);
    const b = cashbookJournalDrafts(rows("cashbook_v2"), "cashbook_v2").map((x) => x.idempotency_key);
    assert.deepEqual(a, b);
    assert.equal(new Set(a).size, 2);
  });

  it("J4 damaged rows are skipped, never turned into a made-up entry; no verified / no person fields", () => {
    const r = rows("cashbook_v2");
    const bad = [["x"], [...r[0]!.slice(0, 3), "abc", ...r[0]!.slice(4)], [...r[1]!.slice(0, 2), "transfer", ...r[1]!.slice(3)]];
    assert.equal(cashbookJournalDrafts(bad, "cashbook_v2").length, 0);
    const d = JSON.stringify(cashbookJournalDrafts(r, "cashbook_v2"));
    assert.equal(/verified|user_ref|owner_user/.test(d), false);
    assert.equal(d.includes(owner), false, "không mang user_ref đầy đủ");
  });

  it("J5 a reversal row is marked in title and card", () => {
    const r = rows("cashbook_v2")[0]!.slice();
    r[13] = "cb_0123456789abcdef";
    const d = cashbookJournalDrafts([r], "cashbook_v2");
    assert.match(d[0]!.title, /^Đảo Thu/);
    assert.equal(d[0]!.card.reverses, "cb_0123456789abcdef");
  });

  it("J6 the mirror report is ok with the range, or failed with a clean code", () => {
    const d = cashbookJournalDrafts(rows("cashbook_v2"), "cashbook_v2");
    assert.deepEqual(mirrorReport(d, { ok: true, range: "ThuChi!A2:O3" }), { idempotency_keys: d.map((x) => x.idempotency_key), sheet: "ok", row_ref: "ThuChi!A2:O3" });
    assert.equal(mirrorReport(d, { ok: false, code: "read_back_mismatch" }).error_code, "read_back_mismatch");
    assert.equal(mirrorReport(d, { ok: false, code: "Lỗi bậy bạ!" }).error_code, "write_failed");
  });
});

// [2026-10-18 03:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1c — the inverse: journal items → rows → the SAME summarize as the Sheet
describe("PHASE-0.117 journal items back to cash rows (K1c)", () => {
  const items = (template: "cashbook_v1" | "cashbook_v2") =>
    cashbookJournalDrafts(rows(template), template).map((d) => ({ source_ref: d.source_ref, doc_date: d.doc_date, card: d.card, created_at: "2026-10-18T08:00:00Z", origin: d.origin }));

  it("J7 summarize over journal-derived rows = summarize over the Sheet rows (income, expense, net, by category, by day)", () => {
    for (const t of ["cashbook_v1", "cashbook_v2"] as const) {
      const sheet = summarize([[...CASHBOOK_COLUMNS[t]], ...rows(t)], t, { from: "2026-10-01", to: "2026-10-31" });
      const jr = summarize(journalItemsToCashRows(items(t)), "cashbook_v2", { from: "2026-10-01", to: "2026-10-31" });
      assert.equal(jr.income, 5_000_000);
      assert.equal(jr.expense, 800_000);
      assert.equal(jr.net, 4_200_000);
      assert.deepEqual(jr.by_category, [{ category: "bán hàng", income: 5_000_000, expense: 0 }, { category: "vận chuyển", income: 0, expense: 800_000 }]);
      for (const k of ["income", "expense", "net", "rows_used"] as const) assert.equal(jr[k], sheet[k], k);
      assert.deepEqual(jr.by_category, sheet.by_category);
      assert.deepEqual(jr.by_day, sheet.by_day);
    }
  });

  it("J8 a reversal pair is left out (status reversal on the correcting row, reverses points at the original) — same rule as the Sheet", () => {
    const base = items("cashbook_v2");
    const orig = base[0]!;
    const rev = { source_ref: "cb_bbbbbbbbbbbbbbbb", doc_date: orig.doc_date, card: { type: "income", amount: 5_000_000, currency: "VND", reverses: orig.source_ref, status: "reversal" }, created_at: "x", origin: { ref: "job_x" } };
    const s = summarize(journalItemsToCashRows([...base, rev]), "cashbook_v2", { from: "2026-10-01", to: "2026-10-31" });
    assert.equal(s.income, 0);
    assert.equal(s.expense, 800_000);
    assert.equal(s.reversed_pairs, 1);
  });

  it("J9 an item that is not a cash entry is LISTED as a bad row, never summed or dropped", () => {
    const s = summarize(journalItemsToCashRows([{ source_ref: "cb_cccccccccccccccc", doc_date: "2026-10-17", card: { type: "income", amount: "năm triệu" } }, null, { source_ref: "x" }]), "cashbook_v2", { from: "2026-10-01", to: "2026-10-31" });
    assert.equal(s.income, 0);
    assert.deepEqual(s.bad_rows, [2, 3, 4]);
  });

  it("J10 the reversal status travels in the card when the Sheet row has it", () => {
    const r = rows("cashbook_v2")[0]!.slice();
    r[13] = "cb_0123456789abcdef";
    r[14] = "reversal";
    assert.equal(cashbookJournalDrafts([r], "cashbook_v2")[0]!.card.status, "reversal");
    assert.equal("status" in cashbookJournalDrafts(rows("cashbook_v2"), "cashbook_v2")[0]!.card, false, "active ⇒ no status in the card");
  });
});

// [2026-10-20 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-J4 (job-link@1) — every row of a Job carries the Job; a malformed id never links
describe("linkDraftsToJob", () => {
  const drafts = cashbookJournalDrafts(rows("cashbook_v2"), "cashbook_v2");
  it("adds job{job_id, role output, step_ref} to every draft, leaves the rest untouched", () => {
    assert.ok(drafts.length > 0);
    const linked = linkDraftsToJob(drafts, "job_abcdefghij12", "journal_row");
    assert.equal(linked.length, drafts.length);
    for (const [i, d] of linked.entries()) {
      assert.deepEqual(d.job, { job_id: "job_abcdefghij12", role: "output", step_ref: "journal_row" });
      assert.equal(d.idempotency_key, drafts[i]!.idempotency_key, "the row key never changes");
    }
  });
  it("a turn id or a bad step id ⇒ no link / no step (never a wrong one)", () => {
    assert.equal(linkDraftsToJob(drafts, "rep-123")[0]!.job, undefined);
    assert.equal(linkDraftsToJob(drafts, "job_abcdefghij12", "Bad Step")[0]!.job!.step_ref, undefined);
    assert.ok(JOB_ID_RE.test("job_mtg0123456789abcdef"), "a saved meeting's job id is valid");
  });
});
