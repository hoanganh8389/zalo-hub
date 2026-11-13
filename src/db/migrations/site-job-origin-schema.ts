/**
 * Bizcity Central Brain - migration 020: scheduled_jobs nhớ lịch đến từ site (PHASE-0.92 doc 71, D92-11 "cell là đồng hồ duy nhất").
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — origin 'cell' | 'site', site_event_id + site_rev của thư job_upsert;
// unique (tenant_id, site_event_id): một dòng Lịch site = đúng một job (NULL không đụng nhau ở cả SQLite lẫn MySQL)

export const SQLITE_SCHEDULED_JOBS_SITE_COLUMNS: [string, string][] = [
  ["origin", "TEXT NOT NULL DEFAULT 'cell'"],
  ["site_event_id", "INTEGER NULL"],
  ["site_rev", "INTEGER NULL"],
];

export const SQLITE_SCHEDULED_JOBS_SITE_INDEXES = `
  CREATE UNIQUE INDEX IF NOT EXISTS uq_scheduled_jobs_site_event ON scheduled_jobs (tenant_id, site_event_id);
`;

export const MYSQL_SCHEDULED_JOBS_SITE = [
  `ALTER TABLE scheduled_jobs
     ADD COLUMN origin VARCHAR(8) NOT NULL DEFAULT 'cell',
     ADD COLUMN site_event_id BIGINT NULL,
     ADD COLUMN site_rev INT NULL;`,
  "CREATE UNIQUE INDEX uq_scheduled_jobs_site_event ON scheduled_jobs (tenant_id, site_event_id);",
];

// [2026-10-09 08:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W2 — migration 026: dòng Lịch site là dòng neo của một workflow (D95-21)
// mang workflow_id + kịch bản đăng duy nhất cell được chạy khi job tới giờ (doc 80 §3.1). Không bảng mới.
export const SQLITE_SCHEDULED_JOBS_WORKFLOW_COLUMNS: [string, string][] = [
  ["workflow_id", "INTEGER NULL"],
  ["publish_scenario", "TEXT NULL"],
];

// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — migration 029: điều kiện bất thường của kịch bản theo lịch (JSON nhỏ ≤ 400 byte, site đã làm sạch). Không bảng mới.
export const SQLITE_SCHEDULED_JOBS_ANOMALY_COLUMN: [string, string] = ["on_anomaly", "TEXT NULL"];
export const MYSQL_SCHEDULED_JOBS_ANOMALY = "ALTER TABLE scheduled_jobs ADD COLUMN on_anomaly VARCHAR(400) NULL;";

export const MYSQL_SCHEDULED_JOBS_WORKFLOW = [
  `ALTER TABLE scheduled_jobs
     ADD COLUMN workflow_id BIGINT NULL,
     ADD COLUMN publish_scenario VARCHAR(80) NULL;`,
];
