/**
 * Đọc job cho DASHBOARD - liệt kê THEO ACCOUNT (mọi thread), khác
 * `listJobsForThread` (scheduled-job-store.ts) vốn luôn cần cả accountId lẫn
 * threadId vì đó là phạm vi của TOOL. Dashboard cần xem GỘP mọi thread của 1
 * account, hoặc mọi account (accountId rỗng).
 */

import { getDb } from "../db/index.js";
import { mapRow, type ScheduledJob, type ScheduledJobRow } from "./scheduled-job-record.js";

/** accountId rỗng = mọi account (dashboard mặc định xem trộn, đúng pattern listThreads) */
export async function listJobsForAccount(accountId: string): Promise<ScheduledJob[]> {
  const rows = accountId
    ? await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs WHERE account_id = ? ORDER BY created_at DESC", [
        accountId,
      ])
    : await getDb().all<ScheduledJobRow>("SELECT * FROM scheduled_jobs ORDER BY created_at DESC");
  return rows.map(mapRow);
}
