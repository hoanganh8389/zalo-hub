/**
 * Bizcity Central Brain - kịch bản đăng duy nhất của một lịch agent (PHASE-0.95 S95-W14). Module nhẹ, chỉ phụ thuộc DB:
 * schedule-task-actions (bộ công cụ) gọi được mà không kéo vòng lặp agent vào (tránh vòng import TOOL_KEYS).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-09 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — file mới (tách khỏi site-workflow-job.ts).
import { getDb, nowIso } from "../db/index.js";
import type { ScheduledJob } from "./scheduled-job-record.js";

/** Lịch đặt qua chat (origin cell) mang kịch bản đăng duy nhất của nó; null = gỡ */
export async function bizcitySetJobPublishScenario(id: string, slug: string | null): Promise<void> {
  await getDb().run("UPDATE scheduled_jobs SET publish_scenario = ?, updated_at = ? WHERE id = ? AND kind = 'agent'", [slug || null, nowIso(), id]);
}

/**
 * Job này có chạy như lượt job_due không: dòng neo workflow của site (D95-21), hoặc lịch đặt qua chat có kịch bản đăng (S95-W14).
 * Lịch agent thường vẫn là lượt cô lập như cũ. THUẦN.
 */
export function bizcityIsWorkflowAnchorJob(job: Pick<ScheduledJob, "origin" | "workflowId" | "kind"> & Partial<Pick<ScheduledJob, "publishScenario" | "skillName">>): boolean {
  if (job.kind !== "agent") return false;
  return (job.origin === "site" && (job.workflowId ?? 0) > 0) || !!job.publishScenario || !!job.skillName; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — + lịch chạy skill
}

/** [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch agent đặt qua chat mang skill ghim; null = gỡ */
export async function bizcitySetJobSkill(id: string, name: string | null): Promise<void> {
  await getDb().run("UPDATE scheduled_jobs SET skill_name = ?, updated_at = ? WHERE id = ? AND kind = 'agent'", [name || null, nowIso(), id]);
}

/**
 * [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — dòng lịch của một chiến dịch thông báo nhóm (BC-…): tới giờ chạy runner
 * thông báo (broadcast-schedule.ts), KHÔNG chạy lượt agent, KHÔNG gửi payload (payload là JSON gói). THUẦN.
 */
export function bizcityIsBroadcastAnchorJob(job: Partial<Pick<ScheduledJob, "broadcastRef">>): boolean {
  return typeof job.broadcastRef === "string" && /^BC-[0-9a-f]{6,32}$/.test(job.broadcastRef);
}

/** [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — gắn mã chiến dịch cho dòng vừa tạo (createJob không biết cột này, như workflow/skill) */
export async function bizcitySetJobBroadcastRef(id: string, ref: string | null): Promise<void> {
  await getDb().run("UPDATE scheduled_jobs SET broadcast_ref = ?, updated_at = ? WHERE id = ?", [ref || null, nowIso(), id]);
}
