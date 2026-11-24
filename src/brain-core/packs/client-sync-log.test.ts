/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 02:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-11 — thư Lịch (job_result / job_due) ghi theo client, tab Log của mọi số trong client đều thấy, xen theo thời gian
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { BIZCITY_CLIENT_WIDE, bizcityClientSyncLast, bizcityClientSyncLog, bizcityNoteClientSync, bizcityResetClientSyncLogForTest } from "./client-sync-log.js";

describe("client sync log (G-11)", () => {
  beforeEach(() => bizcityResetClientSyncLogForTest());

  it("dòng của cả client hiện ở log của từng số, xếp theo thời gian, lọc được theo loại", () => {
    // [2026-10-17 11:47 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — mốc thời gian TƯƠNG ĐỐI: ngày cứng 2026-10-08 khiến test tự đỏ khi nhật ký (chỉ giữ vài ngày gần nhất) cắt dòng cũ
    const base = Date.now() - 10 * 60_000;
    const t = (m: number): string => new Date(base + m * 60_000).toISOString();
    bizcityNoteClientSync(7, "acc-a", { kind: "pack_sync", ok: true, detail: {}, at: t(0) });
    bizcityNoteClientSync(7, BIZCITY_CLIENT_WIDE, { kind: "job_result", ok: true, detail: { event_type: "automation_run", status: "accepted", delivered: true }, at: t(1) });
    bizcityNoteClientSync(7, "acc-a", { kind: "tools_list", ok: true, detail: { tools: 3 }, at: t(2) });
    bizcityNoteClientSync(8, BIZCITY_CLIENT_WIDE, { kind: "job_due", ok: false, detail: { status: "refused" }, at: t(3) });

    assert.deepEqual(bizcityClientSyncLog(7, "acc-a").map((e) => e.kind), ["tools_list", "job_result", "pack_sync"], "mới nhất trước, xen dòng client");
    assert.deepEqual(bizcityClientSyncLog(7, "acc-b").map((e) => e.kind), ["job_result"], "số khác cùng client cũng thấy");
    assert.deepEqual(bizcityClientSyncLog(7, "acc-a", { kind: "job_result" }).length, 1);
    assert.equal(bizcityClientSyncLog(7, "acc-a", { kind: "job_due" }).length, 0, "client khác không lẫn");
    assert.equal(bizcityClientSyncLast(7, "acc-a").job_result, undefined, "ô 'lần cuối' của số giữ như cũ (chỉ dòng của số)");
  });
});
