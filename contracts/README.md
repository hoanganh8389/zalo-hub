# `zalo-hub-bridge/1.0` — fixtures, checksum & mocks (PHASE-0.80 · 0-X1, P-1, P-2)

Điểm giao duy nhất của 4 track (A cell · B Router Hub · C WordPress/Bot Studio · D data plane).
Fixture là **dữ liệu**, không phải code: mỗi CI đọc cùng file `fixtures/*.json` và so
`fixtures/CHECKSUMS.json`. Đổi fixture ⇒ tăng version hợp đồng + dòng ở `docs/PHASE-0.80-LIBE-BRIDGE/50 §D`
rồi `pnpm contracts:checksum`. Hợp đồng gốc: `docs/PHASE-0.80-LIBE-BRIDGE/01-ARCHITECTURE-AND-CONTRACTS.md §5`.

## Dạng fixture

```json
{ "contract": "zalo-hub-bridge/1.0", "name": "<tên>", "notes": "...",
  "request": { "method", "path", "headers", "body" }?,   // lời gọi HTTP
  "response": { ... }?,                                 // thân trả lời (hoặc {status, headers, body|sse})
  "event": { ... }?,                                    // payload event cell → Hub
  ...khoá phụ (errors, hub_response, detail, connected, qr, reasons) }
```

Dữ liệu **giả** thống nhất: `key_id` 123 · `client_instance` `b2i_test` · cell `zh-test-1` ·
account `1711111111111` / `1711111111112` · khách `8123456789` · nhóm `9123456789` ·
message id `zm-1758790000001`. Không có uid/số điện thoại/cookie thật.

## fixtures/

| File | Hướng | Ai sinh | Ai tiêu thụ | Nguồn hình dạng trong cell |
|---|---|---|---|---|
| `capability.json` | Hub → WP (`GET zalo-personal-bridge/health` → `capability`) | B | C (UI hạn mức, P-5) | — |
| `accounts.create.json` | Hub → cell `POST /wp/accounts` (giữ `account_id` Hub sinh, D-L40) | B | A, C | `wp-surface/routes/accounts.ts` `projectAccount()` |
| `inbound_forward.json` | cell → Hub → WP | A | B (relay), C (CRM) | `hub-sink/inbound-forward.ts` |
| `bot_reply.json` | cell → Hub → WP (`idempotency_key` = `zh:<key>:<account>:<turn>:<part>`) | A | B (dedupe), C (`outgoing`, `system_source='zalo_hub'`) | `zalo/deliver-chat-reply.ts` |
| `thread_state.json` | cell → Hub → WP | A | B, C | `wp-surface/routes/outbound.ts`, `routes/brain.ts` |
| `usage.json` | cell → Hub (**không relay**) | A | B | `zalo/message-turn-processor.ts` |
| `supersede_notify.json` | cell → Hub route riêng `/superseded` | A | B | `zalo/account-manager.ts` |
| `memory_upsert.json` | cell → Hub → WP | A | B, C | `wp-surface/routes/brain.ts` |
| `tenant_deleted.json` | cell → Hub → WP | A | B, C | `wp-surface/routes/tenants.ts` |
| `config_bundle.json` | WP → Hub → cell `PUT /wp/config` → `{ok, version_applied, ignored[], warnings[]}` | C | B (pass-through), A | `wp-surface/config-bundle.ts` |
| `openai.chat.stream.json` | cell → Hub Branch 21 (request có tools + chuỗi SSE: text, tool_call, usage, `[DONE]`) | B | A (`@ai-sdk/openai-compatible`) | `agent/llm-provider.ts` |
| `on_behalf.denied.json` | Hub → cell 403 WP_Error `{code:'on_behalf_denied', message, data:{status, reason, help_code}}` | B | A (bot im, inbound vẫn forward) | `tenant/on-behalf-backoff.ts` |
| `brain.threads.json` | Hub → cell `GET /wp/brain/threads` | A | B, C (Bot Studio) | `wp-surface/routes/brain.ts` |
| `brain.traces.json` | Hub → cell `GET /wp/brain/traces` + `/brain/traces/:turn` | A | B, C | `wp-surface/routes/brain.ts` |
| `outbound.json` | Hub → cell `POST /wp/outbound` (tin nhân viên, idempotency) | A | B, C | `wp-surface/routes/outbound.ts` |
| `qr_status.json` | Hub → cell `GET …/qr-status`, `POST …/qr` | A | B, C | `wp-surface/qr-status-map.ts` |

