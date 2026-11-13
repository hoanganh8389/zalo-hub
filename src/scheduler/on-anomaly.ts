/**
 * Bizcity Central Brain - khối `on_anomaly` của kịch bản theo lịch (automation-scenario 1.7.0, PHASE-0.101 doc 50 §1). Module LÁ (chỉ zod):
 * schema thư job_upsert, bản ghi scheduled_jobs và anomaly-watch cùng dùng, không kéo vòng lặp agent vào.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — new file.
import { z } from "zod";

export const onAnomalySchema = z.object({
  metric: z.string().regex(/^[a-z][a-z0-9_]*(.[a-z0-9_]+){1,3}$/),
  field: z.string().regex(/^[a-z0-9_.]{1,40}$/).default("net"),
  compare_to: z.enum(["previous_period", "previous_year"]).default("previous_period"),
  drop_pct: z.number().int().min(1).max(95).default(20),
  kind: z.enum(["analysis@1", "equivalence@1", "draft@1"]).default("analysis@1"),
  max_per_day: z.number().int().min(1).max(3).default(1),
});
export type OnAnomaly = z.infer<typeof onAnomalySchema>;
