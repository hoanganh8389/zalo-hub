import type { DatabaseSync } from "node:sqlite";
import type { DbExecutor } from "../port.js";
import { nowIso } from "../port.js";
import { MYSQL_BASE_SCHEMA, MYSQL_READ_MODEL_VIEWS } from "./mysql-schema.js";
import {
  SQLITE_BASE_COLUMNS,
  SQLITE_BASE_SCHEMA,
  SQLITE_TENANT_COLUMNS,
  SQLITE_TENANT_INDEXES,
  SQLITE_TENANT_SCHEMA,
} from "./sqlite-schema.js";
import { mysqlTenantGuardStatements, sqliteTenantGuardSql } from "./tenant-integrity.js";
import {
  MYSQL_KNOWLEDGE_STORE,
  MYSQL_TENANT_ENTITLEMENTS,
  MYSQL_TURN_COST_DDL,
  SQLITE_KNOWLEDGE_STORE,
  SQLITE_TENANT_ENTITLEMENTS,
  SQLITE_TURN_COST_COLUMNS,
} from "./brain-core-schema.js";
import {
  MYSQL_ACCOUNT_PRESENCE,
  MYSQL_TENANT_ALERTS,
  MYSQL_TENANT_USAGE_COUNTERS,
  MYSQL_TOOL_USAGE,
  SQLITE_ACCOUNT_PRESENCE,
  SQLITE_TENANT_ALERTS,
  SQLITE_TENANT_USAGE_COUNTERS,
  SQLITE_TOOL_USAGE,
} from "./tenant-tool-metering-schema.js";
import {
  MYSQL_OWNER_AGENT_COLUMN,
  MYSQL_PROJECTION_PACKS,
  MYSQL_PROJECTION_PACKS_PRINCIPAL,
  SQLITE_PROJECTION_PACKS,
  SQLITE_PROJECTION_PACKS_PRINCIPAL,
} from "./twin-agent-axis-schema.js";
import {
  CONTACTS_IDENTITY_BACKFILL,
  MYSQL_CONTACTS_IDENTITY,
  SQLITE_CONTACTS_IDENTITY_COLUMNS,
  SQLITE_CONTACTS_IDENTITY_INDEXES,
} from "./contact-identity-schema.js";
import {
  MYSQL_DASHBOARD_TREE_INDEXES,
  SQLITE_DASHBOARD_TREE_INDEXES,
  MYSQL_SCHEDULED_JOBS_TREE,
  MYSQL_THREADS_CHANNEL,
  SQLITE_SCHEDULED_JOBS_TREE_BACKFILL,
  SQLITE_SCHEDULED_JOBS_TREE_COLUMNS,
  SQLITE_SCHEDULED_JOBS_TREE_INDEXES,
  SQLITE_THREADS_CHANNEL_BACKFILL,
  SQLITE_THREADS_CHANNEL_COLUMNS,
  SQLITE_THREADS_CHANNEL_INDEXES,
} from "./dashboard-tree-schema.js";
// [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — migration 020
import {
  MYSQL_SCHEDULED_JOBS_SITE,
  MYSQL_SCHEDULED_JOBS_WORKFLOW,
  SQLITE_SCHEDULED_JOBS_SITE_COLUMNS,
  SQLITE_SCHEDULED_JOBS_SITE_INDEXES,
  SQLITE_SCHEDULED_JOBS_WORKFLOW_COLUMNS,
  SQLITE_SCHEDULED_JOBS_ANOMALY_COLUMN,
  MYSQL_SCHEDULED_JOBS_ANOMALY,
} from "./site-job-origin-schema.js";
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9/B13 — migration 038
import { MYSQL_CHANNEL_HOOK, MYSQL_CHANNEL_ROUTE_RELAY, SQLITE_CHANNEL_HOOK } from "./channel-hook-schema.js";
// [2026-10-14 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B16 — migration 039
import { MYSQL_CHANNEL_TRACE, SQLITE_CHANNEL_TRACE } from "./channel-trace-schema.js";
import { MYSQL_PHOTO_VIDEO_JOBS, SQLITE_PHOTO_VIDEO_JOBS } from "./photo-video-schema.js"; // [2026-10-14 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3 — migration 040
import { MYSQL_COMPOSIO_USER_SCOPE, SQLITE_COMPOSIO_USER_SCOPE_AFTER, SQLITE_COMPOSIO_USER_SCOPE_COLUMNS } from "./composio-user-scope-schema.js"; // [2026-10-16 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — migration 049
import { CELL_SHEET_BINDING_TABLES, MYSQL_CELL_SHEET_BINDINGS, SQLITE_CELL_SHEET_BINDINGS } from "./cell-sheet-bindings-schema.js"; // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — migration 054
import { ASSISTANT_JOB_TABLES, MYSQL_ASSISTANT_JOBS, SQLITE_ASSISTANT_JOBS } from "./assistant-jobs-schema.js"; // [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J1 — migration 053
import { MYSQL_USER_WORKSPACES, SQLITE_USER_WORKSPACES } from "./user-workspace-schema.js"; // [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5 — migration 050
import { MYSQL_COMPOSIO_POST_POLICY, SQLITE_COMPOSIO_POST_POLICY } from "./composio-post-policy-schema.js"; // PHASE-0.116 S116-L6 — migration 051
import { MYSQL_OUTREACH, MYSQL_OUTREACH_PHONE, OUTREACH_TABLES, SQLITE_OUTREACH, SQLITE_OUTREACH_PHONE_COLUMNS, SQLITE_OUTREACH_PHONE_INDEX } from "./outreach-schema.js"; // [2026-10-17 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B4 — migration 052
import { MYSQL_COMPOSIO_REPORT, SQLITE_COMPOSIO_REPORT } from "./composio-report-schema.js"; // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R1 — migration 047
import { MYSQL_COMPOSIO_YIELD, SQLITE_COMPOSIO_YIELD } from "./composio-yield-schema.js"; // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19 — migration 045
import { MYSQL_COMPOSIO_COMMENTS, SQLITE_COMPOSIO_COMMENTS } from "./composio-comments-schema.js"; // [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B13 — migration 044
import { MYSQL_COMPOSIO_AUTO, SQLITE_COMPOSIO_AUTO } from "./composio-auto-schema.js"; // [2026-10-15 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B1 — migration 043
import { COMPOSIO_TABLES, MYSQL_COMPOSIO, SQLITE_COMPOSIO } from "./composio-schema.js"; // [2026-10-15 02:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B2 — migration 042
import { ACTIVITY_LEDGER_COLUMNS_SQLITE, MYSQL_ACTIVITY_DAY_SENT, MYSQL_JOB_OUTCOMES, MYSQL_LEDGER_OWNER_USER_REF, MYSQL_LEDGER_SUBJECT_REF, MYSQL_TOKEN_LEDGER_ACTIVITY, SQLITE_ACTIVITY_DAY_SENT, SQLITE_LEDGER_OWNER_USER_REF_INDEX, SQLITE_LEDGER_SUBJECT_REF_INDEX, SQLITE_JOB_OUTCOMES, SQLITE_TOKEN_LEDGER_ACTIVITY_INDEX } from "./token-ledger-activity-schema.js"; // [2026-10-15 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1 — migration 043 · [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — + migration 060
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — migration 021
import { MYSQL_OWNER_CLAIMS, MYSQL_OWNER_CLAIMS_GREETING, SQLITE_OWNER_CLAIMS } from "./owner-claim-schema.js";
// [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B3 — migration 023
import { MYSQL_SCENARIO_MATCH_LOG, SQLITE_SCENARIO_MATCH_LOG } from "./scenario-log-schema.js";
// [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-1 — migration 024
import { MYSQL_MEMORIES_PENDING_PUSH, MYSQL_MEMORY_SUMMARIES, SQLITE_MEMORIES_PENDING_PUSH, SQLITE_MEMORY_SUMMARIES } from "./memory-ladder-schema.js";
// [2026-10-09 03:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5 — migration 025
import { MYSQL_CONSULT_PROPOSALS, MYSQL_CONSULT_TRACES, SQLITE_CONSULT_PROPOSALS, SQLITE_CONSULT_TRACES } from "./consult-trace-schema.js";
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — migration 027
import { MYSQL_DEEP_ANALYSIS_JOBS, SQLITE_DEEP_ANALYSIS_JOBS } from "./deep-analysis-jobs-schema.js"; // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27
import { MYSQL_HARNESS_030_EVENTS, MYSQL_HARNESS_030_JOBS, MYSQL_HARNESS_EVENTS, MYSQL_HARNESS_JOBS, SQLITE_HARNESS_030_COLUMNS, SQLITE_HARNESS_JOBS } from "./harness-schema.js";
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — migration 031
import { MYSQL_SCHEDULED_JOBS_SKILL, MYSQL_SKILL_PLANS, SQLITE_SCHEDULED_JOBS_SKILL_COLUMN, SQLITE_SKILL_PLANS } from "./skill-plan-schema.js";
// [2026-10-13 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B5/B6 — migration 034 sổ cái token
import { MYSQL_TOKEN_LEDGER, SQLITE_TOKEN_LEDGER, TOKEN_LEDGER_TABLES } from "./token-ledger-schema.js";
import { MYSQL_PROVIDER_RECONCILE, PROVIDER_RECONCILE_TABLES, SQLITE_PROVIDER_RECONCILE } from "./provider-reconcile-schema.js"; // [2026-10-13 06:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33
import { MYSQL_GATEWAY_TASKS, SQLITE_GATEWAY_TASKS } from "./gateway-tasks-schema.js";
import { MEETING_TABLES, MYSQL_MEETING, SQLITE_MEETING } from "./meeting-schema.js"; // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — migration 056 // [2026-10-13 06:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56
import { DOC_READS_TABLES, MYSQL_DOC_READS, SQLITE_DOC_READS } from "./doc-reads-schema.js"; // [2026-10-25 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8/B31 — migration 061
import { GURU_DAY_COUNTERS_TABLES, MYSQL_GURU_DAY_COUNTERS, SQLITE_GURU_DAY_COUNTERS } from "./guru-day-counters-schema.js"; // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — migration 062
import { BROADCAST_TABLES, MYSQL_BROADCAST, SQLITE_BROADCAST, SQLITE_SCHEDULED_JOBS_BROADCAST_COLUMN } from "./broadcast-schema.js"; // [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — migration 063
import { MYSQL_FB_PERSONAL, SQLITE_FB_PERSONAL_COLUMNS, SQLITE_FB_PERSONAL_INDEX } from "./fb-personal-schema.js";
import { MYSQL_CAKE_TARGETS, SQLITE_CAKE_TARGETS_COLUMN } from "./cake-targets-schema.js"; // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-6 — migration 066 // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z1 — migration 064
import { FB_INBOUND_SEEN_TABLES, MYSQL_FB_INBOUND_SEEN, SQLITE_FB_INBOUND_SEEN } from "./fb-inbound-seen-schema.js"; // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5 — migration 065