Test hợp đồng của Track A: `src/contracts/contract-fixtures.test.ts` dựng từng payload đúng cách
mã cell dựng (module thuần hoặc chép literal) và so **tập khoá + kiểu** với fixture. Fixture lệch code
⇒ đỏ.

## CHECKSUMS.json

```
pnpm contracts:checksum   # ghi lại từ fixture hiện tại
pnpm contracts:check      # CI: lệch ⇒ exit 1
```

Thuật toán: `sha256` của nội dung file sau khi đổi `\r\n` → `\n` (checkout Windows với `autocrlf`
không được làm lệch). PHP (B, C): `hash('sha256', str_replace("\r\n", "\n", file_get_contents($f)))`.
Manifest: `{ contract, algorithm:"sha256", normalization:"crlf-to-lf", files:{ "<tên>.json": "<hex>" } }`,
tên file sắp theo mã ký tự, **không** có timestamp.

## mocks/ (Node, Hono — chạy in-process trong test hoặc mở cổng)

| Mock | Chạy | Cho | Ghi chú |
|---|---|---|---|
| `mock-hub/` | `pnpm mock:hub` (`MOCK_HUB_PORT` 3990) | A, C | `POST …/zalo-personal-bridge/inbound` (Bearer cell secret, dedupe như Hub, nút hỏng `failRate` ⇒ 502, `outageUntil` ⇒ 503, `rejectEvents` ⇒ 400) · `…/superseded` · Branch 21 giả `POST …/ai/openai/chat/completions` (SSE khi `stream:true`, tool_call khi có `tools` + nút `toolCall`, `deniedKeys` ⇒ 403 `on_behalf_denied`) · `GET …/ai/openai/models` · `/__mock/events`, `/__mock/options` |
| `mock-cell/` | `pnpm mock:cell` (`MOCK_CELL_PORT` 3991) | B | `/wp/*` trả từ fixture: health, accounts CRUD, QR giả (poll thứ 3 ⇒ `connected`), outbound echo + idempotency, `PUT /wp/config` ⇒ `version_applied`, actions, `brain/*`; cùng cổng Bearer + `X-BizCity-Key-Id`, account chéo tenant ⇒ 404 |
| `mock-wp/` | `pnpm mock:wp` (`MOCK_WP_PORT` 3992) | A, B | `POST /wp-json/bizcity-channel/v1/zalo-bridge/inbound` (+ `/session-event`) ghi mọi event, `{ok:true}`; event lạ `{ok:true, ignored:true}`; `MOCK_WP_CALLBACK_TOKEN` để bắt Bearer; `GET/DELETE /received` |

Trỏ cell thật vào mock-hub: `HUB_BASE_URL=http://127.0.0.1:3990/wp-json/bizcity/v1 CELL_SECRET=mock-cell-secret`.
Bản PHP cũ của mock-cell/mock-wp (`docs/PHASE-0.80-LIBE-BRIDGE/contracts/mocks/*.php`) giữ để tham khảo;
bản Node ở đây là bản chính của Track A.

## Điểm lệch so với `01 §5` đã chốt theo mã cell (implementation là nguồn sự thật)

