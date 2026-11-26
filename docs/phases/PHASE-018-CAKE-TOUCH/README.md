# PHASE-018 — Cell nói chuyện với Open Cake: phát `bizcity_touch@1`, nhận `bizcity_channel_command@1`
<!-- [2026-11-26 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-018 — mở phase: việc S006-4 của open-cake PHASE-006 phía cell -->

> **Trạng thái:** ◐ W1 đang làm · chủ chốt D018-1…D018-5 ngày 2026-11-26 (duyệt theo đề xuất) · đã có `buildBizcityTouch` + route `/zalo-hub/touch`; **chưa** phát thật (chờ cờ `targets`, S018-5/6) và chưa có lệnh vào (W2)
> **Mục tiêu:** một số Zalo cá nhân đang chạy trên cell đổ tin vào **Open Cake** (hộp thư bản web) song song với plugin WP, và nhân viên trả lời từ Cake thì tin tới Zalo — không đổi gì cho site WP đang dùng.
> **Phạm vi:** mã cell (`src/hub-sink/**`, `src/wp-surface/**`, `src/zalo/incoming-message-router.ts`). Phía Hub (router) là việc S006-5, ghi ở [20-KIEN-TRUC §3](20-KIEN-TRUC.md#3-việc-phía-hub-s006-5) để người làm router có đủ đầu vào.
> **Hợp đồng (chủ: open-cake):** [BIZCITY-TOUCH-v1](https://github.com/hoanganh8389/open-cake/blob/main/docs/contracts/BIZCITY-TOUCH-v1.md) · [BIZCITY-CHANNEL-COMMAND-v1](https://github.com/hoanganh8389/open-cake/blob/main/docs/contracts/BIZCITY-CHANNEL-COMMAND-v1.md) · phase gốc [open-cake PHASE-006](https://github.com/hoanganh8389/open-cake/blob/main/docs/phases/PHASE-006-HOP-DONG-INGRESS-CELL-ZALO/README.md).
> **Mức rủi ro:** thấp cho site WP — mọi thứ mới đi sau cờ theo tenant `targets` (mặc định chỉ `wp`); `inbound_forward` và `/wp/outbound` giữ nguyên byte.

| Tài liệu | Một câu |
|---|---|
| [00-MASTER-PLAN](00-MASTER-PLAN.md) | sự thật đọc mã, 5 quyết định đã chốt, 3 đợt W0–W2 |
| [20-KIEN-TRUC](20-KIEN-TRUC.md) | ánh xạ tin Zalo → `bizcity_touch@1`, lệnh → gửi Zalo → `delivery.updated`, việc phía Hub |
| [40-MASTER-CHECKLIST](40-MASTER-CHECKLIST.md) | việc con `S018-*`, nhật ký |

## Trả lời ngắn

- **Phía Cake đã có gì?** Cổng nhận `POST /ingress/v1/touch` (HMAC, lệch giờ ≤ 300 s), hàng chờ lệnh ra Hub `POST {HUB}/channel/v1/commands` (cùng `Idempotency-Key` khi gửi lại), nhận `delivery.updated` qua `hints.commandKey`. Có test với Hub giả; chưa chạy với cell thật.
- **Cell phải làm gì?** (1) Mỗi tin đã dựng `inbound_forward` thì dựng thêm một `bizcity_touch@1` khi tenant bật `cake`. (2) Nhận lệnh `message.send` / `account.test` do Hub chuyển nguyên văn, gửi qua đúng đường `/wp/outbound` đang dùng (hàng gửi, chống trùng, ghi origin), rồi báo kết quả bằng `delivery.updated`.
- **Không làm ở phase này:** `comment.*`, `history.sync`, `thread.mark_read`, tệp đính kèm từ Cake (Cake chưa có chỗ tải tệp), đã nhận / đã xem.
