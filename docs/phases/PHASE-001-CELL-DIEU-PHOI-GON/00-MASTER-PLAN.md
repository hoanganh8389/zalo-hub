# PHASE-001 · 00 — Master plan
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — master plan: 7 quyết định chờ chủ, 4 đợt W0–W3 -->

## §1. Đề bài (chủ dự án, 2026-11-12)

1. Bỏ việc bot hỏi "Bạn cho mình userId của @…" — không cần thiết.
2. Tối ưu tool builtin của cell: chỉ giữ tool thường dùng, đơn giản; tận dụng năng lực agentic của LLM provider thay vì cell tự đẻ agent, agent quest… Cell **điều phối và dùng tool có sẵn**; việc agentic sau này **handoff cho MCP**, không phải việc của cell.
3. Liệt kê tool / lớp làm cell mất mượt, vấp, bị đánh giá ôm đồm.

## §2. Sự thật đọc mã (tóm tắt — chi tiết và `file:line` ở [10](10-AS-IS-AUDIT.md))

- Xin uid là do **thiếu dữ liệu**: parser bỏ `mentions` (`zalo-message-parser.ts:206`), `get_group_info` không trả tên (`get-group-info-tool.ts:27-35`), `tag_member` bắt buộc `memberId`.
- 117 tool builtin trong 9 tệp catalog, cộng tool MCP site.
- Sáu lớp ngoài vòng agent ≈ 30 nghìn dòng; ba lớp nặng nhất đã có công tắc env mặc định `on`: `QUEST`, `TOOL_ROUTER`, `CLARIFY` (`tool-router/tool-capability.ts:31-47`). ⇒ **bước đầu tắt được bằng cấu hình, chưa cần sửa mã**.

## §3. Quyết định chờ chủ

| ID | Câu hỏi | Đề xuất |
|---|---|---|
| D001-1 | Luật tối thượng R-AGENTIC-CELL / R-PROMPT-CHAIN / R-DISPATCH đang yêu cầu Orchestrator–Workers và Gate Engine **trong cell**. Sửa luật theo hướng "cell điều phối, agentic ở MCP"? | **Có.** Sửa ở `docs/rules/` phía plugin, ghi phiên bản mới; không gỡ mã trước khi luật đổi (thứ tự Charter > trục > vận hành). |
| D001-2 | Tag: chấp nhận phân giải tên → uid bằng mã (mention tin đến + lịch sử + `getGroupInfo`), không bao giờ hỏi uid? | **Có** ([20 §2](20-KIEN-TRUC.md)). |
| D001-3 | Bộ lõi 19 + 10 cho chủ ([20 §3](20-KIEN-TRUC.md)) là bộ mặc định? | **Có**, kèm danh sách GỘP / MCP ở [10 §B](10-AS-IS-AUDIT.md). Chủ gạch dòng nào muốn giữ. |
| D001-4 | Tắt mặc định `QUEST`, `TOOL_ROUTER`, `CLARIFY` trên cell thật trong 7 ngày để đo? | **Có**, từng công tắc một, mỗi lần một số Zalo thử trước. |
| D001-5 | Gộp `request_harness` + `request_deep_analysis` + lối vào Quest thành một `delegate_task` sang MCP? | **Có** ([20 §4](20-KIEN-TRUC.md)); runner `native` của harness bỏ. |
| D001-6 | Quest Map / bảng việc nền đã giao cho khách xử lý thế nào khi Quest trong cell tắt? | Giữ màn đọc job cũ (chỉ đọc); job mới do agent ngoài cập nhật qua cùng hợp đồng `job-event`. |
| D001-7 | Phase của cell viết ở `zalo-hub/docs/phases/` (repo zalo-hub) thay cho `core/channel-gateway/docs/` như R-BCB-11 v1.4.2 + `zalo-hub/CLAUDE.md` đang ghi? | **Có** cho việc chỉ đụng mã cell; sửa R-BCB-11 + `CLAUDE.md` cùng đợt, `docs/README.md` trỏ sang đây. |

**Đã chốt 2026-11-12** (chủ: *"sửa luật đi"*) <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — D001-1/-2/-5/-7 chốt, luật đã sửa -->

