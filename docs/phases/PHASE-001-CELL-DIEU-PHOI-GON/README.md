# PHASE-001 — Cell gọn, chỉ điều phối
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — mở phase: bỏ hỏi userId khi tag, thu bộ tool builtin, trả việc agentic cho MCP -->

> **Trạng thái:** 🟡 W0 (tài liệu) xong 2026-11-12 · luật đã sửa 2026-11-12 (D001-1, -2, -5, -7) · ⛔ còn D001-3, -4, -6 <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 -->
> **Mục tiêu:** cell trả lời mượt như một trợ lý bình thường — **một lượt, một model, ít tool, model tự gọi tool** — thay vì một cỗ máy tự lập kế hoạch, tự soát, tự hỏi lại.
> **Phạm vi:** chỉ mã cell (`src/**`, `web/src/**`). Không đụng site PHP, Hub.
> **Mức rủi ro:** W1 thấp (một tool + parser). W2–W3 cao (đổi bề mặt tool và cổng việc nền) ⇒ đi sau cờ, đo trước–sau.
> **Luật:** đã sửa 2026-11-12 — R-ASSISTANT-FIRST v1.3 **AF-12** (cell điều phối, việc agentic ra ngoài cell, không hỏi userId), kéo theo R-AGENTIC-CELL v1.4, R-PROMPT-CHAIN v2.1, R-DISPATCH v1.1, R-BCB-11/12 v1.9 (CANON v1.176).

| Tài liệu | Một câu |
|---|---|
| [00-MASTER-PLAN](00-MASTER-PLAN.md) | sự thật đọc mã, 7 quyết định chờ chủ, 4 đợt W0–W3, câu hỏi mở |
| [10-AS-IS-AUDIT](10-AS-IS-AUDIT.md) | §A vì sao bot xin `userId`; §B kiểm kê 117 tool builtin kèm đề xuất từng tool; §C các lớp làm cell vấp (số dòng, chỗ móc trong `agent-loop.ts`) |
| [20-KIEN-TRUC](20-KIEN-TRUC.md) | kiến trúc đích: bộ tool lõi 19 + 10 cho chủ, tool "nhóm hành động", hợp đồng handoff sang MCP, thứ được gỡ |
| [40-MASTER-CHECKLIST](40-MASTER-CHECKLIST.md) | việc con `S001-*`, nhật ký |
| [30-UI-TOOLS-SCOPE](30-UI-TOOLS-SCOPE.md) | trang Tools: tab Zalo / Kênh khác, ma trận Chủ · Khách · Nhóm, Quản lý nhóm + Trợ lý nhóm tách riêng — mockup chờ duyệt <!-- [2026-11-13 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 --> |
| [70-TEST-PLAN](70-TEST-PLAN.md) | ca kiểm trước–sau: tag không hỏi uid, số tool trong schema, token đầu vào, độ trễ, tỉ lệ model tự gọi tool |

## Trả lời ngắn

- **Vì sao bot hỏi "Bạn cho mình userId của @Trang Hana"?** Không có luật nào bắt hỏi. Model **không có uid** để tag: parser bỏ mảng `mentions` của tin đến (chỉ giữ cờ `mentionsMe`), còn `get_group_info` chỉ trả danh sách id **không kèm tên** dù mô tả nói "id + tên", và `tag_member` bắt buộc `memberId`. Model không nối được tên với id nên hỏi người dùng. Sửa ở mã (W1), không sửa bằng lời dặn.
- **Cell đang ôm gì?** 117 tool builtin (chưa tính tool MCP của site) và sáu lớp điều phối riêng: Quest (`src/jobs`, 13,4 nghìn dòng), harness (3,8 nghìn), router ý định + thẻ hỏi lại (1,2 nghìn), luồng gửi thay bằng mã (2,4 nghìn), năm lưới chặn "nói mà không làm", skill probe. Các lớp này chạy **trước hoặc sau** lượt model, cộng thêm lời gọi LLM, câu hỏi lại và chỗ chặn.
- **Hướng đề xuất:** cell còn ba việc — nhận tin, chọn bộ tool nhỏ cho lượt, gọi đúng một vòng agent của provider (AI SDK, model tự gọi tool nhiều bước). Việc nhiều bước / dài / nghiên cứu sâu ⇒ **một tool handoff** sang MCP (agent ngoài cell), kết quả về qua đường `job_result` đã có.
