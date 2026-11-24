# PHASE-001 · 30 — Trang Tools: công tắc theo kênh và theo người đang nói chuyện🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |🟡 mã xong, chưa chạy trên VPS |
<!-- [2026-11-13 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 — chủ: "tách tab Zalo riêng, kênh khác như Facebook riêng; chủ riêng, khách riêng; tách quản lý nhóm, trợ lý nhóm ra riêng — nhận diện và trả lời trong scope đỡ ảo giác" -->

> **Mockup (chủ duyệt 2026-11-13, cả ba đề xuất §4):** [mockups/PHASE-001-tools-scope-mockup.html](mockups/PHASE-001-tools-scope-mockup.html) — dữ liệu mẫu, có trạng thái đang tải / trống / lỗi / không có quyền, máy tính và điện thoại.
> **Luật:** R-CONFIG-MATRIX (màn cấu hình = một ma trận), R-SETTINGS-4L (sheet lưu, không lưu khi bấm), R-ROUTE (tab / bộ lọc nằm trong URL), R-ERROR-UX, AF-12 (b) mới (gộp chỉ khi cùng đối tượng / bậc / nhóm).

## §1. Vấn đề hôm nay

- Mỗi số có **một** danh sách tắt (`accounts.disabled_tools`). Tắt `web_search` là tắt cho cả chủ, khách và nhóm; muốn khách không tra web mà chủ vẫn tra thì không làm được.
- Trang Tools chia theo **lĩnh vực** (Liên hệ & gửi thay, Bán hàng & đơn…), có chip lọc luồng (PHASE-0.141) nhưng chip chỉ **lọc hiển thị**, công tắc vẫn là một.
- Tool quản trị nhóm (10) và trợ lý nhóm (6) nằm lẫn trong "Chat Zalo" / "Nhóm Zalo", cạnh tool chat 1-1.
- Hệ quả mà chủ thấy: bot nhận làm việc ngoài phạm vi của người đang hỏi (khách hỏi việc của chủ, chat 1-1 gợi ý việc của nhóm) — vì tool đó vẫn bật cho số.

## §2. Thiết kế

**Hai tab theo kênh** (URL `?tab=zalo|other`):

| Tab | Cột (ngữ cảnh lượt) | Nguồn xác định ngữ cảnh lúc chạy |
|---|---|---|
| Zalo | **Chủ / nhân sự** (1-1) · **Khách** (1-1) · **Nhóm** | `flowOfTurn` đã có: `owner_chat` · `care` · `group`, bề mặt `zalo_personal` |
| Kênh khác | **Khách** (Messenger, bình luận Fanpage) | bề mặt `channel` (tài khoản "nhà web" của tenant trả lời) |

**Hàng nhóm theo lĩnh vực**, thêm hai nhóm riêng có nền khác màu: **Quản lý nhóm** (10 tool, chỉ cột Nhóm, chỉ chủ ra lệnh) và **Trợ lý nhóm** (`group_brief` · `group_save` · `group_secretary` · `get_group_info` · `tag_member` · `create_poll`).

**Năm trạng thái ô** (R-CONFIG-MATRIX): bật · tắt · **khoá có lý do** (chỉ chủ / chưa dùng được — bật HARNESS_ENABLED…) · **—** không áp dụng (luồng không có trong `tool-scope`) · đang sửa. Ô khoá và "—" tính từ dữ liệu có sẵn (`tool-scope.data.ts`, `ownerGate`, `turnAvailable`, `available`), trang không lưu bản sao.

**Lưu:** bấm ô chỉ đánh dấu; thanh "N thay đổi chưa lưu · Xem & lưu" mở sheet trước → sau, cảnh báo khi BẬT tool R2 / R3; một lần Lưu.

## §3. Lưu ở đâu — không bảng mới (R-TABLE-FREEZE)

Ghi vào chính `disabledTools` của số, thêm **tiền tố ngữ cảnh**:

| Mục trong danh sách | Nghĩa |
|---|---|
| `web_search` (như hôm nay) | tắt ở **mọi** ngữ cảnh — giữ nguyên ý nghĩa cũ |
| `zalo.customer:web_search` | tắt riêng cho khách Zalo 1-1 |
| `zalo.owner:` · `zalo.group:` · `channel.customer:` | tương tự |

- Cổng ở `listAvailableTools`: tool vắng nếu danh sách có `key` **hoặc** `<ngữ cảnh lượt>:key` (quyền chỉ bớt; không mục nào bật lại được thứ đã tắt ở lớp khác).
- Mục cũ không tiền tố vẫn chạy y như trước ⇒ không cần di trú. Trang mới hiển thị mục cũ là "tắt ở cả ba cột".
- Ngữ cảnh lượt = (bề mặt, luồng) mà `flowOfTurn` đã tính — một hàm thuần, không gọi LLM.

## §4. Câu hỏi chờ chủ

| # | Câu hỏi | Đề xuất |
|---|---|---|
| Q001-14a | Cột "Nhóm" của Quản lý nhóm: là quyền của **chủ khi đứng trong nhóm** (khách trong nhóm không bao giờ thấy). Đồng ý? | Có — đúng cổng `owner_any` hôm nay |
| Q001-14b | Mục cũ (tắt chung) khi mở trang mới: hiện là "tắt cả ba cột", sửa một cột ⇒ tách thành mục có tiền tố? | Có |
| Q001-14c | Tab "Kênh khác" có cần cột **Chủ** (chủ hỏi qua TwinChat / Twin GPT) không? | Chưa — TwinChat / Twin GPT dùng trang riêng; thêm khi có yêu cầu |

## Checklist A — giao diện theo mockup (lớp cài đặt)

| # | Việc | Lớp | Trạng thái |
|---|---|---|---|
| A1 | Hai tab Zalo / Kênh khác, `?tab=` trong URL (F5 giữ) | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A2 | Ma trận: cột ngữ cảnh dính đầu, cột tên dính trái, nhóm thu gọn được | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A3 | Nhóm "Quản lý nhóm" và "Trợ lý nhóm" tách riêng, nền khác màu, có câu phạm vi | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A4 | Năm trạng thái ô, ô khoá có lý do đọc được (tooltip + chữ) | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A5 | Tìm kiếm, chip lọc Đang bật / Đã tắt / Khoá, chú giải; bộ lọc trong URL | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A6 | Bấm ô chỉ đánh dấu; thanh dính đáy "N thay đổi"; Bỏ | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A7 | Sheet "Xem & lưu": trước → sau, cảnh báo R2 / R3, nút Lưu dính đáy, khoá khi đang lưu, lỗi trong sheet (R-ERROR-UX) | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A8 | Bốn trạng thái màn: đang tải · chưa có số · lỗi (mã + gợi ý) · không có quyền | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A9 | Điện thoại: chọn một cột để xem | 3 | 🟡 mã xong, chưa chạy trên VPS |
| A10 | Self-check đọc-only `docs/tools/tools-scope-selfcheck.js` (tab, số cột, số ô khoá, endpoint) | — | 🟡 mã xong, chưa chạy trên VPS |

## Checklist B — mã

| # | Việc | Trạng thái |
|---|---|---|
| B1 | `contextOfTurn(surface, flow)` ⇒ `zalo.owner` · `zalo.customer` · `zalo.group` · `channel.customer` (thuần, có test) | 🟡 mã xong, chưa chạy trên VPS |
| B2 | `listAvailableTools`: vắng khi có `key` hoặc `<ctx>:key` trong danh sách tắt (số / agent / Guru); gate mới trong `TOOL_DROP_GATES` (`deny_ctx`) | 🟡 mã xong, chưa chạy trên VPS |
| B3 | Lưu: PATCH account nhận mục có tiền tố; kiểm tiền tố thuộc 4 ngữ cảnh + key có thật (bỏ mục lạ như hôm nay) | 🟡 mã xong, chưa chạy trên VPS |
| B4 | API trang: mỗi tool trả trạng thái từng cột (bật / tắt / khoá + lý do / không áp dụng) từ `tool-scope` + cổng tool — một nguồn | 🟡 mã xong, chưa chạy trên VPS |
| B5 | Phân loại màn trong `CONFIG-MATRIX-REGISTRY-v1.json` (`matrix`) | ⏭ không áp dụng: `bin/validate-config-matrix.mjs` không quét `zalo-hub/web` |
| B6 | Test: khách Zalo không thấy tool tắt riêng cho khách, chủ vẫn thấy; mục cũ vẫn tắt mọi nơi; persona không nêu tool vắng | 🟡 mã xong, chưa chạy trên VPS |

## Bằng chứng <!-- [2026-11-13 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 -->

- Chủ duyệt mockup + Q001-14a/b/c theo đề xuất (2026-11-13, "tiếp").
- Mã: `src/agent/tools/tool-context.ts` (ngữ cảnh lượt, ô từng ngữ cảnh), cổng `deny_ctx` trong `tool-registry.ts`, nhánh gộp `mergedToolOff` nhận mục có tiền tố, PATCH account nhận `<ngữ cảnh>:<tool>`, `/api/tools` trả `contexts` + `risk`; giao diện `web/src/pages/tools-scope-matrix.tsx` + `tools-matrix-model.ts`.
- Test: `tool-context.test.ts` 7/7, `tools-matrix-model.test.ts` 5/5; bộ liên quan 141/141; `tsc` gốc + web sạch (trừ 2 tệp broadcast của phiên khác); `pnpm run build:web` xong.
- Self-check trình duyệt: `zalo-hub/docs/tools/PHASE-001-tools-scope-selfcheck.js` — **chưa chạy** (cần bản build trên dashboard). Phần UI của `PHASE-0.141-tool-scope-selfcheck.js` đổi sang SKIP trỏ tệp mới.
- Lệch mockup: cột Chủ của Quản lý nhóm là ô bật được (dữ liệu `tool-scope` cho chủ ra lệnh từ chat riêng kèm groupId), không phải "—".
