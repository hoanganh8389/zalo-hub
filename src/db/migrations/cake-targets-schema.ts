// [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-6 — migration 066: đích phát tin theo tenant (D018-2).
// `delivery_targets` danh sách cách nhau dấu phẩy: rỗng = như cũ (chỉ site WP nhận inbound_forward); có `cake` ⇒ cell phát thêm bizcity_touch@1 cho Open CRM.
// Chỉ thêm cột, có mặc định ⇒ dòng cũ không đổi hành vi, chạy lại vô hại.

export const SQLITE_CAKE_TARGETS_COLUMN: [string, string, string] = ["tenants", "delivery_targets", "TEXT NOT NULL DEFAULT ''"];

export const MYSQL_CAKE_TARGETS = ["ALTER TABLE tenants ADD COLUMN delivery_targets VARCHAR(64) NOT NULL DEFAULT ''"];
