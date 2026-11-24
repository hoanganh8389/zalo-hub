import type { DbExecutor } from "../port.js";

/**
 * Ràng buộc cô lập tenant Ở TẦNG DB (migration `004_tenant_integrity`).
 *
 * Trước bước này `tenant_id` chỉ là một cột chép tay từ cache trong bộ nhớ
 * (`tenantIdOf`, trả `0` êm khi không biết account). Hệ quả: cache lỡ nhịp ⇒
 * dòng chat của tenant 5 được ghi với `tenant_id=0`, vô hình với export/xoá
 * theo tenant và với read model của Network-admin. Không có gì trong DB chặn.
 *
 * Bất biến được cưỡng chế (cả hai dialect):
 *   I1. Dòng của bảng theo account phải mang ĐÚNG `tenant_id` của account đó.
 *       Account chưa có dòng trong `accounts` chỉ được ghi với tenant 0
 *       (cell-local / dữ liệu cũ) - không bao giờ với tenant khác.
 *   I2. `accounts.tenant_id` bất biến sau khi đã khác 0 (đổi chủ = tạo account mới).
 *   I3. Account của tenant N chỉ dùng agent của CHÍNH tenant N: không dùng
 *       persona/khoá của cell (tenant 0) hay của tenant khác.
 *
 * `account.id` là duy nhất toàn cell (Hub sinh, D-L40) nên khoá chính giữ
 * `(account_id, …)` mà không mất cô lập; các bất biến trên là lớp bảo vệ để
 * MỘT lần cache trượt hay MỘT câu SQL quên `tenant_id` không thành rò dữ liệu.
 *
 * Cưỡng chế bằng cơ chế mà mỗi dialect làm ĐƯỢC an toàn:
 *   - SQLite: trigger (không thể thêm FK bằng ALTER).
 *   - MySQL : khoá ngoại ghép `(tenant_id, account_id) → accounts(tenant_id, id)`.
 *     KHÔNG dùng trigger MySQL: `exec()` tách câu theo `;` cuối dòng nên không
 *     nuốt được thân trigger, và tạo trigger cần SUPER khi máy chủ WP bật
 *     binlog (`log_bin_trust_function_creators=0`).
 */

/** Bảng theo account có `account_id` LUÔN là account thật - được cưỡng chế I1 */
export const TENANT_GUARDED_TABLES = [
  "messages",
  "threads",
  "contacts",
  "memories",
  "agent_turns",
  "scheduled_jobs",
  "proactive_send_counters",
  "flood_kick_log",
  "outbound_idempotency",
  "account_settings",
  "batch_journal",
] as const;

/**
 * Bảng dẫn xuất / có thể mang `account_id=''` (sự kiện cấp tenant): không cưỡng
 * chế bằng ràng buộc (tenant chép từ dòng cha, hoặc không có account) nhưng vẫn
 * được KIỂM ở `auditTenantIntegrity`. Ba bảng đầu bị xoá theo account
 * (`ACCOUNT_OWNED_TABLES`); `outbox`/`audit_log` được giữ.
 */
export const TENANT_DERIVED_TABLES = [
  "agent_steps",
  "scheduled_job_runs",
  "image_descriptions",
  "outbox",
  "audit_log",
] as const;

/** Bảng bị xoá theo account trong `deleteAccount` (không gồm outbox/audit: cần giữ sự kiện) */
export const ACCOUNT_OWNED_TABLES = [
  ...TENANT_GUARDED_TABLES,
  "agent_steps",
  "scheduled_job_runs",
  "image_descriptions",
  // PHASE-0.85 §Z5: account_presence tạo ở migration 010 (sau 004) - chưa có
  // trigger cưỡng chế I1 (bảng chưa tồn tại lúc 004 chạy), nhưng vẫn dọn theo
  // account như mọi bảng sở hữu khác.
  "account_presence",
  // PHASE-0.85 §Z4: tool_usage tạo ở migration 012 (sau 004), cùng lý do trên.
  "tool_usage",
  // PHASE-0.87 BC-3 (projection-pack@1 §7.4): gỡ số ⇒ xoá mọi gói chiếu của số đó (migration 014)
  "projection_packs",
  // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z5: gỡ nick Facebook ⇒ xoá dấu chống trùng tin của nó (migration 065)
  "fb_inbound_seen",
  "fb_threads",
] as const;

/** Điều kiện vi phạm I1: tenant của dòng ≠ tenant của account (account lạ ⇒ chỉ tenant 0 hợp lệ) */
const SAI_TENANT = "NEW.tenant_id <> COALESCE((SELECT tenant_id FROM accounts WHERE id = NEW.account_id), 0)";

