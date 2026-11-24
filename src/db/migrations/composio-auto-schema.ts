/**
 * Bizcity Central Brain - migration 043: Composio auto-reply (PHASE-0.114 plan B).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-15 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B1 — the cell answers a Messenger page it can only POLL (Composio has no Facebook trigger)

/**
 * channel_connections.delivery  'graph' (webhook in, Graph out: PHASE-0.109) | 'composio' (polled in, Composio out). The webhook handler
 *                               never drives a 'composio' row (its route_id is `composio`, no Meta route has that id).
 * composio_pages.poll_cursor    ISO time of the newest conversation the poller has read; set to NOW when auto-reply is switched on, so the
 *                               history that existed before is never answered.
 * composio_pages.last_poll_at / last_in_at / poll_note   what the setup screen shows ("hỏi lần cuối", "tin khách mới cuối", why it is quiet).
 * composio_actions.context      the customer's message a draft answers (≤ 500 chars) so the reviewer sees what is being replied to.
 */

export const SQLITE_COMPOSIO_AUTO = [
  { table: "channel_connections", col: "delivery", def: "TEXT NOT NULL DEFAULT 'graph'" },
  { table: "composio_pages", col: "poll_cursor", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_pages", col: "last_poll_at", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_pages", col: "last_in_at", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_pages", col: "poll_note", def: "TEXT NOT NULL DEFAULT ''" },
  { table: "composio_actions", col: "context", def: "TEXT NOT NULL DEFAULT ''" },
] as const;

export const MYSQL_COMPOSIO_AUTO = [
  "ALTER TABLE channel_connections ADD COLUMN delivery VARCHAR(12) NOT NULL DEFAULT 'graph'",
  "ALTER TABLE composio_pages ADD COLUMN poll_cursor VARCHAR(32) NOT NULL DEFAULT ''",
  "ALTER TABLE composio_pages ADD COLUMN last_poll_at VARCHAR(32) NOT NULL DEFAULT ''",
  "ALTER TABLE composio_pages ADD COLUMN last_in_at VARCHAR(32) NOT NULL DEFAULT ''",
  "ALTER TABLE composio_pages ADD COLUMN poll_note VARCHAR(64) NOT NULL DEFAULT ''",
  "ALTER TABLE composio_actions ADD COLUMN context VARCHAR(600) NOT NULL DEFAULT ''",
];
