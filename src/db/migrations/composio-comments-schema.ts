/**
 * Bizcity Central Brain - migration 044: Composio page-comment polling (PHASE-0.114 round 3).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-15 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B13 — the cell reads the comments of a Composio-only Fanpage the same way it reads Messenger

/**
 * composio_pages.comment_cursor   ISO time of the newest page comment the poller has taken ("" = comment polling not started for the page;
 *                                 set to NOW the first time it looks, so comments that existed before are never answered).
 * composio_pages.last_comment_at  ISO time of the last comment look (the screen shows it; a timer in memory spaces the looks).
 */
export const SQLITE_COMPOSIO_COMMENTS = [
  { table: "composio_pages", col: "comment_cursor", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_pages", col: "last_comment_at", def: "TEXT NOT NULL DEFAULT ''" },
] as const;

export const MYSQL_COMPOSIO_COMMENTS = [
  "ALTER TABLE composio_pages ADD COLUMN comment_cursor VARCHAR(32) NOT NULL DEFAULT ''",
  "ALTER TABLE composio_pages ADD COLUMN last_comment_at VARCHAR(32) NOT NULL DEFAULT ''",
];
