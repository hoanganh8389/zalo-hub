# PHASE-018 — Kiến trúc
<!-- [2026-11-26 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-018 — ánh xạ tin Zalo ↔ hợp đồng Cake; việc phía Hub -->

```text
Zalo ──► cell ──outbox──► Hub  POST /zalo-hub/touch ──ký──► Cake POST /ingress/v1/touch
              └─(như cũ)► Hub  /zalo-personal-bridge/inbound ──► site WP

Cake ──POST /channel/v1/commands──► Hub ──chuyển nguyên văn──► cell POST /wp/channel/v1/commands
                                                                  │ gửi Zalo (lõi /wp/outbound)
                                                                  └─outbox─► delivery.updated ─► Hub ─► Cake
```

## 1. Tin vào: `ParsedMessage` → `bizcity_touch@1`

| Trường touch | Lấy từ |
|---|---|
| `type` | origin `customer` ⇒ `message.received`; `native_zalo` ⇒ `message.sent`; `crm` ⇒ `message.sent`; origin `cake` ⇒ **không phát** (D018-4) |
| `eventId` | ULID mới mỗi lần phát (outbox giữ nguyên qua các lần thử lại) |
| `occurredAt` | `rawData.ts` (ms) → ISO; thiếu ⇒ giờ cell |
| `source` | `cell:<CELL_ID>` |
| `docKey` | `zalo_personal|<uid nick>|<threadId>|<msgId>` |
| `version` | `1` |
| `channel` | `zalo_personal` |
| `channelAccount` | `{externalAccountId: <uid nick>, kind: "personal"}` |
| `thread` | `{externalThreadId: threadId, kind: isGroup ? "group_thread" : "dm", anchor: null}` |
| `sender` | `{externalId: isSelf ? <uid nick> : senderId, scope: "global", displayName: senderName, avatarRef: null}` |
| `direction` | `customer` ⇒ `inbound`; còn lại ⇒ `outbound` |
| `content` | `text` như `inbound_forward` (kể cả nhãn thay "[Tin nhắn thoại]"); ảnh / tệp ⇒ `attachments[]` `{type: image | audio | file, ref: URL của Zalo, name?}` (tin thoại ⇒ `audio`, `content.type = file`) |
| `hints` | `{phone: null, email: null, privateReplyOf: null}` |

**Không** đưa vào thân: `account_id` nội bộ, `tenant`, khoá, cookie (hợp đồng §2 cấm).

Header cell → Hub giống event khác (Bearer cell secret, `X-BizCity-Key-Id`, `X-BizCity-Client-Instance`, `X-BizCity-Cell-Id`) + `X-BizCity-Account-Id` (`account.id` của cell — Hub tra số bằng `find_by_bridge`, thân touch không mang id nội bộ) + `traceparent` dựng từ `trace_id`. Cell **không** ký HMAC; Hub ký bằng bí mật của site Cake.

## 2. Lệnh ra: `bizcity_channel_command@1` → Zalo → `delivery.updated`

1. Hub gọi `POST /wp/channel/v1/commands` trên cell (cùng nhóm `/wp/*` với `/wp/outbound` — cell secret + `X-BizCity-Key-Id`) <!-- [2026-11-26 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 — đường dẫn thật -->, header như `/wp/outbound` + `Idempotency-Key` + `X-BizCity-Account-Id` (Hub đã đổi `cellRef` phía Hub sang `account.id` của cell).
2. Cell kiểm `contract`, `X-BizCity-Account-Id` thuộc tenant (`accountOfTenant`), `channel = zalo_personal`.
3. `message.send` ⇒ gọi lõi `/wp/outbound` với `recipient = target.externalThreadId`, `text = content.text`, `idempotency_key = idempotencyKey`, ghi origin `cake`. Trả `202 {accepted: true}` ngay sau khi xếp hàng.
4. Gửi xong ⇒ outbox `bizcity_touch` `type: delivery.updated`, `docKey = zalo_personal|<uid nick>|<threadId>|<msgId>`, `version: 2`, `direction: outbound`, `delivery: {status: "sent", externalMessageId: msgId}`, `hints.commandKey = idempotencyKey`.
5. Zalo báo lỗi ⇒ `delivery: {status: "failed", errorCode}`. Không có msgId ⇒ `docKey` dùng `idempotencyKey` thay msgId.
6. Cùng `Idempotency-Key` tới lần hai ⇒ 202, không gửi Zalo lại (lõi chống trùng của `/wp/outbound`).

| Lỗi | Mã |
|---|---|
| thân sai / sai `contract` | 400 `invalid_command` |
| `cellRef` không thuộc tenant | 404 (như `accountOfTenant`) |
| phiên Zalo chết | 409 `no_session` ⇒ Cake ghi "gửi lỗi" |
| `operation` chưa làm | 400 `operation_unsupported` |

## 3. Việc phía Hub (S006-5)

Chi tiết đầy đủ ở [bizcity-llm-router PHASE-0.3](https://github.com/hoanganh8389/bizcity-llm-router/pull/1); bảng dưới là tóm tắt.

| # | Route Hub | Làm gì |
|---|---|---|
| H1 | `POST /zalo-hub/touch` (từ cell) | kiểm cell secret + key; tra site của key có `channel_ingress` = URL Cake; ký `X-Bizcity-Signature` bằng bí mật Cake của site; chuyển `POST <site>/ingress/v1/touch`; 2xx = xong, 503 ⇒ giữ hàng thử lại, 409 / 400 ⇒ dead-letter |
| H2 | `POST /channel/v1/commands` (từ Cake) | kiểm khoá site `biz-…` + chữ ký Cake; tra cell giữ `channelAccount.cellRef`; chuyển nguyên văn tới cell kèm `X-BizCity-Key-Id`; trả 202 khi cell nhận; chống trùng theo `Idempotency-Key` |
| H3 | `config-pull` | trả thêm `targets` của tenant (D018-2) |