/** Trigger SQLite cho I1, I2, I3 - chạy trong `runSqliteMigrations` */
export function sqliteTenantGuardSql(): string {
  const parts: string[] = [];
  for (const t of TENANT_GUARDED_TABLES) {
    const when = SAI_TENANT;
    parts.push(
      `CREATE TRIGGER IF NOT EXISTS trg_${t}_tenant_ins BEFORE INSERT ON ${t} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'tenant_mismatch:${t}'); END;`,
      `CREATE TRIGGER IF NOT EXISTS trg_${t}_tenant_upd BEFORE UPDATE OF tenant_id, account_id ON ${t} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'tenant_mismatch:${t}'); END;`,
    );
  }
  parts.push(
    `CREATE TRIGGER IF NOT EXISTS trg_accounts_tenant_immutable BEFORE UPDATE OF tenant_id ON accounts WHEN OLD.tenant_id <> 0 AND NEW.tenant_id <> OLD.tenant_id BEGIN SELECT RAISE(ABORT, 'tenant_immutable:accounts'); END;`,
    // I3: chỉ cấm khi agent TỒN TẠI và khác tenant (agent chưa tạo là lỗi FK khác, không phải rò)
    `CREATE TRIGGER IF NOT EXISTS trg_accounts_agent_tenant_ins BEFORE INSERT ON accounts WHEN NEW.tenant_id <> 0 AND EXISTS (SELECT 1 FROM agents WHERE id = NEW.agent_id AND tenant_id <> NEW.tenant_id) BEGIN SELECT RAISE(ABORT, 'agent_tenant_mismatch'); END;`,
    `CREATE TRIGGER IF NOT EXISTS trg_accounts_agent_tenant_upd BEFORE UPDATE OF agent_id, tenant_id ON accounts WHEN NEW.tenant_id <> 0 AND EXISTS (SELECT 1 FROM agents WHERE id = NEW.agent_id AND tenant_id <> NEW.tenant_id) BEGIN SELECT RAISE(ABORT, 'agent_tenant_mismatch'); END;`,
  );
  return parts.join("\n");
}

/**
 * Câu lệnh MySQL (mỗi câu MỘT dòng, kết thúc `;` - `exec()` tách theo dòng).
 * Khoá cha `(tenant_id, id)` bắt buộc UNIQUE để khoá ngoại ghép tham chiếu được.
 * `ON DELETE CASCADE`: xoá account xoá luôn dữ liệu của nó (parity với
 * `deleteAccount` phía code), không để mồ côi PII.
 */
export function mysqlTenantGuardStatements(): string[] {
  const s: string[] = [
    "ALTER TABLE accounts ADD UNIQUE KEY uq_accounts_tenant_id (tenant_id, id);",
    "ALTER TABLE agents ADD UNIQUE KEY uq_agents_tenant_id (tenant_id, id);",
    // I3: (tenant_id, agent_id) phải là một agent CÙNG tenant (tenant 0 dùng agent tenant 0)
    "ALTER TABLE accounts ADD CONSTRAINT fk_accounts_agent FOREIGN KEY (tenant_id, agent_id) REFERENCES agents (tenant_id, id);",
  ];
  for (const t of TENANT_GUARDED_TABLES) {
    s.push(
      `ALTER TABLE ${t} ADD CONSTRAINT fk_${t}_account FOREIGN KEY (tenant_id, account_id) REFERENCES accounts (tenant_id, id) ON DELETE CASCADE;`,
    );
  }
  return s;
}

export type TenantIntegrityIssue = {
  table: string;
  /** Dòng mang tenant KHÁC tenant của account (rò/lạc chủ) */
  mismatched: number;
  /** Dòng có account không tồn tại (mồ côi); vô hại nếu tenant 0 (cell-local) */
  orphans: number;
};

/**
 * Quét toàn bộ bảng theo account tìm dòng lệch tenant / mồ côi. Chạy được ở cả
 * hai dialect (chỉ JOIN + COUNT). Dùng ở: test, sau di trú SQLite → MySQL,
 * và như một probe vận hành. Trả CHỈ bảng có vấn đề.
 */
export async function auditTenantIntegrity(db: DbExecutor): Promise<TenantIntegrityIssue[]> {
  const out: TenantIntegrityIssue[] = [];
  const tables = [...TENANT_GUARDED_TABLES, ...TENANT_DERIVED_TABLES];
  for (const t of tables) {
    // account_id rỗng = sự kiện cấp tenant (outbox/audit) - không thuộc account nào
    const row = await db.get<{ mismatched: number | string; orphans: number | string }>(
      `SELECT
         SUM(CASE WHEN a.id IS NOT NULL AND x.tenant_id <> a.tenant_id THEN 1 ELSE 0 END) AS mismatched,
         SUM(CASE WHEN a.id IS NULL THEN 1 ELSE 0 END) AS orphans
       FROM ${t} x LEFT JOIN accounts a ON a.id = x.account_id
       WHERE x.account_id <> ''`,
    );
    const mismatched = Number(row?.mismatched ?? 0);
    // outbox/audit_log được GIỮ sau khi xoá account (Hub cần sự kiện cuối, tenant cần dấu vết)
    // nên dòng của account đã xoá là chủ ý, không phải mồ côi
    const orphans = t === "outbox" || t === "audit_log" ? 0 : Number(row?.orphans ?? 0);
    if (mismatched > 0 || orphans > 0) out.push({ table: t, mismatched, orphans });
  }
  // I3: account tenant N dùng agent của tenant khác / của cell
  const agentLech = await db.get<{ n: number | string }>(
    `SELECT COUNT(*) AS n FROM accounts a JOIN agents g ON g.id = a.agent_id
     WHERE a.tenant_id <> 0 AND g.tenant_id <> a.tenant_id`,
  );
  if (Number(agentLech?.n ?? 0) > 0) out.push({ table: "accounts.agent_id", mismatched: Number(agentLech!.n), orphans: 0 });
  // Một Zalo uid chỉ thuộc một account (migration 005 cưỡng chế; audit bắt DB cũ/nguồn di trú)
  const uidTrung = await db.get<{ n: number | string }>(
    "SELECT COUNT(*) AS n FROM (SELECT zalo_uid FROM accounts WHERE zalo_uid <> '' GROUP BY zalo_uid HAVING COUNT(*) > 1) d",
  );
  if (Number(uidTrung?.n ?? 0) > 0) out.push({ table: "accounts.zalo_uid", mismatched: Number(uidTrung!.n), orphans: 0 });
  return out;
}
