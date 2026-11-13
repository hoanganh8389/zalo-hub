import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FAMILIES, TEMPLATES, familyFromInput } from "./book-templates.js";
import { PROGRESS_COLUMNS, parsePercent, prepareProgress, summarizeProgress } from "./progress.js";

/** PHASE-0.117 T117-P* — the progress log: words → rows (refused when unsure), the latest row per subject is the state, added up BY CODE. */
// [2026-10-17 03:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-P1

const ctx = { ownerUserRef: "a".repeat(64), sourceRef: "chat:p1", source: "chat", nowIso: "2026-10-17T08:00:00.000Z", today: "2026-10-17" };
const rep = (subject: string, extra: Record<string, unknown> = {}) => ({ subject, ...extra });
const table = (...entries: Record<string, unknown>[]) => {
  const p = prepareProgress(entries, ctx);
  assert.ok(p.ok, JSON.stringify(p));
  return [[...PROGRESS_COLUMNS], ...(p.ok ? p.rows : [])];
};

describe("PHASE-0.117 progress — registry and rows", () => {
  it("P1 registry: family, template, J = source_ref, absent book still means the cash book", () => {
    assert.equal(FAMILIES.progress.newTemplate, "progress_v1");
    assert.equal(TEMPLATES.progress_v1.columns[9], "source_ref");
    assert.equal(TEMPLATES.progress_v1.columns[3], "percent");
    assert.equal(familyFromInput({ book: "progress" }), "progress");
    assert.equal(familyFromInput({}), "cashbook");
  });

  it("P2 percent and status are derived consistently; ids come from the SOURCE; formulas are defused", () => {
    const p = prepareProgress([rep("Làm website", { percent: "60%", note: "=1+1" }), rep("Giao hàng", { status: "done" }), rep("In tờ rơi", { percent: 0 })], ctx);
    assert.ok(p.ok);
    if (!p.ok) return;
    assert.equal(p.rows[0]![3], "60");
    assert.equal(p.rows[0]![4], "doing");
    assert.equal(p.rows[0]![10], "'=1+1");
    assert.equal(p.rows[1]![3], "100");
    assert.equal(p.rows[1]![4], "done");
    assert.equal(p.rows[2]![4], "planned");
    assert.match(p.rows[0]![0]!, /^prog_[0-9a-f]{16}$/);
    assert.equal(p.rows[0]!.length, 14);
  });

  it("P3 unsure input is REFUSED: no percent and no status, 150%, 'gần xong', done but 50%, bad dates", () => {
    const bad = (e: Record<string, unknown>) => prepareProgress([e], ctx).ok;
    assert.equal(bad(rep("A")), false);
    assert.equal(bad(rep("A", { percent: 150 })), false);
    assert.equal(bad(rep("A", { percent: "gần xong" })), false);
    assert.equal(bad(rep("A", { percent: 50, status: "done" })), false);
    assert.equal(bad(rep("A", { status: "blocked" })), false, "vướng nhưng chưa rõ % ⇒ hỏi lại");
    assert.equal(bad(rep("A", { percent: 50, due_date: "20/10" })), false);
    assert.equal(bad(rep("A", { percent: 50, occurred_at: "2026-12-30" })), false);
    assert.equal(parsePercent("45,0 %"), 45);
    assert.equal(parsePercent("4.5"), null);
  });
});

describe("PHASE-0.117 progress — state by code", () => {
  it("P4 the LATEST row of a subject is its state; earlier reports are history; names match ignoring accents/case", () => {
    const rows = table(rep("Làm website", { percent: 30, occurred_at: "2026-10-01" }), rep("lam website", { percent: 60, occurred_at: "2026-10-10", assignee: "Nam" }), rep("Làm website", { percent: 45, occurred_at: "2026-10-05" }));
    const s = summarizeProgress(rows, "2026-10-17");
    assert.equal(s.subjects.length, 1);
    assert.equal(s.subjects[0]!.percent, 60);
    assert.equal(s.subjects[0]!.reports, 3);
    assert.equal(s.subjects[0]!.assignee, "Nam");
    assert.ok(s.subjects[0]!.spellings);
  });

  it("P5 overdue = due date passed and not done; the due date given earlier survives a later report without it; counts add up", () => {
    const rows = table(rep("A", { percent: 20, due_date: "2026-10-10", occurred_at: "2026-10-01" }), rep("A", { percent: 70, occurred_at: "2026-10-12" }), rep("B", { status: "done", due_date: "2026-10-01" }), rep("C", { percent: 10, due_date: "2026-11-01" }));
    const s = summarizeProgress(rows, "2026-10-17");
    const a = s.subjects.find((x) => x.subject === "A")!;
    assert.equal(a.overdue, true);
    assert.equal(a.days_late, 7);
    assert.equal(s.subjects.find((x) => x.subject === "B")!.overdue, false, "xong rồi thì không trễ");
    assert.deepEqual(s.counts, { planned: 0, doing: 2, blocked: 0, done: 1, overdue: 1 });
    assert.equal(s.subjects[0]!.subject, "A", "việc trễ lên đầu");
  });

  it("P6 a drop in percent is flagged, a damaged row is listed, filters work, a foreign tab is not summed", () => {
    const rows = table(rep("A", { percent: 80, occurred_at: "2026-10-01" }), rep("A", { percent: 50, occurred_at: "2026-10-05" }), rep("B", { percent: 10 }));
    rows.push(["x", "2026-10-01", "progress", "xx", "doing", "C", "", "", "", "", "", "", "", ""], []);
    const s = summarizeProgress(rows, "2026-10-17");
    assert.equal(s.subjects.find((x) => x.subject === "A")!.regressed, true);
    assert.deepEqual(s.bad_rows, [5]);
    assert.deepEqual(summarizeProgress(rows, "2026-10-17", { subject: "b" }).subjects.map((x) => x.subject), ["B"]);
    assert.equal(summarizeProgress(rows, "2026-10-17", { status: "done" }).subjects.length, 0);
    assert.equal(summarizeProgress([["a", "b"], ["1", "2"]], "2026-10-17").rows_used, 0);
  });
});
