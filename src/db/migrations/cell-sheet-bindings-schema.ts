/**
 * Bizcity Central Brain - migration 054: cash books the CELL created for a person (PHASE-0.117 S117-S7, doc 65 §9).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-17 03:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S7

/**
 * cell_sheet_bindings   ONE row per (tenant, person, template): the spreadsheet the cell created as that person's cash book.
 *   state     `creating` = the file exists, the header is not proven yet (a retry REUSES it — never a second file) · `ready` = header read back
 *   adopted   1 once the site's workspace bundle carries the same binding: from then on the SITE is the owner and this row is no longer used
 *             (so a later "unbind" on the site wins instead of being resurrected from here)
 * The site stays the owner of bindings (it rides in the user-workspace bundle); this table only bridges the gap until the site adopts it.
 */
export const CELL_SHEET_BINDING_TABLES = ["cell_sheet_bindings"] as const;

export const SQLITE_CELL_SHEET_BINDINGS = `
  CREATE TABLE IF NOT EXISTS cell_sheet_bindings (
    tenant_id INTEGER NOT NULL,
    user_ref TEXT NOT NULL,
    template TEXT NOT NULL,
    spreadsheet_id TEXT NOT NULL,
    tab TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT 'creating',
    adopted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (tenant_id, user_ref, template)
  );
`;

export const MYSQL_CELL_SHEET_BINDINGS = [
  `CREATE TABLE IF NOT EXISTS cell_sheet_bindings (
  tenant_id BIGINT NOT NULL,
  user_ref CHAR(64) NOT NULL,
  template VARCHAR(24) NOT NULL,
  spreadsheet_id VARCHAR(100) NOT NULL,
  tab VARCHAR(64) NOT NULL DEFAULT '',
  state VARCHAR(12) NOT NULL DEFAULT 'creating',
  adopted TINYINT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (tenant_id, user_ref, template)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
];