/**
 * Danh sách migration, chạy theo thứ tự, ghi vào `schema_migrations` để mỗi
 * bước chỉ chạy một lần. Hai driver có hai thân riêng vì DDL khác nhau
 * (AUTOINCREMENT/AUTO_INCREMENT, ALTER ADD COLUMN IF NOT EXISTS không có ở
 * MySQL 8…), nhưng CÙNG tên bước để dry-run di trú đối chiếu được.
 *
 * SQLite chạy ĐỒNG BỘ ngay lúc mở (cùng connection) - nhờ vậy `getDb()` dùng
 * được không cần `await` ở test/CLI; MySQL chạy async ở `initDatabase()`.
 */
export type MigrationStep = {
  name: string;
  sqlite: (raw: DatabaseSync) => void;
  mysql: (x: DbExecutor) => Promise<void>;
};

function addColumnIfMissing(raw: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = raw.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export const MIGRATIONS: MigrationStep[] = [
  {
    name: "001_base",
    sqlite: (raw) => {
      raw.exec(SQLITE_BASE_SCHEMA);
      for (const [t, c, d] of SQLITE_BASE_COLUMNS) addColumnIfMissing(raw, t, c, d);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_BASE_SCHEMA);
    },
  },
  {
    name: "002_tenant",
    sqlite: (raw) => {
      raw.exec(SQLITE_TENANT_SCHEMA);
      for (const [t, c, d] of SQLITE_TENANT_COLUMNS) addColumnIfMissing(raw, t, c, d);
      raw.exec(SQLITE_TENANT_INDEXES);
    },
    // MySQL: 001_base đã gồm sẵn mọi bảng/cột tenant - bước này chỉ để cùng tên
    mysql: async () => {},
  },
  {
    name: "003_read_model_views",
    // SQLite không có Network-admin đọc read-only - không cần view
    sqlite: () => {},
    mysql: async (x) => {
      await x.exec(MYSQL_READ_MODEL_VIEWS);
    },
  },
  {
    // Cô lập tenant ở tầng DB (I1-I3, xem tenant-integrity.ts) + nguồn/ID Zalo của
    // tin để đối soát với CRM và ghi được tin nhân viên gõ tay vào lịch sử tenant.
    name: "004_tenant_integrity",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "messages", "origin", "TEXT");
      addColumnIfMissing(raw, "messages", "external_id", "TEXT");
      raw.exec(
        "CREATE INDEX IF NOT EXISTS idx_messages_external ON messages (tenant_id, account_id, external_id);" +
          sqliteTenantGuardSql(),
      );
    },
    mysql: async (x) => {
      await x.exec(
        "ALTER TABLE messages ADD COLUMN origin VARCHAR(16) NULL, ADD COLUMN external_id VARCHAR(64) NULL, ADD KEY idx_messages_external (tenant_id, account_id, external_id);",
      );
      await x.exec(mysqlTenantGuardStatements().join("\n"));
    },
  },
  {
    // Một Zalo uid chỉ thuộc MỘT account trong cell (kể cả khác tenant) - DB chốt người thắng khi
    // hai QR cùng uid chạy đồng thời. uid rỗng (chưa đăng nhập/đã bị đá) không tham gia.
    name: "005_zalo_uid_unique",
    sqlite: (raw) => {
      // DB cũ có thể còn trùng (trước khi có ràng buộc): giữ account đang connected, rồi mới nhất; xoá uid của phần còn lại
      raw.exec(`UPDATE accounts SET zalo_uid = '' WHERE zalo_uid <> '' AND id <> (
          SELECT a2.id FROM accounts a2 WHERE a2.zalo_uid = accounts.zalo_uid
          ORDER BY (a2.status = 'connected') DESC, a2.created_at DESC, a2.id DESC LIMIT 1)`);
      raw.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_accounts_zalo_uid ON accounts (zalo_uid) WHERE zalo_uid <> '';");
    },
    // MySQL/MariaDB không có index một phần: cột sinh NULL khi uid rỗng, UNIQUE bỏ qua NULL.
    // Không tự dọn trùng ở đây (UPDATE tự tham chiếu bị cấm) - script di trú chặn nguồn trùng bằng audit.
    mysql: async (x) => {
      await x.exec(
        "ALTER TABLE accounts ADD COLUMN zalo_uid_key VARCHAR(64) GENERATED ALWAYS AS (NULLIF(zalo_uid, '')) VIRTUAL, ADD UNIQUE KEY uq_accounts_zalo_uid (zalo_uid_key);",
      );
    },
  },
  {
    // D-ZA-2 (doc 22 §4): "last update" của cấu hình tách hai mốc - lúc SỬA ở Bot Studio (nguồn, do site báo)
    // và lúc cell ĐỐI SOÁT gần nhất (kể cả khi không có gì mới). config_applied_at (001) = lúc cell áp version.
    name: "006_tenant_config_reconcile",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "tenants", "config_source_updated_at", "TEXT");
      addColumnIfMissing(raw, "tenants", "config_checked_at", "TEXT");
    },
    mysql: async (x) => {
      await x.exec("ALTER TABLE tenants ADD COLUMN config_source_updated_at VARCHAR(32) NULL, ADD COLUMN config_checked_at VARCHAR(32) NULL;");
    },
  },
  {
    // PHASE-0.81 A2.1 - snapshot quyền thương mại theo key (C-1), xem brain-core-schema.ts
    name: "007_tenant_entitlements",
    sqlite: (raw) => raw.exec(SQLITE_TENANT_ENTITLEMENTS),
    mysql: async (x) => {
      await x.exec(MYSQL_TENANT_ENTITLEMENTS);
    },
  },
  {
    // PHASE-0.81 A3.2 + A4.1 - chi phí thật của lượt/step + trace C-7 (agent_turns.meta)
    name: "008_turn_cost_meta",
    sqlite: (raw) => {
      for (const [t, c, d] of SQLITE_TURN_COST_COLUMNS) addColumnIfMissing(raw, t, c, d);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_TURN_COST_DDL);
    },
  },
  {
    // PHASE-0.81 A6.1 - notebook của Guru lưu tại cell (C-4, D-S81-2)
    name: "009_knowledge_store",
    sqlite: (raw) => raw.exec(SQLITE_KNOWLEDGE_STORE),
    mysql: async (x) => {
      await x.exec(MYSQL_KNOWLEDGE_STORE);
    },
  },
  {
    // PHASE-0.85 §Z5 - lịch sử kết nối từng số, dùng tính uptime (S85-A8)
    name: "010_account_presence",
    sqlite: (raw) => raw.exec(SQLITE_ACCOUNT_PRESENCE),
    mysql: async (x) => {
      await x.exec(MYSQL_ACCOUNT_PRESENCE);
    },
  },
  {
    // PHASE-0.85 §Z3 - bộ đếm bền theo ngày/tool + chi tiêu bền qua restart (S85-A4)
    name: "011_tenant_usage_counters",
    sqlite: (raw) => raw.exec(SQLITE_TENANT_USAGE_COUNTERS),
    mysql: async (x) => {
      await x.exec(MYSQL_TENANT_USAGE_COUNTERS);
    },
  },
  {
    // PHASE-0.85 §Z4 - sổ vận hành theo lượt/tool, 1 dòng/lời gọi nhà cung cấp (S85-A5, C85-2)
    name: "012_tool_usage",
    sqlite: (raw) => raw.exec(SQLITE_TOOL_USAGE),
    mysql: async (x) => {
      await x.exec(MYSQL_TOOL_USAGE);
    },
  },
  {
    // PHASE-0.85 §Z6 - cảnh báo vận hành phần cell (S85-A9, C85-6)
    name: "013_tenant_alerts",
    sqlite: (raw) => raw.exec(SQLITE_TENANT_ALERTS),
    mysql: async (x) => {
      await x.exec(MYSQL_TENANT_ALERTS);
    },
  },
  {
    // PHASE-0.87 BC-2/BC-3 - bundle owner_agent trên account + kho gói chiếu (projection-pack@1)
    name: "014_twin_agent_axis",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "accounts", "owner_agent_json", "TEXT");
      raw.exec(SQLITE_PROJECTION_PACKS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_OWNER_AGENT_COLUMN);
      await x.exec(MYSQL_PROJECTION_PACKS);
    },
  },
  {
    // PHASE-0.87 W2-9 - kho gói khoá thêm user_hash: chủ + từng nhân sự của một số giữ gói riêng (projection-pack@1.2.0)
    name: "015_projection_packs_principal",
    sqlite: (raw) => raw.exec(SQLITE_PROJECTION_PACKS_PRINCIPAL),
    mysql: async (x) => {
      for (const sql of MYSQL_PROJECTION_PACKS_PRINCIPAL) await x.exec(sql);
    },
  },
  {
    // PHASE-0.90 S90-Z1 (R-CONTACT-ID) - contacts = trục định danh: (tenant, platform, channel_ref, platform_uid) + person_id
    name: "016_contacts_identity",
    sqlite: (raw) => {
      for (const [col, def] of SQLITE_CONTACTS_IDENTITY_COLUMNS) addColumnIfMissing(raw, "contacts", col, def);
      raw.exec(CONTACTS_IDENTITY_BACKFILL);
      raw.exec(SQLITE_CONTACTS_IDENTITY_INDEXES);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_CONTACTS_IDENTITY) await x.exec(sql);
    },
  },
  {
    // PHASE-0.91 R-CLIENT-TREE (doc 81 SS-A1) - threads mang kênh (platform, channel_ref) + vai/kết quả lượt cuối
    name: "017_threads_channel",
    sqlite: (raw) => {
      for (const [col, def] of SQLITE_THREADS_CHANNEL_COLUMNS) addColumnIfMissing(raw, "threads", col, def);
      for (const sql of SQLITE_THREADS_CHANNEL_BACKFILL) raw.exec(sql);
      raw.exec(SQLITE_THREADS_CHANNEL_INDEXES);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_THREADS_CHANNEL) await x.exec(sql);
    },
  },
  {
    // PHASE-0.91 R-CLIENT-TREE (doc 61 SP-A1) - scheduled_jobs mang kênh + kênh đích (lịch đăng bài cho fanpage)
    name: "018_scheduled_jobs_tree",
    sqlite: (raw) => {
      for (const [col, def] of SQLITE_SCHEDULED_JOBS_TREE_COLUMNS) addColumnIfMissing(raw, "scheduled_jobs", col, def);
      for (const sql of SQLITE_SCHEDULED_JOBS_TREE_BACKFILL) raw.exec(sql);
      raw.exec(SQLITE_SCHEDULED_JOBS_TREE_INDEXES);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_SCHEDULED_JOBS_TREE) await x.exec(sql);
    },
  },
  {
    // PHASE-0.91 SS-E2/SP-E1 - chỉ mục thiếu do bench-dashboard-tree.ts tìm ra (tổng quan + "Cần chú ý"/"Cần xử lý")
    name: "019_dashboard_tree_indexes",
    sqlite: (raw) => raw.exec(SQLITE_DASHBOARD_TREE_INDEXES),
    mysql: async (x) => {
      for (const sql of MYSQL_DASHBOARD_TREE_INDEXES) await x.exec(sql);
    },
  },
  {
    // [2026-10-06 10:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-11 — lịch site đẩy lên cell (job_upsert): origin + site_event_id + site_rev
    name: "020_scheduled_jobs_site_origin",
    sqlite: (raw) => {
      for (const [col, def] of SQLITE_SCHEDULED_JOBS_SITE_COLUMNS) addColumnIfMissing(raw, "scheduled_jobs", col, def);
      raw.exec(SQLITE_SCHEDULED_JOBS_SITE_INDEXES);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_SCHEDULED_JOBS_SITE) await x.exec(sql);
    },
  },
  {
    // [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — owner-uid-claim@1: mã BIZ ###### một lần, sống sót qua restart
    name: "021_owner_claims",
    sqlite: (raw) => {
      raw.exec(SQLITE_OWNER_CLAIMS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_OWNER_CLAIMS);
    },
  },
  {
    // [2026-10-07 04:05 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — "Theo client" counts today's messages per tenant (range on
    // created_at + GROUP BY tenant_id); without this index that query scans the whole messages table on every overview refresh.
    name: "022_messages_created_index",
    sqlite: (raw) => {
      raw.exec("CREATE INDEX IF NOT EXISTS idx_messages_created ON messages (created_at, tenant_id);");
    },
    mysql: async (x) => {
      await x.exec("ALTER TABLE messages ADD KEY idx_messages_created (created_at, tenant_id);");
    },
  },
  {
    // [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B3 — nhật ký nhận diện kịch bản (câu cắt 60 + che, 7 ngày, ≤ 500/số)
    name: "023_scenario_match_log",
    sqlite: (raw) => {
      raw.exec(SQLITE_SCENARIO_MATCH_LOG);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_SCENARIO_MATCH_LOG);
    },
  },
  {
    // [2026-10-08 12:03 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-1 — thang tóm tắt theo tầng (doc 20 D94-30) + memories.pending_push (D94-35)
    name: "024_memory_ladder",
    sqlite: (raw) => {
      raw.exec(SQLITE_MEMORY_SUMMARIES);
      const cols = (raw.prepare("PRAGMA table_info(memories)").all() as { name: string }[]).map((c) => c.name);
      if (!cols.includes("pending_push")) raw.exec(SQLITE_MEMORIES_PENDING_PUSH);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_MEMORY_SUMMARIES);
      await x.exec(MYSQL_MEMORIES_PENDING_PUSH);
    },
  },
  {
    // [2026-10-09 03:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G5/G8b — vết tư vấn (doc 25 §3, working memory 30 ngày) + đề xuất đã gửi site
    name: "025_consult_traces",
    sqlite: (raw) => {
      raw.exec(SQLITE_CONSULT_TRACES);
      raw.exec(SQLITE_CONSULT_PROPOSALS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_CONSULT_TRACES);
      await x.exec(MYSQL_CONSULT_PROPOSALS);
    },
  },
  {
    // [2026-10-09 08:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W2 — dòng neo workflow của site trên đồng hồ cell: workflow_id + publish_scenario (D95-21)
    name: "026_scheduled_jobs_workflow",
    sqlite: (raw) => {
      for (const [col, def] of SQLITE_SCHEDULED_JOBS_WORKFLOW_COLUMNS) addColumnIfMissing(raw, "scheduled_jobs", col, def);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_SCHEDULED_JOBS_WORKFLOW) await x.exec(sql);
    },
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6 — sổ việc harness + từng lần gọi tool (doc 70 §3 L2), không args/nội dung
    name: "027_harness_jobs",
    sqlite: (raw) => {
      raw.exec(SQLITE_HARNESS_JOBS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_HARNESS_JOBS);
      await x.exec(MYSQL_HARNESS_EVENTS);
    },
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — owner-uid-claim@1.1.0: câu chào site soạn (vai + quyền), cell nói lúc nhận mã
    name: "028_owner_claims_greeting",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "owner_claims", "greeting", "TEXT NOT NULL DEFAULT ''");
    },
    mysql: async (x) => {
      await x.exec(MYSQL_OWNER_CLAIMS_GREETING);
    },
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B4 — on_anomaly của dòng neo workflow (automation-scenario 1.7.0, doc 50 §1)
    name: "029_scheduled_jobs_on_anomaly",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "scheduled_jobs", SQLITE_SCHEDULED_JOBS_ANOMALY_COLUMN[0], SQLITE_SCHEDULED_JOBS_ANOMALY_COLUMN[1]);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_SCHEDULED_JOBS_ANOMALY);
    },
  },
  {
    // [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B23/B24/B28 — nguồn gốc việc harness + token theo việc/bước (doc 95 O2, O3, O9)
    name: "030_harness_origin_tokens",
    sqlite: (raw) => {
      for (const [t, c, d] of SQLITE_HARNESS_030_COLUMNS) addColumnIfMissing(raw, t, c, d);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_HARNESS_030_JOBS);
      await x.exec(MYSQL_HARNESS_030_EVENTS);
    },
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9 — kế hoạch dịch từ lời dặn skill (bộ đệm dẫn xuất, doc 102 §6.9)
    name: "031_skill_plans",
    sqlite: (raw) => {
      raw.exec(SQLITE_SKILL_PLANS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_SKILL_PLANS);
    },
  },
  {
    // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill: cột skill_name của scheduled_jobs (doc 102 §6.5)
    name: "032_scheduled_jobs_skill",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "scheduled_jobs", SQLITE_SCHEDULED_JOBS_SKILL_COLUMN[0], SQLITE_SCHEDULED_JOBS_SKILL_COLUMN[1]);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_SCHEDULED_JOBS_SKILL);
    },
  },
  {
    // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — sổ việc MPR deep research (da_…) trên cell (doc 70 §3.1d), chỉ số đếm
    name: "033_deep_analysis_jobs",
    sqlite: (raw) => {
      raw.exec(SQLITE_DEEP_ANALYSIS_JOBS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_DEEP_ANALYSIS_JOBS);
    },
  },
  {
    // [2026-10-13 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B5/B6/B8/B11/B12/B14 — sổ cái token (R-TOKEN-LEDGER-CELL): mốc chính sách, sổ, đầu sổ tenant / account, chốt ngày
    name: "034_token_ledger",
    sqlite: (raw) => {
      raw.exec(SQLITE_TOKEN_LEDGER);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_TOKEN_LEDGER) await x.exec(sql);
    },
  },
  {
    // [2026-10-13 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B41 — `token_ledger.surface` VARCHAR(24) → VARCHAR(96): `gateway:<caller>` dài tới 72 ký tự (034 đã chạy
    // production nên KHÔNG sửa 034). MODIFY idempotent; SQLite TEXT không giới hạn ⇒ không làm gì. Băm hàng dùng chuỗi, không phụ thuộc độ rộng cột.
    name: "035_token_ledger_surface_wide",
    sqlite: () => undefined,
    mysql: async (x) => {
      await x.exec("ALTER TABLE token_ledger MODIFY surface VARCHAR(96) NOT NULL");
    },
  },
  {
    // [2026-10-13 06:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — đối soát nhà cung cấp: provider_key_snapshots + provider_reconcile (chỉ ghi thêm)
    name: "036_provider_reconcile",
    sqlite: (raw) => {
      raw.exec(SQLITE_PROVIDER_RECONCILE);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_PROVIDER_RECONCILE) await x.exec(sql);
    },
  },
  {
    // [2026-10-13 06:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56 — gateway_tasks: tác vụ bất đồng bộ video · PiAPI của cổng LLM (chủ sở hữu, đã tính tiền chưa, idempotency)
    name: "037_gateway_tasks",
    sqlite: (raw) => {
      raw.exec(SQLITE_GATEWAY_TASKS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_GATEWAY_TASKS);
    },
  },
  {
    // [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9/B13 — kênh chăm sóc Meta gọi thẳng cell: app (route) + page (connection), bí mật mã hoá
    name: "038_channel_hook",
    sqlite: (raw) => {
      raw.exec(SQLITE_CHANNEL_HOOK);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_CHANNEL_HOOK) await x.exec(sql);
    },
  },
  {
    // [2026-10-14 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B16 — vết theo lượt của kênh chăm sóc: mili-giây từng chặng + kết quả + khách đã che (không nội dung)
    name: "039_channel_turn_trace",
    sqlite: (raw) => {
      raw.exec(SQLITE_CHANNEL_TRACE);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_CHANNEL_TRACE) await x.exec(sql);
    },
  },
  {
    // [2026-10-14 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3 — sổ việc "video từ ảnh Zalo" (MoneyPrinter): dòng queued ghi trước mọi lời gọi mạng, không nội dung ảnh, không UID
    name: "040_photo_video_jobs",
    sqlite: (raw) => {
      raw.exec(SQLITE_PHOTO_VIDEO_JOBS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_PHOTO_VIDEO_JOBS);
    },
  },
  {
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L27 — route của app Meta mang URL trả bình luận về site (cell chỉ đọc tin nhắn; feed không bị rơi)
    name: "041_channel_route_relay",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "channel_routes", "relay_url", "TEXT NOT NULL DEFAULT ''");
    },
    mysql: async (x) => {
      await x.exec(MYSQL_CHANNEL_ROUTE_RELAY);
    },
  },
  {
    // [2026-10-15 02:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B2 — Composio: kết nối (không token), page đã chọn, việc ghi chờ duyệt + kết quả
    name: "042_composio",
    sqlite: (raw) => {
      raw.exec(SQLITE_COMPOSIO);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO) await x.exec(sql);
    },
  },
  {
    // [2026-10-15 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B1 — Composio auto-reply (plan B): delivery of a page connection, poll cursor + status, the customer message a draft answers
    name: "043_composio_auto",
    sqlite: (raw) => {
      for (const c of SQLITE_COMPOSIO_AUTO) addColumnIfMissing(raw, c.table, c.col, c.def);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO_AUTO) await x.exec(sql);
    },
  },
  {
    // [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B13 — Composio: mốc đọc bình luận Fanpage
    name: "044_composio_comments",
    sqlite: (raw) => {
      for (const c of SQLITE_COMPOSIO_COMMENTS) addColumnIfMissing(raw, c.table, c.col, c.def);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO_COMMENTS) await x.exec(sql);
    },
  },
  {
    // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19 — Composio: thời gian nhường người theo từng page (admin client tự đổi)
    name: "045_composio_yield",
    sqlite: (raw) => {
      for (const c of SQLITE_COMPOSIO_YIELD) addColumnIfMissing(raw, c.table, c.col, c.def);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO_YIELD) await x.exec(sql);
    },
  },
  {
    // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R1 — Composio: giờ + bật/tắt báo cáo Fanpage hằng ngày của từng tenant
    name: "047_composio_report",
    sqlite: (raw) => {
      raw.exec(SQLITE_COMPOSIO_REPORT);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO_REPORT) await x.exec(sql);
    },
  },
  {
    // [2026-10-15 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B1 — bốn cột đo hoạt động trên token_ledger (thread_kind · event_kind · activity_class · activity_code), NULL được, hàng cũ không đổi
    name: "043_token_ledger_activity",
    sqlite: (raw) => {
      for (const [col, def] of ACTIVITY_LEDGER_COLUMNS_SQLITE) addColumnIfMissing(raw, "token_ledger", col, def);
      raw.exec(SQLITE_TOKEN_LEDGER_ACTIVITY_INDEX);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_TOKEN_LEDGER_ACTIVITY);
    },
  },
  {
    // [2026-10-15 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — activity_day_sent: nhớ băm gói activity-day@1 đã gửi (không phải sổ)
    name: "044_activity_day_sent",
    sqlite: (raw) => {
      raw.exec(SQLITE_ACTIVITY_DAY_SENT);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_ACTIVITY_DAY_SENT);
    },
  },
  {
    // [2026-10-15 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B9 — job_outcomes: bảng phái sinh, một dòng mỗi VIỆC (kết quả · điểm · token của lượt, token chỉ ở cell)
    name: "046_job_outcomes",
    sqlite: (raw) => {
      raw.exec(SQLITE_JOB_OUTCOMES);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_JOB_OUTCOMES) await x.exec(sql);
    },
  },
  {
    // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I3 — token_ledger.owner_user_ref: chủ số (user_ref) lúc ghi; lưu lượng theo từng user
    name: "048_ledger_owner_user_ref",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "token_ledger", "owner_user_ref", "TEXT");
      raw.exec(SQLITE_LEDGER_OWNER_USER_REF_INDEX);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_LEDGER_OWNER_USER_REF);
    },
  },
  {
    // [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5 — bản chụp workspace của MỖI người: (tenant, user_ref) → gói user-workspace@1 ở rev mới nhất
    name: "050_user_workspaces",
    sqlite: (raw) => {
      raw.exec(SQLITE_USER_WORKSPACES);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_USER_WORKSPACES) await x.exec(sql);
    },
  },
  {
    // [2026-10-16 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — Composio: kết nối thuộc về MỘT người (owner_user_ref, scope, composio_user_id lưu theo hàng, mặc định một / toolkit)
    name: "049_composio_user_scope",
    sqlite: (raw) => {
      for (const c of SQLITE_COMPOSIO_USER_SCOPE_COLUMNS) addColumnIfMissing(raw, c.table, c.col, c.def);
      raw.exec(SQLITE_COMPOSIO_USER_SCOPE_AFTER);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO_USER_SCOPE) await x.exec(sql);
    },
  },
  {
    // [2026-10-17 16:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — Fanpage posts: approval switch per tenant (default: post at once)
    name: "051_composio_post_policy",
    sqlite: (raw) => {
      raw.exec(SQLITE_COMPOSIO_POST_POLICY);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_COMPOSIO_POST_POLICY) await x.exec(sql);
    },
  },
  {
    // [2026-10-17 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B4/B9 — nháp gửi thay (sổ trace) + danh bạ đồng bộ
    name: "052_outreach",
    sqlite: (raw) => {
      raw.exec(SQLITE_OUTREACH);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_OUTREACH) await x.exec(sql);
    },
  },
  {
    // [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J1 — sổ Job của cell (điều phối, chỉ tham chiếu): assistant_jobs / assistant_job_steps / assistant_job_attempts
    name: "053_assistant_jobs",
    sqlite: (raw) => {
      raw.exec(SQLITE_ASSISTANT_JOBS);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_ASSISTANT_JOBS) await x.exec(sql);
    },
  },
  {
    // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7 — sổ thu chi do CELL tạo cho một người: cầu nối tới khi site nhận liên kết vào gói workspace
    name: "054_cell_sheet_bindings",
    sqlite: (raw) => {
      raw.exec(SQLITE_CELL_SHEET_BINDINGS);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_CELL_SHEET_BINDINGS) await x.exec(sql);
    },
  },
  {
    // [2026-10-17 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 vòng 4 — số điện thoại của bạn bè trong danh bạ, LƯU ẨN (chỉ để so khớp khi tìm người nhận)
    name: "055_outreach_directory_phone",
    sqlite: (raw) => {
      for (const [t, c, d] of SQLITE_OUTREACH_PHONE_COLUMNS) addColumnIfMissing(raw, t, c, d);
      raw.exec(SQLITE_OUTREACH_PHONE_INDEX);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_OUTREACH_PHONE) await x.exec(sql);
    },
  },
  {
    // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 (doc 80 §3.3) — phiên họp đang mở trong chat của một người: gom tệp/ảnh/thoại/chữ, soạn biên bản khi kết thúc
    name: "056_meeting_sessions",
    sqlite: (raw) => {
      raw.exec(SQLITE_MEETING);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_MEETING) await x.exec(sql);
    },
  },
  {
    // [2026-10-20 12:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 (D125-14) — checkpoint của bước: `step-output@1` của lần chạy đạt gần nhất. MỘT cột, không bảng mới, không hệ trạng thái thứ hai
    name: "057_assistant_job_step_output",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "assistant_job_steps", "output_json", "TEXT");
    },
    mysql: async (x) => {
      await x.exec("ALTER TABLE assistant_job_steps ADD COLUMN output_json MEDIUMTEXT NULL");
    },
  },
  {
    // [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B1 (D127-16) — link-trace@1 của MỘT attempt: dòng attempt đã có (một dòng mỗi lần chạy, có started_at/finished_at),
    // thêm 2 cột. Không bảng mới; checkpoint `output_json` của bước bị ghi đè mỗi lần lưu nên không giữ được attempt cũ.
    name: "058_assistant_job_attempt_trace",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "assistant_job_attempts", "trace_json", "TEXT");
      addColumnIfMissing(raw, "assistant_job_attempts", "turn_id", "INTEGER");
    },
    mysql: async (x) => {
      await x.exec("ALTER TABLE assistant_job_attempts ADD COLUMN trace_json TEXT NULL, ADD COLUMN turn_id BIGINT NULL");
    },
  },
  {
    // [2026-10-21 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B11 (AC-5) — session-compact@1: XML nén của phiên TRƯỚC (≤ 1 200 ký tự) + lúc nén, trên dòng thread đã có
    name: "059_threads_session_compact",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "threads", "compact_xml", "TEXT");
      addColumnIfMissing(raw, "threads", "compact_at", "TEXT");
    },
    mysql: async (x) => {
      await x.exec("ALTER TABLE threads ADD COLUMN compact_xml TEXT NULL, ADD COLUMN compact_at VARCHAR(32) NULL");
    },
  },
  {
    // [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B23 — token_ledger.subject_ref: tệp mà lời gọi phục vụ (TL-… / file:…), NULL được, hàng cũ không đổi băm
    name: "060_token_ledger_subject_ref",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "token_ledger", "subject_ref", "TEXT");
      raw.exec(SQLITE_LEDGER_SUBJECT_REF_INDEX);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_LEDGER_SUBJECT_REF);
    },
  },
  {
    // [2026-10-25 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8/B31 — nhật ký đọc tài liệu cell_doc_reads (không lưu chữ, 90 ngày) + sự kiện nhãn cell_label_events (DR-2, 400 ngày)
    name: "061_cell_doc_reads",
    sqlite: (raw) => {
      raw.exec(SQLITE_DOC_READS);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_DOC_READS) await x.exec(sql);
    },
  },
  {
    // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1 — bộ đếm ngày theo Guru (replies, customers, praise, complaints, tool_ok, tool_err), guru_id gắn lúc ghi (doc 30 BM-5, doc 35 C-BM2). Cần ADR R-DATA-STORAGE.
    name: "062_guru_day_counters",
    sqlite: (raw) => {
      raw.exec(SQLITE_GURU_DAY_COUNTERS);
    },
    mysql: async (x) => {
      await x.exec(MYSQL_GURU_DAY_COUNTERS);
    },
  },
  {
    // [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2 — thông báo nhóm hàng loạt: scheduled_jobs.broadcast_ref + sổ lần chạy broadcast_runs (doc 21 §4)
    name: "063_broadcast",
    sqlite: (raw) => {
      addColumnIfMissing(raw, "scheduled_jobs", SQLITE_SCHEDULED_JOBS_BROADCAST_COLUMN[0], SQLITE_SCHEDULED_JOBS_BROADCAST_COLUMN[1]);
      raw.exec(SQLITE_BROADCAST);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_BROADCAST) await x.exec(sql);
    },
  },
  {
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z1 — accounts.platform / fb_uid + tenants.accepts_platforms (Facebook cá nhân). Chỉ thêm, dòng cũ = Zalo
    name: "064_fb_personal_platform",
    sqlite: (raw) => {
      for (const [t, c, d] of SQLITE_FB_PERSONAL_COLUMNS) addColumnIfMissing(raw, t, c, d);
      raw.exec(SQLITE_FB_PERSONAL_INDEX);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_FB_PERSONAL) await x.exec(sql);
    },
  },
  {
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5 — chống trùng tin Facebook vào (bridge nối lại có thể phát lại), giữ 7 ngày
    name: "065_fb_inbound_seen",
    sqlite: (raw) => {
      raw.exec(SQLITE_FB_INBOUND_SEEN);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_FB_INBOUND_SEEN) await x.exec(sql);
    },
  },
  {
    // [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-6 — tenants.delivery_targets (rỗng = chỉ WP như cũ; `cake` ⇒ phát thêm bizcity_touch@1)
    name: "066_tenant_delivery_targets",
    sqlite: (raw) => {
      addColumnIfMissing(raw, ...SQLITE_CAKE_TARGETS_COLUMN);
    },
    mysql: async (x) => {
      for (const sql of MYSQL_CAKE_TARGETS) await x.exec(sql);
    },
  },
];

