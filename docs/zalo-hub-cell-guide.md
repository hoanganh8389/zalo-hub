# zalo-hub cell — hướng dẫn vận hành (phần công khai)

> Lệnh, đường dẫn, IP, bí mật của VPS Hub chỉ ở `.github/instructions/zalo-hub-vps-deployment.local.instructions.md` (private). File này mô tả **cách cell hoạt động** và các nút vận hành có trong mã — không chứa secret.
> Hợp đồng: `zalo-hub-bridge/1.0` ([`01`](../../core/channel-gateway/docs/PHASE-0.80-LIBE-BRIDGE/01-ARCHITECTURE-AND-CONTRACTS.md)). Track A: [`10`](../../core/channel-gateway/docs/PHASE-0.80-LIBE-BRIDGE/10-LANE-A-LIBE-RUNTIME.md). Track D: [`15`](../../core/channel-gateway/docs/PHASE-0.80-LIBE-BRIDGE/15-LANE-D-SW2-MYSQL-DATA-PLANE.md).

## 1. Hai chế độ chạy
| Chế độ | Điều kiện | Hành vi |
|---|---|---|
| **Đơn chủ (Libe gốc)** | `CELL_SECRET` rỗng | Không mở `/wp/*`, không hub-sink, mọi account `tenant_id=0`, LLM theo cấu hình dashboard. Bản cài cũ nâng cấp tại chỗ chạy y như trước. |
| **Cell sau Router Hub** | `CELL_SECRET` có giá trị | Mở `/wp/*` ở `WP_SURFACE_HOST:WP_SURFACE_PORT` (mặc định `127.0.0.1:3901`, D-L38), worker outbox → `HUB_BASE_URL/zalo-personal-bridge/inbound`, account của tenant chạy LLM **on-behalf** qua `HUB_BASE_URL/ai/openai` (Branch 21). Dashboard vẫn chỉ cho ops sau Cloudflare Access (D-L25/D-L31). |

Biến môi trường mới (đủ chú thích trong `.env.example`): `CELL_ID`, `CELL_SECRET`, `HUB_BASE_URL`, `WP_SURFACE_PORT/HOST`, `STORE_DRIVER`, `MYSQL_*`, `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`. Tham số chỉnh nóng nhóm **"Cell zalo-hub"** trên trang Cấu hình: `MANUAL_REPLY_PAUSE_MINUTES`, `ON_BEHALF_DENIED_BACKOFF_MINUTES`, `TENANT_MAX_CONCURRENT_TURNS`, `LLM_CIRCUIT_*`, `DOCUMENT_RENDER_*`.

## 2. Bề mặt `/wp/*` cho Hub
Middleware: Bearer cell secret (timing-safe) → header tenant `X-BizCity-Key-Id` (bắt buộc), `X-BizCity-Client-Instance`, `X-BizCity-Request-Id`. Account id trong URL/body **phải thuộc tenant của header**, sai ⇒ `404 account_not_found` (không lộ tồn tại).

| Nhóm | Route | Mã |
|---|---|---|
| Health/ops | `GET /wp/health`, `GET /wp/metrics` (không cần tenant), `GET /wp/diagnostics?accountId=`, `GET /wp/tenants/me` | `wp-surface/routes/health.ts` |
| Accounts | `GET/POST /wp/accounts`, `DELETE /wp/accounts/:id`, `PUT …/ai-enabled`, `group-members`, `group-info`, `user-profile`, `history/groups`, `history/group` | `routes/accounts.ts` |
| QR | `POST …/qr`, `POST …/qr/reset`, `GET …/qr-status` (từ vựng zca `pending_qr\|connected\|expired\|logged_out`) | `routes/qr.ts`, `qr-status-map.ts` |
| Outbound | `POST /wp/outbound` (idempotency theo tenant, không format/split, tự pause thread), `friend-request`, `group-invite` | `routes/outbound.ts` |
| Config | `PUT /wp/config` → `{ok, version_applied, ignored[], warnings[]}` | `routes/config.ts`, `config-bundle.ts` |
| Actions | `GET /wp/actions`, `POST …/actions/:action` (cùng bảng tên với zca) | `routes/actions.ts`, `zalo-actions.ts` |
| Brain | `GET /wp/brain/{threads,traces,memories,contacts,schedule,overview,tools,tuning-registry}`, ghi: `pause/resume/bot/wipe`, `DELETE memories/:id`, schedule CRUD/run | `routes/brain.ts` |
| Tenant | `GET /wp/tenants/:id/export`, `DELETE /wp/tenants/:id` | `routes/tenants.ts` |
| Di chuyển | `POST …/drain`, `GET …/export`, `POST /wp/accounts/import` (khoá chuyển `X-BizCity-Transfer-Key`) | `routes/drain.ts` |
| OA | `/wp/accounts/oa`, `/wp/oa/*` ⇒ `not_supported` | `routes/accounts.ts` |

