# PHASE-018 — Kế hoạch
<!-- [2026-11-26 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-018 — sự thật đọc mã trên origin/main 9d9285d, quyết định chờ chủ, các đợt -->

## 1. Sự thật đọc mã (origin/main 9d9285d)

| # | Ở đâu | Thấy gì | Nghĩa là |
|---|---|---|---|
| F1 | `src/hub-sink/inbound-forward.ts:16` | `buildInboundForward()` là hàm thuần dựng `inbound_forward` từ `ParsedMessage` | dựng touch cạnh nó, cùng đầu vào, test bằng fixture như cũ |
| F2 | `src/zalo/incoming-message-router.ts:110`, `:115`, `:181` | ba chỗ gọi `emitHubEvent(…, buildInboundForward(…))`: tin tự gửi (`crm` / `native_zalo`) và tin khách (`customer`) | đúng ba chỗ cần phát thêm touch; không có đường tin đến nào khác |
| F3 | `src/hub-sink/hub-sink.ts:71`, `:90` | mọi event cell → Hub ghi outbox trước, worker gửi, lỗi DB không làm chết đường tin đến | touch đi cùng outbox, có thử lại sẵn |
| F4 | `src/hub-sink/hub-client.ts:49-60` | `eventUrl()` chọn route Hub theo tên event; mặc định `/zalo-personal-bridge/inbound` | thêm một nhánh cho touch, không đi `/inbound` |
| F5 | `src/hub-sink/hub-client.ts:119-128` | 5xx / 429 / 408 / mạng ⇒ thử lại; 4xx khác ⇒ dead | khớp luật Cake: 409 / 400 là cuối |
| F6 | `src/wp-surface/routes/outbound.ts:20-27`, `:117-127` | `/wp/outbound`: chống trùng theo `idempotency_key`, gửi qua `enqueueSend`, ghi origin `crm`, tự pause thread | lệnh Cake dùng lại lõi này, không viết đường gửi thứ hai |
| F7 | `src/wp-surface/routes/outbound.ts:100-101` | msgId thật lấy từ `response.message.msgId` hoặc `attachment[0].msgId` | đó là `externalMessageId` của `delivery.updated` |
| F8 | `src/wp-surface/middleware.ts:41`, `:64` | Hub → cell: Bearer cell secret + `X-BizCity-Key-Id` ⇒ tenant; `accountOfTenant()` là chỗ kiểm duy nhất | route lệnh mới đi qua đúng hai middleware này |
| F9 | `src/hub-sink/events.ts:15`, `:284` | `HubEventName` / `HubEvent` là union đóng | thêm `bizcity_touch` vào union |
| F10 | `src/zalo/**` | không có listener đã nhận / đã xem | `delivery.updated` chỉ có `sent` / `failed`; `delivered` / `read` để sau |

## 2. Quyết định (chủ chốt 2026-11-26: duyệt theo đề xuất)

| Mã | Câu hỏi | Chốt |
|---|---|---|
| D018-1 | Ai dịch lệnh `bizcity_channel_command@1` sang lời gọi Zalo? | **Cell.** Route mới `POST /channel/v1/commands` nhận thân nguyên văn từ Hub; Hub chỉ kiểm khoá site + chuyển. Một hợp đồng, một chỗ dịch, Hub không biết Zalo |
| D018-2 | Cờ `targets` theo tenant lưu ở đâu? | Cột `targets` trên dòng `tenants` của cell, Hub đẩy qua `config-pull` (mặc định `["wp"]`). Không có cờ ⇒ hành vi hôm nay |
| D018-3 | `channelAccount.externalAccountId` và `cellRef` lấy gì? | `externalAccountId` = uid Zalo của nick; `cellRef` = id số **phía Hub** (id site đang thấy, như `account_id` của `/wp/outbound`). Hub đổi sang `account.id` của cell rồi gửi kèm header `X-BizCity-Account-Id` <!-- [2026-11-26 10:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-018 — khớp router PHASE-0.3 D03-2 --> |
| D018-4 | Tin vọng của chính lệnh Cake (self-echo) có phát `message.sent` không? | **Không.** Ghi origin `cake` cho msgId như `crm`; vọng về thì bỏ, vì `delivery.updated` đã mang msgId thật. Tin chủ gõ trên máy (`native_zalo`) thì phát `message.sent` |
| D018-5 | `account.test` làm gì trên Zalo cá nhân? | Kiểm phiên còn sống ⇒ 202; phát `account.status` `{connected: true}`. Không nhắn tin thật cho ai |

## 3. Các đợt

| Đợt | Việc | Xong khi |
|---|---|---|
| W0 | tài liệu này + mục danh sách phase | chủ chốt D018-1…5 |
| W1 | `buildBizcityTouch()` thuần + fixture `bizcity_touch.json` (lấy từ fixture zod của Cake) + phát song song sau cờ `targets` | test fixture khớp schema của Cake; tenant không có `cake` ⇒ outbox không đổi |
| W2 | `POST /channel/v1/commands` (`message.send`, `account.test`) trên lõi `/wp/outbound` + `delivery.updated` sent/failed | 20 tin vào / 20 tin ra trên số thử, đúng trong DB Cake; gửi lại cùng khoá ⇒ không gửi Zalo lần hai |

Mỗi đợt có mã giữ chỗ trong [CLAIMS.md](../CLAIMS.md) trước khi code.

## 4. Câu hỏi mở

- Nhóm Zalo: `sender.scope` để `global` (uid Zalo cá nhân là toàn cục) và `thread.kind = group` — cần Cake xác nhận resolver không gộp nhầm.
- Tin thu hồi (`undo`): phát `version + 1` với `content.type = "revoked"` hay để sau? Hợp đồng touch chưa có kiểu này.
