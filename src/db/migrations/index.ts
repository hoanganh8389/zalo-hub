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
] as const;