| ID | Chốt | Ghi ở |
|---|---|---|
| D001-1 | ✅ sửa luật theo hướng "cell điều phối, agentic ở MCP" | R-ASSISTANT-FIRST v1.3 **AF-12**; R-AGENTIC-CELL v1.4; R-PROMPT-CHAIN v2.1; R-DISPATCH v1.1; CANON v1.176; `.github/copilot-instructions.md` + `AGENTS.md` |
| D001-2 | ✅ mã tự lấy uid, không bao giờ hỏi uid | AF-12 (d) |
| D001-5 | ~~✅ một `delegate_task`~~ ⇒ **đổi 2026-11-13: bỏ `delegate_task`**, giữ `request_harness` + `request_deep_analysis`; harness vẫn là MCP ngoài cell, bỏ runner `native` sau khi đo <!-- [2026-11-13 09:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — chủ chốt bỏ delegate_task (AF-12 v1.4) --> | AF-12 (c); R-BCB-12 v1.9 |
| D001-7 | ✅ phase chỉ đụng cell viết ở `zalo-hub/docs/phases/` | R-BCB-11 v1.9; `zalo-hub/CLAUDE.md`; `docs/rules/CELL-RULES.md` |
| D001-3 | ✅ 2026-11-13 bộ lõi 19 + 10 cho chủ là mặc định; danh sách lọc ra ở [20 §3b](20-KIEN-TRUC.md) <!-- [2026-11-13 12:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-3 --> | [20 §3b](20-KIEN-TRUC.md) |
| D001-4, D001-6 | ⛔ còn chờ | — |

## §4. Các đợt (mỗi đợt ≤ 4 bước, R-LEAN-4)

| Đợt | Việc | Bước | Rủi ro |
|---|---|---|---|
| **W0** | Tài liệu (phase này) + đo nền | Census (10) → đo §D của 10 bằng log thật → ghi `evidence/` → chủ duyệt D001-* | không đụng mã |
| **W1** | Bỏ hỏi uid | parser giữ `mentions` → bảng tên→uid + `tag_member(memberName)` → `get_group_info` trả tên + `@Tên` trong câu trả lời thành mention thật → test + ca thật trong nhóm | thấp |
| **W2** | Bộ tool lõi | `toolsForTurn` một hàm → gộp tool cùng họ (`create_text_file`, `send_media`, `group_admin`, `poll`, `book`, `biz_query`, `profile`) → chuyển tool MCP sang site → đo số tool / token / tỉ lệ model tự gọi tool | trung bình — sau cờ `CORE_TOOLSET=on` |
| **W3** | Trả agentic cho MCP | tắt `QUEST` / `TOOL_ROUTER` / `CLARIFY` (cấu hình) → giao việc nền qua `request_harness` / `request_deep_analysis` (không tạo `delegate_task`) <!-- [2026-11-13 09:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — chủ chốt bỏ delegate_task (AF-12 v1.4) --> → đo 7 ngày → gỡ mã C1–C7 theo R-REDUCTION-AUDIT | cao — cần D001-1 |

## §5. Không làm trong phase này

- Không đổi provider / model mặc định (đo trước, đổi sau nếu cần).
- Không đụng batcher, STT, đọc tệp, flood guard, scheduler, outbox, sổ cái.
- Không mở bảng mới, migration mới.
- Không dựng agent ngoài (đích của `delegate_task`) — chỉ hợp đồng và cửa gọi.

## §6. Câu hỏi mở

- Q001-1: model mặc định của lượt chủ đủ gọi tool khi schema còn ~30 tool không? (runbook 2026-10-17 ghi `deepseek-chat` không gọi tool ở prompt ~76k token / hàng trăm tool; chưa ai thử lại ở schema nhỏ) ⇒ ca T001-4.
- Q001-2: MCP agent nhận `delegate_task` là gì — harness OpenClaw ở giai đoạn 2, một agent của provider (Agents API), hay agent của client? Phase này chỉ cần một đích để thử.
- Q001-3: nhóm có bot khác cũng hỏi uid (ảnh chụp, bot "Lê Đình Truyền") — bot đó chạy cell này hay bên khác? Nếu cùng cell thì W1 sửa cả hai.