## 3. Đường tin (cell → Hub → WP)
`hub-sink/`: mọi event ghi **outbox** (bảng `outbox`) trước, worker gửi sau; lùi 1 s → 60 s, ≤ 10 lần (~4 phút) rồi `dead` + log error. Xem độ sâu ở `/wp/diagnostics` và `/wp/metrics`; mở lại event chết bằng `requeueDeadOutbox()` (script/route sẽ bổ sung khi có nhu cầu vận hành).

| Event | Điểm phát |
|---|---|
| `inbound_forward` | `zalo/incoming-message-router.ts` — mọi tin đến (kể cả bị lọc, kèm `bot_skipped_reason`), tiếng vọng `origin=crm/native_zalo` |
| `bot_reply` | `zalo/deliver-chat-reply.ts` — từng phần, `idempotency_key = zh:<key>:<account>:<turn>:<part>` |
| `thread_state` | `/wp/outbound` (pause), `/wp/brain/threads/*` |
| `usage` | `zalo/message-turn-processor.ts` sau khi chốt lượt |
| `supersede_notify` | `zalo/account-manager.ts` khi một uid Zalo đăng nhập ở account khác |
| ~~`memory_upsert`~~ | đã bỏ (PHASE-0.94 G-10): ghi nhớ dài hạn đi MCP `memory.save/recall/forget`; `/wp/brain/memories` chỉ còn xoá, không phát event |
| `tenant_deleted` | `DELETE /wp/tenants/:id` |

## 4. Cổng chặn bot (tin vẫn ghi history + forward)
`zalo/bot-gate.ts`: `mode_manual`, `ai_disabled` (Hub tắt AI cho số vượt hạn mức), `ai_denied:<reason>` (Branch 21 trả 403, lùi `ON_BEHALF_DENIED_BACKOFF_MINUTES`), `outside_office_hours`, `paused_manual_reply`. Hàng công bằng + circuit breaker theo tenant: `tenant/tenant-quota.ts`. Tool bị chặn cho tenant tới 3c-2: `agent/tools/tenant-tool-policy.ts`.

## 5. Dữ liệu (Track D)
- Cổng DB: [`ADR-0001`](ADR-0001-db-port.md). `STORE_DRIVER=sqlite` (mặc định) hoặc `mysql`.
- Di trú SQLite → MySQL có kiểm đếm: `corepack pnpm migrate:mysql --from data/zalo-agent.db --to mysql://… [--dry-run]`.
- Bộ đo tải: `corepack pnpm bench -- --accounts 20 --messages 200` (báo lag p99, RSS/account, K đề xuất `[ƯỚC LƯỢNG]`).
- Tạo CSDL/user: `scripts/mysql/create-db.sql`; backup/restore drill: `scripts/backup/*.sh`; read model cho Network-admin: view `ro_*` (user `zalohub_ro`).
- Trạng thái bền (S3): hàng gộp tin ghi `batch_journal`, khởi động lại nạp lại (`replayBatchJournal`); outbox bền; scheduler vốn bền.

## 6. Khoá & bí mật
- Cookie Zalo/secret agent mã hoá bằng khoá **theo tenant** (HKDF từ khoá gốc, `config/tenant-cipher.ts`); tenant 0 dùng khoá gốc (tương thích file cũ).
- Xoay khoá: đặt `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS` = khoá cũ, khoá mới vào `CREDENTIALS_ENCRYPTION_KEY`, chạy `corepack pnpm rotate-keys -- --apply`, rồi bỏ biến cũ.
- Cell **không** giữ 1API key, không khoá nhà cung cấp cho tenant, không log prompt/cookie (R-B2B2C-ZH §5, R-DDV-TRACE).

## 7. Kiểm thử
`corepack pnpm test` (SQLite). MySQL: đặt `ZALOHUB_MYSQL_TEST_URL=mysql://user:pass@host:3306/zalohub_test` rồi chạy `src/db/*.test.ts`. Hợp đồng: `contracts/fixtures/*.json` + `corepack pnpm contracts:check`; mock: `corepack pnpm mock:hub|mock:cell|mock:wp`.

**Nhắc:** unit/mutation là điều kiện cần; gate G-1a/G-2a chỉ đóng bằng runtime thật (QR, tin thật, outbox với mock-hub 502, MySQL thật) — xem [`40`](../../core/channel-gateway/docs/PHASE-0.80-LIBE-BRIDGE/40-TEST-EVIDENCE-AND-GATES.md).