- `usage.turn_id` là **số** (`agent_turns.id`), không phải chuỗi `turn-…`; `bot_reply.trace_ref` = `turn:<id>`.
- Mọi event của cell có thêm `bridge_instance_id`; `inbound_forward` có thêm `bridge_region`, `account_name`,
  `thread_id`, `is_group`, `message_time`, `quote_msg_id`, `quote_src`, `is_self`, `trace_id`,
  `bot_skipped_reason` và `origin` có thêm giá trị `customer`; `image_url`/`file_url`/`file_name` luôn có
  (chuỗi rỗng khi không có). Trường `raw?` của §5.3 không được gửi.
- `tenant_deleted` mang `account_id` (Hub `/inbound` đòi `account_id > 0`).
- `supersede_notify` đi route riêng `zalo-personal-bridge/superseded`, không đi `/inbound`.
- `POST /wp/accounts` nhận `account_id` là **chuỗi** (`/^[a-z0-9][a-z0-9-]*$/`); Hub gửi số nguyên JSON sẽ bị 400.

## fixtures/s81/ — PHASE-0.81 (C-1…C-10, packet X0.1)

Hợp đồng gốc: `docs/PHASE-0.81-BRAIN-CORE-SMALL-WIN/01-CONTRACTS.md`. Thư mục có `CHECKSUMS.json` riêng (nhãn manifest
`phase-0.81/s81` vì trộn ba hợp đồng), cùng thuật toán; `pnpm contracts:checksum` ghi cả ba bộ. Cùng dạng fixture ở trên
(`request` + `response{status, body}`); khoá phụ: `errors` (thân lỗi R-ERROR-UX), `response_stale`, `response_not_modified`,
`site_request`/`site_response` (C-10 chặng site → Hub), `value` (C-9 không có HTTP). Cell đọc qua `src/brain-core/s81-fixture.ts`;
test hình dạng: `src/contracts/s81-fixtures.test.ts` (X0.2).

| File | Hợp đồng | Hướng | Cell dùng ở |
|---|---|---|---|
| `tenant-snapshot.put.json`, `…put.stale.json`, `…get.json`, `…delete.json` | C-1 `bizcity-provider-plane/1.0` | Hub → cell `/wp/tenants/{key}/entitlement` | `brain-core/entitlement/*`, `wp-surface/routes/tenant-entitlement.ts` |
| `platform-config.put.json`, `…pull.json` | C-2 | mu-plugin → cell `PUT /wp/platform/config`; cell ← `GET HUB/zalo-hub/platform-config` | `brain-core/platform/config-store.ts` |
| `usage-batch.json`, `…partial-reject.json` | C-3 | cell → Hub `POST HUB/zalo-hub/usage` | `brain-core/usage/*` |
| `knowledge-list.json`, `knowledge-chunks.json`, `…not-bound.json` | C-4 `bizcity-guru-context/1.2` | site → Hub relay → cell | `brain-core/knowledge/*` |
| `config-bundle.v11.json`, `…v11.hybrid.json` | C-5 `zalo-hub-bridge/1.1` | site → Hub → cell `PUT /wp/config` | `wp-surface/config-bundle.ts` |
| `providers-health.json` | C-6 | cell `GET /wp/providers/health` | `brain-core/platform/providers-health.ts` |
| `brain-overview.v11.json`, `trace-turn.v11.json` | C-7 | cell `/wp/brain/overview`, `/wp/brain/traces/:turn` | `wp-surface/routes/brain.ts`, `brain-core/trace/*` |
| `guru-profile.v12.json` | C-8 | site → Hub → cell (profile) | `wp-surface/guru-context-client.ts`, `agent/persona-prompt.ts` |
| `cell-default-persona.json` | C-9 | nội bộ cell | `brain-core/persona/cell-default.ts` |
| `guru-invalidate.json` | C-10 | site → Hub → cell `POST /wp/guru/invalidate` | `wp-surface/routes/guru-invalidate.ts` |

PHP (Hub/site) đọc cùng file: `dirname(__DIR__, 3) . '/bizcity-twin-ai/core/channel-gateway/_library/zalo-hub/contracts/fixtures/s81/<tên>.json'`
(hoặc biến môi trường `BIZCITY_S81_FIXTURES`).