const TRACK_TABLE_SQLITE = `CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`;
const TRACK_TABLE_MYSQL = `CREATE TABLE IF NOT EXISTS schema_migrations (name VARCHAR(191) PRIMARY KEY, applied_at VARCHAR(32) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

/** Chạy migration SQLite đồng bộ - gọi trong `onOpen` của driver */
export function runSqliteMigrations(raw: DatabaseSync): string[] {
  raw.exec(TRACK_TABLE_SQLITE);
  const done = new Set(
    (raw.prepare("SELECT name FROM schema_migrations").all() as { name: string }[]).map((r) => r.name),
  );
  const ran: string[] = [];
  for (const step of MIGRATIONS) {
    if (done.has(step.name)) continue;
    step.sqlite(raw);
    raw.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(step.name, nowIso());
    ran.push(step.name);
  }
  return ran;
}

/**
 * CSDL của cell phải là CSDL RIÊNG (15 §3.2): không được chạm WP hay app khác. Cài lần đầu
 * (chưa có `schema_migrations`) mà CSDL đã có bảng nào ⇒ từ chối - trùng tên (`accounts`,
 * `messages`, `contacts`…) với bảng của app khác thì `CREATE TABLE IF NOT EXISTS` bỏ qua
 * im lặng rồi các ALTER phía sau làm hỏng bảng của người khác. Không có công tắc bỏ qua:
 * muốn dùng máy chủ này thì tạo CSDL mới rỗng.
 */
export async function assertDedicatedDatabase(x: DbExecutor): Promise<void> {
  const rows = await x.all<{ name: string }>(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name",
  );
  const names = rows.map((r) => r.name);
  if (names.length === 0 || names.includes("schema_migrations")) return; // rỗng, hoặc đã là CSDL của cell
  const mau = names.slice(0, 8).join(", ");
  throw new Error(
    `CSDL đích không rỗng và không phải CSDL của zalo-hub (${names.length} bảng: ${mau}${names.length > 8 ? ", …" : ""}). ` +
      "Tạo CSDL riêng rỗng cho cell - không cài lên CSDL của WP hay ứng dụng khác.",
  );
}

/** Chạy migration MySQL - gọi ở `initDatabase()` */
export async function runMysqlMigrations(x: DbExecutor): Promise<string[]> {
  await assertDedicatedDatabase(x);
  await x.exec(TRACK_TABLE_MYSQL);
  const done = new Set((await x.all<{ name: string }>("SELECT name FROM schema_migrations")).map((r) => r.name));
  const ran: string[] = [];
  for (const step of MIGRATIONS) {
    if (done.has(step.name)) continue;
    await step.mysql(x);
    await x.run("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", [step.name, nowIso()]);
    ran.push(step.name);
  }
  return ran;
}

/** Tên các bảng dữ liệu (không kể schema_migrations) - dùng cho di trú/đếm */
export const DATA_TABLES = [
  "messages",
  "threads",
  "contacts",
  "runtime_settings",
  "agents",
  "accounts",
  "memories",
  "dashboard_sessions",
  "image_descriptions",
  "agent_turns",
  "agent_steps",
  "scheduled_jobs",
  "scheduled_job_runs",
  "proactive_send_counters",
  "flood_kick_log",
  "tenants",
  "outbox",
  "outbound_idempotency",
  "account_settings",
  "batch_journal",
  "audit_log",
  "tenant_entitlements",
  "knowledge_bindings",
  "knowledge_notebooks",
  "knowledge_chunks",
  "account_presence",
  "tenant_usage_counters",
  "tenant_spend",
  "tool_usage",
  "tenant_alerts",
  "projection_packs",
  "owner_claims", // [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23
  "harness_jobs", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6
  "harness_events", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B6
  "skill_plans", // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B9
  "deep_analysis_jobs", // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27
  ...TOKEN_LEDGER_TABLES, // [2026-10-13 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6
  ...PROVIDER_RECONCILE_TABLES, // [2026-10-13 06:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33
  "gateway_tasks", // [2026-10-13 06:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B55/B56
  "channel_routes", // [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9
  "channel_turn_trace", // [2026-10-14 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B16
  "channel_connections", // [2026-10-14 08:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B9
  "photo_video_jobs", // [2026-10-14 09:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B3
  ...COMPOSIO_TABLES, // [2026-10-15 02:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B2
  "activity_day_sent", // [2026-10-15 04:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5
  "job_outcomes", // [2026-10-15 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B9
  "composio_report", // [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R1
  "user_workspaces", // [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5
  "composio_post_policy", // [2026-10-17 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6
  ...OUTREACH_TABLES, // [2026-10-17 10:40 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B4
  ...CELL_SHEET_BINDING_TABLES, // [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7
  ...ASSISTANT_JOB_TABLES, // [2026-10-17 12:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J1
  ...MEETING_TABLES, // [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3
  ...DOC_READS_TABLES, // [2026-10-25 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B8/B31
  ...GURU_DAY_COUNTERS_TABLES, // [2026-10-27 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 S144-CELL1
  ...BROADCAST_TABLES, // [2026-10-28 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B2
  ...FB_INBOUND_SEEN_TABLES, // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5
] as const;
