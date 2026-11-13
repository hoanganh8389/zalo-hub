import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FAMILIES, TEMPLATES } from "./book-templates.js";
import { CHECKLIST_COLUMNS, applyChanges, latestRows, prepareChecklist, prepareChecklistUpdates, rowSatisfies, summarizeChecklist } from "./checklist.js";
import { runChecklistRevise } from "./book-update.js";
import type { ComposioResult } from "../composio/composio-client.js";

/** PHASE-0.117 T117-C* — the checklist: new items append, edits go IN PLACE but only at the version the editor saw, read back, never overwriting. */
// [2026-10-17 03:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-C1

const ctx = { ownerUserRef: "a".repeat(64), sourceRef: "chat:c1", source: "chat", nowIso: "2026-10-17T08:00:00.000Z", today: "2026-10-17" };
const make = (...items: Record<string, unknown>[]) => {
  const p = prepareChecklist(items, ctx);
  assert.ok(p.ok, JSON.stringify(p));
  return p.ok ? p.rows : [];
};

describe("PHASE-0.117 checklist — new items", () => {
  it("C1 registry + rows: ids from the SOURCE, version 1, done 0, formulas defused, bad dates refused", () => {
    assert.equal(FAMILIES.checklist.newTemplate, "checklist_v1");
    assert.equal(TEMPLATES.checklist_v1.columns[9], "source_ref");
    const rows = make({ title: "=cmd", due_date: "2026-10-20", priority: "high" }, { title: "Gọi khách A" });
    assert.equal(rows[0]!.length, 16);
    assert.match(rows[0]![0]!, /^task_[0-9a-f]{16}$/);
    assert.equal(rows[0]![3], "0");
    assert.equal(rows[0]![14], "1");
    assert.equal(rows[0]![4], "'=cmd");
    assert.equal(rows[1]![7], "normal");
    assert.equal(prepareChecklist([{ title: "x", due_date: "20/10" }], ctx).ok, false);
    assert.equal(prepareChecklist([{ title: "" }], ctx).ok, false);
  });
});

describe("PHASE-0.117 checklist — edit list and the pure row change", () => {
  const id = "task_0123456789abcdef";
  it("C2 an edit needs an id from the report, a version, and at least one change; unknown keys and duplicates are refused", () => {
    assert.ok(prepareChecklistUpdates([{ record_id: id, expected_version: 1, changes: { done: true } }]).ok);
    assert.equal(prepareChecklistUpdates([{ record_id: id, expected_version: 1, changes: {} }]).ok, false);
    assert.equal(prepareChecklistUpdates([{ record_id: "x", expected_version: 1, changes: { done: true } }]).ok, false);
    assert.equal(prepareChecklistUpdates([{ record_id: id, expected_version: 0, changes: { done: true } }]).ok, false);
    assert.equal(prepareChecklistUpdates([{ record_id: id, expected_version: 1, changes: { version: 9 } }]).ok, false);
    assert.equal(prepareChecklistUpdates([{ record_id: id, expected_version: 1, changes: { due_date: "mai" } }]).ok, false);
    assert.equal(prepareChecklistUpdates([{ record_id: id, expected_version: 1, changes: { done: true } }, { record_id: id, expected_version: 1, changes: { note: "x" } }]).ok, false);
  });

  it("C3 applyChanges raises the version, stamps updated_at and touches only the named columns", () => {
    const row = make({ title: "A", assignee: "Nam" })[0]!;
    const next = applyChanges(row, { done: true, note: "xong rồi" }, "2026-10-18T01:00:00.000Z");
    assert.equal(next[3], "1");
    assert.equal(next[10], "xong rồi");
    assert.equal(next[14], "2");
    assert.equal(next[13], "2026-10-18T01:00:00.000Z");
    assert.equal(next[5], "Nam");
    assert.equal(next[0], row[0]);
    assert.equal(rowSatisfies(next, { done: true, note: "xong rồi" }, 1), true, "thử lại sau khi đã ghi ⇒ nhận ra, không ghi đôi");
    assert.equal(rowSatisfies(row, { done: true }, 1), false);
  });
});

