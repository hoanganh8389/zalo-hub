☑ |☑ |☑ |☑ |☑ |☑ |☑ |# PHASE-018 — Checklist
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
| S018-11 | W3 | Facebook cá nhân: `buildBizcityTouch` nhận tin `platform=facebook_personal` (`fbUid`, `mid.$…`, `encryption` theo cờ `e2ee`); `/channel/v1/commands` nhận `channel=facebook_personal` — open-cake 25-KET-NOI-KENH §3a K2 <!-- [2026-11-26 05:40 PM Johnny Chu - Chu Hoàng Anh] KN-2 --> | ☐ |
| S018-13 | W3 | **năng lực kênh đủ** (open-cake 25-KET-NOI-KENH §3b, hợp đồng 0.2) <!-- [2026-11-26 06:01 PM Johnny Chu - Chu Hoàng Anh] KN-4 -->: điền `sender.avatarRef`; `directory.sync` (`getAllFriends`, `getAllGroups`, `getGroupInfo`, `getGroupMembersInfo`) ⇒ touch `profile.updated` / `thread.updated` `backfill: true`; `contact.find` (`findUser`); trích dẫn / @nhắc; `message.revoke` (`undo`); `reaction.add`; báo `capabilities` theo tài khoản (FB thiếu gì thì không khai) | ☐ |
| S018-12 | W4 | **bản gọn `zalo-hub-connector` cho Open CRM Tự cài** <!-- [2026-11-26 06:01 PM Johnny Chu - Chu Hoàng Anh] KN-3 -->: điểm vào riêng `src/connector/main.ts` + Dockerfile target `connector`, **chỉ** zca + fbchat-v2 + hàng gửi / chống trùng + API đăng nhập (QR, mật khẩu FB); **không** nạp trợ lý, agent, LLM, MCP, harness, bảng điều khiển, Hub sink. `CAKE_URL` + `CAKE_CONNECTOR_SECRET` ⇒ phát touch thẳng Cake (ký HMAC), `/channel/v1/commands` nhận chữ ký khoá nối — open-cake 25-KET-NOI-KENH §3a K4 | ◐ |

## Nhật ký

- 2026-11-26 09:35 PM: <!-- [2026-11-26 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 K4 --> **S018-12 W4a — máy kết nối gọn (Zalo)**: `src/connector/` (main, accounts, cake-sink, server) + `src/channel/command-ops.ts` (thực hiện lệnh dùng CHUNG với route của cell — route cell chuyển sang dùng, 5/5 giữ nguyên). Không qua hub-sink / incoming-message-router / account-manager / qr-login-manager (chúng kéo agent). `connector-graph.test.ts` kiểm đồ thị import thật: 95 tệp, không agent / LLM / harness / Hub (ngoại lệ dữ liệu ghi lý do). Chạy thật trên máy: khởi động, /health, 401 khi thiếu khoá. Test connector 4/4, các bộ liên quan 403/403. Còn W4b: Facebook cá nhân trong máy kết nối, Dockerfile target `connector`, gửi tệp đính kèm.
- 2026-11-26 10:29 PM: <!-- [2026-11-26 10:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b --> **S018-12 W4b-1 — Dockerfile target `connector`**: `docker build --target connector` ra ảnh máy kết nối gọn (697 MB, không ffmpeg / LibreOffice / giao diện quản trị; kèm binary fbchat để dành cho W4b-2), chạy user `node`, `/data` ghi được; giai đoạn cuối đặt tên `cell` và vẫn là giai đoạn mặc định (`docker build` không target ra ảnh Cell như cũ). Chạy thật trong container: thiếu CREDENTIALS_ENCRYPTION_KEY ⇒ từ chối khởi động; đủ env ⇒ `/health` {ok, mode:connector}, thiếu khoá ⇒ 401. Còn W4b-2: Facebook cá nhân trong máy kết nối (tách fb-inbound khỏi hub-sink, đăng nhập FB, gửi qua bridge), gửi tệp đính kèm.

- 2026-11-26 09:12 PM: <!-- [2026-11-26 09:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 --> **K2b-3 cell có mã** (S018-7/8/9/13): `POST /wp/channel/v1/commands` — gửi (lõi `performOutbound`, origin `cake`), `delivery.updated`, thu hồi, thả tim, đồng bộ danh bạ (tên + ảnh, không SĐT, 1 lần/ngày), tìm theo SĐT, `account.test`; tin Zalo sang Cake mang tên nhóm / trích dẫn / @nhắc. Test: route 5/5, các bộ liên quan 398/398; cả bộ 7716/7730 — 12 đỏ có sẵn trên main (11 file chạy lại 88/11 cả hai bên). 4 dạng touch kết quả qua zod của Cake (open-cake 920262f). Còn: S018-10 số thử thật, S018-12 bản gọn.

- 2026-11-26 08:29 PM: <!-- [2026-11-26 08:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 --> **K1 + K2 có mã.** S018-6: migration `066_tenant_delivery_targets`, `setDeliveryTargets` / `tenantTargetsCake`, config_bundle `targets` (lạ ⇒ `ignored`). S018-5: `emitCakeTouch` ở 3 chỗ phát `inbound_forward`, không ném lỗi ra đường tin đến; gửi Hub kèm `X-BizCity-Account-Id`, `Idempotency-Key = docKey|version`, `traceparent`. S018-11: `buildFbTouch`, `handleFbInbound` hai đích độc lập (WP theo `accepts_platforms`, Cake theo `targets`). Test: `cake-touch-emit.test.ts` 5/5, `bizcity-touch.test.ts` 8/8, `fb-inbound.test.ts` 10/10, các bộ liên quan 164/164; tsc không lỗi mới (29 lỗi cũ trong test). Chạy cả bộ song song bị hết giờ ⇒ 4 file route đỏ do tải; chạy riêng đạt 30/30 cả nhánh lẫn main.

- 2026-11-26: chủ — máy kết nối gọn nhưng **đủ năng lực kênh** (danh bạ, nhóm, tên, ảnh, mọi năng lực Zalo / FB) ⇒ thêm S018-13; S018-12 đóng gói gọn dùng chung mã kênh nên có đủ S018-13.

- 2026-11-26: chủ — Tự cài chỉ cần zca + fbchat để nối Zalo / FB, không có trợ lý / agent ⇒ S018-12 là **bản đóng gói gọn**, không phải Cell đầy đủ bị tắt bớt.

- 2026-11-26: thêm S018-11 (Facebook cá nhân) và S018-12 (chế độ độc lập cho Open CRM Tự cài) theo chủ: "zalo-hub đã ready fbchat v2; nối vào open-cake + self host zca, fbchat".

- 2026-11-26: mở phase (W0, chỉ tài liệu).
- 2026-11-26: chủ chốt D018-1…5 theo đề xuất. S018-3/4: `src/hub-sink/bizcity-touch.ts` (+ ULID `eventId`), `events.ts` / `hub-client.ts`; 7 test mới đạt; open-cake thêm 2 fixture Zalo kiểm bằng zod. Chưa nối vào `incoming-message-router` (S018-5, chờ cờ `targets` S018-6). Có sẵn 1 test đỏ ngoài phạm vi (`capabilities.manifest`, đỏ cả trên main) và 29 lỗi tsc cũ trong test.
