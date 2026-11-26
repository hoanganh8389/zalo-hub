# Thư mục phase của cell (zalo-hub)
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — mở docs/phases/ trong repo zalo-hub theo khuôn open-ketoan: mỗi phase một thư mục, một checklist, một bảng giữ chỗ -->

Mỗi phase là **một gói việc** có thư mục riêng: kế hoạch, sự thật đọc mã (`file:line`), kiến trúc đích, checklist con, kế hoạch kiểm, bằng chứng.

Trước đây lộ trình của cell nằm ở `core/channel-gateway/docs/PHASE-0.xx-…/` của plugin `bizcity-twin-ai` (xem [docs/README.md](../README.md)). Từ PHASE-001, **việc chỉ đụng mã cell** được viết ở đây, cạnh mã; việc chạm cả site / Hub vẫn mở phase phía plugin và dẫn chéo sang.

**Việc đang có người nhận:** [CLAIMS.md](CLAIMS.md) — giữ chỗ phải vào `main` trước khi code.

## Khuôn một thư mục phase

| Tệp | Có khi nào | Ghi gì |
|---|---|---|
| `README.md` | luôn | trạng thái, mục tiêu một câu, bảng tài liệu, trả lời ngắn |
| `00-MASTER-PLAN.md` | luôn | sự thật đọc mã, quyết định `D###-n` chờ chủ, các đợt W0…Wn, câu hỏi mở |
| `10-AS-IS-AUDIT.md` | khi phase sửa thứ đang có | kiểm kê hiện trạng, mỗi dòng dẫn `file:line` và số đo |
| `20-KIEN-TRUC.md` | khi đổi cấu trúc | kiến trúc đích, hợp đồng, thứ được bỏ |
| `40-MASTER-CHECKLIST.md` | luôn | nguồn trạng thái **duy nhất** của việc con `S###-n` + nhật ký |
| `70-TEST-PLAN.md` | khi có mã | ca kiểm, lệnh, kết quả PASS / FAIL / SKIP |
| `evidence/` | khi có bằng chứng | log đã che định danh, kết quả selfcheck, ảnh chụp |

Ký hiệu trạng thái: ☐ chưa làm · 🟡 có mã / tài liệu, chưa đủ tín hiệu · ✅ đủ tín hiệu · ⛔ chờ chủ.

## Danh sách

| Phase | Mục tiêu | Trạng thái |
|---|---|---|
| [017 Facebook cá nhân qua Cell](PHASE-017-FB-CA-NHAN/README.md) | nick Facebook cá nhân vào chung hộp thư, Cell là xương sống, Facebook là adapter (kế hoạch ở phía plugin) | 🟡 mã xong, spike + trọn chuỗi máy dev; nợ S2 E2EE, S5 rớt mạng |
| [001 Cell gọn, chỉ điều phối](PHASE-001-CELL-DIEU-PHOI-GON/README.md) | bỏ câu hỏi xin `userId`; thu bộ tool builtin về nhóm thường dùng; trả việc agentic (quest, harness, planner) cho MCP | 🟡 W0 tài liệu xong, luật sửa 2026-11-12; ⛔ còn D001-3, -4, -6 |
| [018 Cell nói chuyện với Open Cake](PHASE-018-CAKE-TOUCH/README.md) | phát `bizcity_touch@1` song song `inbound_forward` (cờ `targets`), nhận `bizcity_channel_command@1` ⇒ gửi Zalo ⇒ `delivery.updated` <!-- [2026-11-26 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-018 --> | ◐ W1 (builder + route có test; chưa phát thật) |