describe("PHASE-0.117 checklist — report by code", () => {
  it("C4 open tasks (overdue first), done recent, void counted not listed, bad rows listed, assignee filter", () => {
    const rows = [[...CHECKLIST_COLUMNS], ...make({ title: "Trễ", due_date: "2026-10-10", priority: "low" }, { title: "Gấp", due_date: "2026-10-30", priority: "high" }, { title: "Xong", assignee: "Nam" }, { title: "Bỏ" })];
    rows.push(applyChanges(rows[3]!, { done: true }, "2026-10-16T01:00:00.000Z")); // a change is a NEW row, the old one stays
    rows.push(applyChanges(rows[4]!, { status: "void" }, "2026-10-16T01:00:00.000Z"));
    rows.push(["junk"], []);
    const s = summarizeChecklist(rows, "2026-10-17");
    assert.deepEqual(s.counts, { open: 2, done: 1, overdue: 1, void: 1 });
    assert.deepEqual(s.open.map((t) => t.title), ["Trễ", "Gấp"]);
    assert.equal(s.open[0]!.days_late, 7);
    assert.equal(s.open[0]!.version, 1);
    assert.match(s.open[0]!.record_id, /^task_/);
    assert.equal(s.done_recent[0]!.title, "Xong");
    assert.deepEqual(s.bad_rows, [8]);
    assert.equal(s.superseded, 2, "hai dòng cũ đã có phiên bản mới ⇒ chỉ đếm bản mới nhất");
    assert.deepEqual(summarizeChecklist(rows, "2026-10-17", { assignee: "NAM" }).done_recent.map((t) => t.title), ["Xong"]);
    assert.equal(summarizeChecklist([["a"], ["b"]], "2026-10-17").rows_used, 0);
  });
});

/* ---- the revising writer against a tiny fake sheet (it only ever APPENDS) ---- */
function fakeSheet(initial: string[][]) {
  const rows = initial.map((r) => [...r]);
  const log: string[] = [];
  let breakRead = false;
  const exec = async (slug: string, a: Record<string, unknown>): Promise<ComposioResult<unknown>> => {
    log.push(slug);
    if (slug === "GOOGLESHEETS_BATCH_GET") {
      const m = /!A(\d+):P(\d+)$/.exec(String((a.ranges as string[])[0]));
      const [r1, r2] = [Number(m![1]), Number(m![2])];
      const vals = breakRead && r1 > 1 ? [] : rows.slice(r1 - 1, r2);
      return { ok: true, data: { data: { response_data: { valueRanges: [{ values: vals }] } } } } as ComposioResult<unknown>;
    }
    if (slug === "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND") {
      const start = rows.length + 1;
      for (const r of a.values as string[][]) rows.push([...r]);
      return { ok: true, data: { updates: { updatedRange: `CongViec!A${start}:P${rows.length}` } } } as ComposioResult<unknown>;
    }
    return { ok: false, error: { kind: "bad_request", status: 400, message: "no" } } as ComposioResult<unknown>;
  };
  return { rows, log, exec, breakReads: () => { breakRead = true; } };
}

