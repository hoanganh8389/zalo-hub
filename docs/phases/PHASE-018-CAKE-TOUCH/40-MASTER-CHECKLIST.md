# PHASE-018 — Checklist
<!-- [2026-11-26 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-018 — nguồn trạng thái duy nhất của việc con S018-* -->

| Mã | Đợt | Việc | TT |
|---|---|---|---|
| S018-1 | W0 | tài liệu phase + dòng trong `docs/phases/README.md` | ☑ |
| S018-2 | W0 | chủ chốt D018-1…D018-5 | ☑ |
| S018-3 | W1 | `HubEvent` thêm `bizcity_touch`; `eventUrl()` ⇒ `/zalo-hub/touch`; `wireBody` bỏ `event` | ☑ |
| S018-4 | W1 | `buildBizcityTouch()` thuần + fixture khớp schema zod của Cake (open-cake `touch.zalo-message*.json`, trùng từng chữ với test) | ☑ |
| S018-5 | W1 | phát song song ở 3 chỗ gọi `buildInboundForward` khi `targets` có `cake`; `traceparent` | ☐ |
| S018-6 | W1 | cột `targets` trên `tenants` + đọc từ `config-pull` | ☐ |
| S018-7 | W2 | `POST /channel/v1/commands`: `message.send` trên lõi `/wp/outbound`, origin `cake` | ☐ |
| S018-8 | W2 | `delivery.updated` sent / failed với `hints.commandKey` | ☐ |
| S018-9 | W2 | `account.test` ⇒ `account.status` | ☐ |
| S018-10 | W2 | số thử: 20 vào / 20 ra đúng trong DB Cake; tắt Cake 10 phút không mất, không trùng | ☐ |

## Nhật ký

- 2026-11-26: mở phase (W0, chỉ tài liệu).
- 2026-11-26: chủ chốt D018-1…5 theo đề xuất. S018-3/4: `src/hub-sink/bizcity-touch.ts` (+ ULID `eventId`), `events.ts` / `hub-client.ts`; 7 test mới đạt; open-cake thêm 2 fixture Zalo kiểm bằng zod. Chưa nối vào `incoming-message-router` (S018-5, chờ cờ `targets` S018-6). Có sẵn 1 test đỏ ngoài phạm vi (`capabilities.manifest`, đỏ cả trên main) và 29 lỗi tsc cũ trong test.
