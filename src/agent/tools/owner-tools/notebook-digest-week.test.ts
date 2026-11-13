// [2026-10-18 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A3-3 (Q121-26) — weekly overview of the document register, read from the pack only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DocIndexItem } from "../../../brain-core/packs/store.js";

const { formatWeeklyDocDigest, weeklyDocDigest } = await import("./notebook-digest-tool.js");

const ITEMS: DocIndexItem[] = [
  { row: "shelf", kind: "biz.contract", title: "Hợp đồng", count: 2, from: "", to: "" },
  { row: "doc", code: "TL-1", entry_id: 1, kind: "biz.contract", title: "HĐ thuê nhà", doc_date: "2026-01-01", state: "verified", key: { end_date: "2026-11-05" }, updated_at: "2026-10-15T10:00:00Z" },
  { row: "doc", code: "TL-2", entry_id: 2, kind: "biz.contract", title: "HĐ cũ", doc_date: "2025-01-01", state: "captured", key: { end_date: "2025-12-31" }, updated_at: "2026-01-01T10:00:00Z" },
  { row: "doc", code: "TL-3", entry_id: 3, kind: "common.receipt", title: "Hoá đơn", doc_date: "2026-10-16", state: "review", updated_at: "2026-10-16T10:00:00Z" },
  { row: "doc", code: "TL-4", entry_id: 4, kind: "common.document", title: "Scan lỗi", doc_date: "2026-10-17", state: "failed", updated_at: "2026-10-17T10:00:00Z" },
];

describe("notebook_digest period=week (A3-3)", () => {
  it("counts the last 7 days by kind label, lists contracts ending within 30 days, review and failed codes", () => {
    const d = weeklyDocDigest(ITEMS, "2026-10-18");
    assert.equal(d.newCount, 3);
    assert.deepEqual(d.byKind[0], { label: "Hợp đồng", count: 1 });
    assert.deepEqual(d.expiring, [{ code: "TL-1", title: "HĐ thuê nhà", end: "2026-11-05" }]);
    assert.deepEqual(d.review, ["TL-3"]);
    assert.deepEqual(d.failed, ["TL-4"]);
    const t = formatWeeklyDocDigest(d);
    assert.match(t, /3 tài liệu mới/);
    assert.match(t, /TL-1 HĐ thuê nhà - 05\/11\/2026/);
    assert.match(t, /Lưu lỗi/);
  });

  it("[2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M6: meetings of the week and open tasks (overdue first by due date); done tasks and old meetings left out", () => {
    const d = weeklyDocDigest(
      [
        { row: "doc", code: "JE-500", entry_id: 500, kind: "task.minutes", title: "Biên bản họp giao ban", doc_date: "2026-10-17", state: "captured" },
        { row: "doc", code: "JE-400", entry_id: 400, kind: "task.minutes", title: "Họp tháng trước", doc_date: "2026-09-10", state: "captured" },
        { row: "doc", code: "JE-501", entry_id: 501, kind: "task.item", title: "Nhập 200 thùng", doc_date: "2026-10-23", state: "captured", key: { status: "open", due_date: "2026-10-23", assignee: "Anh Nam" } },
        { row: "doc", code: "JE-502", entry_id: 502, kind: "task.item", title: "Gửi báo cáo", doc_date: "2026-10-01", state: "captured", key: { status: "open", due_date: "2026-10-01" } },
        { row: "doc", code: "JE-503", entry_id: 503, kind: "task.item", title: "Gọi nhà cung cấp", doc_date: "", state: "captured", key: { status: "open" } },
        { row: "doc", code: "JE-504", entry_id: 504, kind: "task.item", title: "Đã xong", doc_date: "", state: "captured", key: { status: "done" } },
      ],
      "2026-10-18",
    );
    assert.deepEqual(d.meetings.map((m) => m.code), ["JE-500"]);
    assert.deepEqual(d.openTasks.map((x) => [x.code, x.overdue]), [["JE-502", true], ["JE-501", false], ["JE-503", false]]);
    const t = formatWeeklyDocDigest(d);
    assert.ok(t.includes("Cuộc họp tuần này: JE-500 Biên bản họp giao ban (17/10/2026)."), t);
    assert.ok(t.includes("Việc chưa xong (3, 1 quá hạn): JE-502 Gửi báo cáo - hạn 01/10/2026 (quá hạn); JE-501 Nhập 200 thùng - Anh Nam - hạn 23/10/2026; JE-503 Gọi nhà cung cấp."), t);
  });

  it("empty week says so plainly", () => {
    assert.match(formatWeeklyDocDigest(weeklyDocDigest([], "2026-10-18")), /chưa có tài liệu mới/);
  });
});
