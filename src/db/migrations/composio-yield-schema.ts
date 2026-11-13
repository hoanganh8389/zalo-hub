/**
 * Bizcity Central Brain - migration 045: per-page "nhường người" window (PHASE-0.114 round 4).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19 — the page owner chooses how long the cell stays out after a person replies in the Page inbox

/** composio_pages.yield_min   minutes the cell leaves a conversation alone after a reply it did not send; 0 = "use the cell default" (COMPOSIO_HUMAN_YIELD_MIN) */
export const SQLITE_COMPOSIO_YIELD = [{ table: "composio_pages", col: "yield_min", def: "INTEGER NOT NULL DEFAULT 0" }] as const;

export const MYSQL_COMPOSIO_YIELD = ["ALTER TABLE composio_pages ADD COLUMN yield_min INT NOT NULL DEFAULT 0"];
