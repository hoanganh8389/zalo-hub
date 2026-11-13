/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 04:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 old-file re-read — /api/entry-meta/status: READ-ONLY view of the re-read sweep for the dashboard (owner: "UI có thể giám sát").
// What it shows, per tenant: files waiting to be read again (pending), files never read (none = old files, the backfill backlog), what the last sweep queued and why the
// rest were not (duplicate / capped / off), the backfill rate and the rows queued today. Turning the backfill on / off is the tuning key ENTRY_META_BACKFILL (Cấu hình), not here.
// Behind the dashboard cookie like every /api/* route. No write, no model call, no site call (the numbers are the last sweep's, ≤ 5 minutes old); failed_total = reads that failed (retried after 1 h, ≤ 3 times).
import { Hono } from "hono";
import { entryMetaSweepStatus } from "../../brain-api/entry-meta-sweep.js";

export const entryMetaRoutes = new Hono().get("/status", (c) => {
  const s = entryMetaSweepStatus();
  return c.json({
    ...s,
    // the backlog left at this rate (old files only; pending files are read on the next sweep anyway)
    tenants: s.tenants.map((t) => ({
      ...t,
      eta_min: t.none_total !== null && s.backfill_per_sweep > 0 ? Math.ceil(t.none_total / s.backfill_per_sweep) * s.sweep_every_min : null,
    })),
    note: s.backfill_per_sweep > 0 ? "Đang đọc lại tài liệu cũ theo lô." : "Đọc lại tài liệu cũ đang TẮT (ENTRY_META_BACKFILL = 0). Bật ở Cấu hình để trợ lý tự đọc lại.",
  });
});