describe("PHASE-0.117 checklist — revising writer (append only, R-JN-15)", () => {
  const base = () => [[...CHECKLIST_COLUMNS], ...make({ title: "A" }, { title: "B" })];
  const args = (rows: string[][], i: number, v: number, changes: Record<string, unknown>) => ({ spreadsheet_id: "S".repeat(30), tab: "CongViec", source_ref: "chat:u", items: [{ record_id: rows[i]![0]!, expected_version: v, changes }] as never });

  it("C5 right version ⇒ a NEW row (version+1, whole state) is appended and read back; no existing row is touched", async () => {
    const f = fakeSheet(base());
    const before = JSON.stringify(f.rows);
    const out = await runChecklistRevise({ args: args(f.rows, 1, 1, { done: true }), exec: f.exec, nowIso: "2026-10-18T01:00:00.000Z" });
    assert.ok(out.ok && !out.data.already, JSON.stringify(out));
    assert.equal(f.rows.length, 4, "một dòng mới được nối");
    assert.equal(JSON.stringify(f.rows.slice(0, 3)), before, "dòng cũ giữ nguyên từng ký tự");
    const fresh = f.rows[3]!;
    assert.equal(fresh[0], f.rows[1]![0], "cùng record_id");
    assert.equal(fresh[3], "1");
    assert.equal(fresh[14], "2");
    assert.equal(fresh[4], "A", "mang đủ trạng thái của việc, không chỉ phần đổi");
    assert.equal(fresh[9], "chat:u", "source_ref của lần đổi này (để nhận ra thử lại)");
    assert.deepEqual(f.log.filter((x) => x !== "GOOGLESHEETS_BATCH_GET"), ["GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND"], "chỉ một lệnh ghi: nối thêm");
    assert.equal(latestRows(f.rows).get(fresh[0]!)!.version, 2);
  });

  it("C6 the task moved on (newest version differs) ⇒ REFUSED, nothing appended", async () => {
    const f = fakeSheet(base());
    f.rows.push(applyChanges(f.rows[1]!, { note: "người khác sửa" }, "2026-10-17T09:00:00.000Z"));
    const n = f.rows.length;
    const out = await runChecklistRevise({ args: args(f.rows, 1, 1, { done: true }), exec: f.exec });
    assert.equal(out.ok, false);
    assert.match(JSON.stringify(out), /đã được sửa/);
    assert.equal(f.rows.length, n);
    assert.equal(f.log.includes("GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND"), false);
  });

  it("C7 an unknown id refuses the WHOLE draft before any write (all or nothing)", async () => {
    const f = fakeSheet(base());
    const a = args(f.rows, 1, 1, { done: true });
    (a.items as unknown as { record_id: string; expected_version: number; changes: object }[]).push({ record_id: "task_ffffffffffffffff", expected_version: 1, changes: { done: true } });
    const out = await runChecklistRevise({ args: a, exec: f.exec });
    assert.equal(out.ok, false);
    assert.equal(f.rows.length, 3);
  });

  it("C8 a retry after the new row landed is recognised (already), not appended twice", async () => {
    const f = fakeSheet(base());
    const a = args(f.rows, 1, 1, { done: true });
    assert.ok((await runChecklistRevise({ args: a, exec: f.exec })).ok);
    const n = f.rows.length;
    const again = await runChecklistRevise({ args: a, exec: f.exec });
    assert.ok(again.ok && again.data.already);
    assert.equal(f.rows.length, n);
  });

  it("C9 rows that cannot be read back are reported unverified; a wrong header is refused", async () => {
    const f = fakeSheet(base());
    const a = args(f.rows, 1, 1, { done: true });
    f.breakReads();
    const out = await runChecklistRevise({ args: a, exec: f.exec });
    assert.ok(!out.ok && "readBackFailed" in out, JSON.stringify(out));
    const g = fakeSheet([["x", "y"], ["1", "2"]]);
    assert.equal((await runChecklistRevise({ args: a, exec: g.exec })).ok, false);
  });

  it("C10 several changes to the SAME task over time: each is one more row, the report shows only the newest, history stays in the sheet", async () => {
    const f = fakeSheet(base());
    const id = f.rows[1]![0]!;
    for (const [v, ch] of [[1, { done: true }], [2, { done: false, note: "mở lại" }], [3, { status: "void" }]] as const) {
      const out = await runChecklistRevise({ args: { spreadsheet_id: "S".repeat(30), tab: "CongViec", source_ref: `chat:v${v}`, items: [{ record_id: id, expected_version: v, changes: ch }] as never }, exec: f.exec });
      assert.ok(out.ok, JSON.stringify(out));
    }
    assert.equal(f.rows.filter((r) => r[0] === id).length, 4, "bản gốc + 3 lần đổi, không dòng nào bị sửa");
    const s = summarizeChecklist(f.rows, "2026-10-17");
    assert.equal(s.counts.void, 1);
    assert.equal(s.superseded, 3);
    assert.deepEqual(s.open.map((t) => t.title), ["B"]);
  });
});
