import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyChanges, prepareChecklist } from "./checklist.js";
import { prepareDebts } from "./debts.js";
import { DEBT_KIND, PLAN_KIND, PROGRESS_KIND, TODO_KIND, journalDraftsOfRows } from "./journal-map.js";
import { preparePlan } from "./plan.js";
import { prepareProgress } from "./progress.js";
import { buildRows } from "./sheet-ledger.js";

/** PHASE-0.117 T117-J* (K1d) — the four other books map to journal-entry@1.1.0 drafts the same way the cash book does. */
// [2026-10-18 03:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K1d

const ctx = { ownerUserRef: "a".repeat(64), sourceRef: "chat:k1d", source: "chat", nowIso: "2026-10-18T08:00:00.000Z", today: "2026-10-18", jobId: "job_ABCDEFGHIJKLM" };
const rows = (p: { ok: boolean; rows?: string[][] }): string[][] => {
  assert.ok(p.ok, JSON.stringify(p));
  return p.rows ?? [];
};

describe("PHASE-0.117 journal drafts for the other books (K1d)", () => {
  it("D1 debts: kind fin.debt, who-owes-whom title, direction + party + amount in the card, key job:<debt id>", () => {
    const r = rows(prepareDebts([{ kind: "open", direction: "receivable", party: "Khách Lan", amount: "3 triệu", occurred_at: "2026-10-01", due_date: "2026-10-30" }, { kind: "settle", direction: "payable", party: "Anh Nam", amount: "1 triệu", occurred_at: "2026-10-02" }], ctx));
    const d = journalDraftsOfRows(r);
    assert.equal(d.length, 2);
    assert.equal(d[0]!.kind, DEBT_KIND);
    assert.equal(d[0]!.title, "Khách Lan NỢ mình 3.000.000 ₫");
    assert.equal(d[1]!.title, "mình TRẢ Anh Nam 1.000.000 ₫");
    assert.deepEqual(d[0]!.card, { type: "open", direction: "receivable", party: "Khách Lan", amount: 3_000_000, currency: "VND", due_date: "2026-10-30" });
    assert.match(d[0]!.idempotency_key, /^job:debt_[0-9a-f]{16}$/);
    assert.equal(d[0]!.origin.ref, "job_ABCDEFGHIJKLM");
  });

  it("D2 progress: kind task.progress, percent + status in title and card", () => {
    const d = journalDraftsOfRows(rows(prepareProgress([{ subject: "Làm website", percent: "60%", assignee: "Nam" }, { subject: "Giao hàng", status: "done" }], ctx)));
    assert.equal(d.length, 2);
    assert.equal(d[0]!.kind, PROGRESS_KIND);
    assert.equal(d[0]!.title, "Làm website: 60% (đang làm)");
    assert.equal(d[1]!.title, "Giao hàng: 100% (xong)");
    assert.deepEqual(d[0]!.card, { subject: "Làm website", percent: 60, status: "doing", assignee: "Nam" });
  });

  it("D3 checklist: every VERSION is its own row (key job:<task>.v<n>), title shows ☐ / ☑, a voided task says so", () => {
    const v1 = rows(prepareChecklist([{ title: "Gọi khách Lan", due_date: "2026-10-30" }], ctx));
    const v2 = applyChanges(v1[0]!, { done: true }, "2026-10-19T01:00:00.000Z", "chat:v2");
    const v3 = applyChanges(v2, { status: "void" }, "2026-10-20T01:00:00.000Z", "chat:v3");
    const d = journalDraftsOfRows([v1[0]!]).concat(journalDraftsOfRows([v2]), journalDraftsOfRows([v3]));
    assert.deepEqual(d.map((x) => x.kind), [TODO_KIND, TODO_KIND, TODO_KIND]);
    assert.deepEqual(d.map((x) => x.title), ["☐ Gọi khách Lan", "☑ Gọi khách Lan", "☑ Gọi khách Lan (đã bỏ)"]);
    const id = v1[0]![0]!;
    assert.deepEqual(d.map((x) => x.idempotency_key), [`job:${id}.v1`, `job:${id}.v2`, `job:${id}.v3`]);
    assert.equal(new Set(d.map((x) => x.idempotency_key)).size, 3);
    assert.equal(d[1]!.card.done, 1);
    assert.equal(d[1]!.card.version, 2);
    assert.equal(d[1]!.doc_date, "2026-10-19");
    assert.equal(d[0]!.source_ref, id, "mọi phiên cùng source_ref = mã việc");
  });

  it("D4 plan: kind fin.plan, metric label + target + period; a cancel row says Hủy", () => {
    const r = rows(preparePlan([{ name: "Doanh thu", metric: "income", target: "20 triệu", month: "2026-10" }, { name: "Chi", metric: "expense", target: 5_000_000, month: "2026-10", cancel: true }], ctx));
    const d = journalDraftsOfRows(r);
    assert.equal(d[0]!.kind, PLAN_KIND);
    assert.equal(d[0]!.title, "Kế hoạch “Doanh thu”: THU 20.000.000 ₫ · 2026-10-01 → 2026-10-31");
    assert.match(d[1]!.title, /^Hủy kế hoạch “Chi”: CHI \(tối đa\) 5\.000\.000 ₫/);
    assert.equal(d[1]!.card.status, "void");
    assert.equal(d[0]!.doc_date, "2026-10-01");
  });

  it("D5 the family comes from the record ids: cash book still works, mixed rows / unknown prefix / damaged rows give nothing", () => {
    const cash = buildRows([{ type: "income", amount: 1000, occurred_at: "2026-10-18" }], { template: "cashbook_v2", ownerUserRef: ctx.ownerUserRef, sourceRef: "chat:c", source: "chat", nowIso: ctx.nowIso }).rows;
    assert.equal(journalDraftsOfRows(cash).length, 1);
    const debt = rows(prepareDebts([{ kind: "open", direction: "receivable", party: "A", amount: 1000 }], ctx));
    assert.equal(journalDraftsOfRows([cash[0]!, debt[0]!]).length, 0, "một lần ghi chỉ thuộc MỘT họ sổ");
    assert.equal(journalDraftsOfRows([["zzz_0123456789abcdef", "x"]]).length, 0);
    assert.equal(journalDraftsOfRows([debt[0]!.slice(0, 5)]).length, 0, "dòng thiếu cột bị bỏ");
    assert.equal(journalDraftsOfRows([]).length, 0);
  });

  it("D6 no draft carries the full user ref, a verified flag or free-form model text beyond the entry's own fields", () => {
    const all = [
      ...journalDraftsOfRows(rows(prepareDebts([{ kind: "open", direction: "receivable", party: "A", amount: 1000 }], ctx))),
      ...journalDraftsOfRows(rows(prepareProgress([{ subject: "S", percent: 10 }], ctx))),
      ...journalDraftsOfRows(rows(preparePlan([{ name: "P", metric: "net", target: 1000, month: "2026-10" }], ctx))),
      ...journalDraftsOfRows(rows(prepareChecklist([{ title: "T" }], ctx))),
    ];
    const j = JSON.stringify(all);
    assert.equal(j.includes(ctx.ownerUserRef), false);
    assert.equal(/verified/.test(j), false);
    assert.equal(all.every((d) => d.state === "captured" && d.source_type === "job" && d.mirror.sheet === "pending"), true);
  });
});
