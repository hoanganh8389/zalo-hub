/**
 * PHASE-0.81 brain-core - bảng/cột mới của data plane (packet A2.1, A3.2, A6.1). Mỗi packet một bước migration
 * (007/008/009, cùng tên hai driver). Mốc thời gian lưu ISO-8601 dạng chuỗi như mọi bảng khác của cell
 * (so sánh chuỗi = so thời gian), không dùng DATETIME để SQLite và MySQL đọc ra cùng một giá trị.
 */

/** 007 - bản snapshot quyền thương mại (C-1) mỗi tenant giữ đúng MỘT bản; `body` = thân PUT nguyên văn */
export const SQLITE_TENANT_ENTITLEMENTS = `
  CREATE TABLE IF NOT EXISTS tenant_entitlements (
    tenant_id INTEGER PRIMARY KEY,
    body TEXT NOT NULL,
    allowed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
`;

export const MYSQL_TENANT_ENTITLEMENTS = `
CREATE TABLE IF NOT EXISTS tenant_entitlements (
  tenant_id BIGINT NOT NULL PRIMARY KEY,
  body MEDIUMTEXT NOT NULL,
  allowed TINYINT NOT NULL DEFAULT 0,
  updated_at VARCHAR(32) NOT NULL,
  expires_at VARCHAR(32) NOT NULL,
  applied_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** 008 - chi phí thật (OpenRouter `usage.cost`) + trace C-7 của lượt (JSON, không chứa văn bản prompt) */
export const SQLITE_TURN_COST_COLUMNS: [string, string, string][] = [
  ["agent_turns", "cost_usd", "REAL"],
  ["agent_turns", "meta", "TEXT"],
  ["agent_steps", "cost_usd", "REAL"],
];

export const MYSQL_TURN_COST_DDL =
  "ALTER TABLE agent_turns ADD COLUMN cost_usd DECIMAL(12,6) NULL, ADD COLUMN meta MEDIUMTEXT NULL;\n" +
  "ALTER TABLE agent_steps ADD COLUMN cost_usd DECIMAL(12,6) NULL;";

/**
 * 009 - notebook của Guru lưu tại cell (C-4, D-S81-2): projection có phiên bản của site, khoá theo tenant.
 * `knowledge_bindings` = trạng thái MONG MUỐN do bundle gửi (`agents[].knowledge`, C-5); hai bảng kia = bản đã kéo.
 */
export const SQLITE_KNOWLEDGE_STORE = `
  CREATE TABLE IF NOT EXISTS knowledge_bindings (
    tenant_id INTEGER NOT NULL,
    guru_ref TEXT NOT NULL,
    notebook_ids TEXT NOT NULL DEFAULT '[]',
    versions TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, guru_ref)
  );
  CREATE TABLE IF NOT EXISTS knowledge_notebooks (
    tenant_id INTEGER NOT NULL,
    guru_ref TEXT NOT NULL DEFAULT '',
    notebook_id INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '',
    bytes INTEGER NOT NULL DEFAULT 0,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, notebook_id)
  );
  CREATE TABLE IF NOT EXISTS knowledge_chunks (
    tenant_id INTEGER NOT NULL,
    notebook_id INTEGER NOT NULL,
    chunk_id TEXT NOT NULL,
    source_id INTEGER NOT NULL DEFAULT 0,
    source_title TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    hash TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant_id, chunk_id)
  );
  CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_notebook ON knowledge_chunks (tenant_id, notebook_id);
`;

export const MYSQL_KNOWLEDGE_STORE = `
CREATE TABLE IF NOT EXISTS knowledge_bindings (
  tenant_id BIGINT NOT NULL,
  guru_ref VARCHAR(150) NOT NULL,
  notebook_ids TEXT NOT NULL,
  versions TEXT NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, guru_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS knowledge_notebooks (
  tenant_id BIGINT NOT NULL,
  guru_ref VARCHAR(150) NOT NULL DEFAULT '',
  notebook_id BIGINT NOT NULL,
  title VARCHAR(255) NOT NULL DEFAULT '',
  version VARCHAR(64) NOT NULL DEFAULT '',
  bytes BIGINT NOT NULL DEFAULT 0,
  chunk_count INT NOT NULL DEFAULT 0,
  synced_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, notebook_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  tenant_id BIGINT NOT NULL,
  notebook_id BIGINT NOT NULL,
  chunk_id VARCHAR(64) NOT NULL,
  source_id BIGINT NOT NULL DEFAULT 0,
  source_title VARCHAR(255) NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  hash VARCHAR(80) NOT NULL DEFAULT '',
  updated_at VARCHAR(32) NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, chunk_id),
  KEY idx_knowledge_chunks_notebook (tenant_id, notebook_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;
