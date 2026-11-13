# Luật của cell — bản tóm (đọc trước khi sửa bất cứ gì trong zalo-hub)

> Bản **tóm**, không thay rule gốc. Văn bản gốc Tier 0 ở `bizcity-twin-ai/docs/rules/` và chỉ mục [PHASE-0-CANON](../../../docs/rules/PHASE-0-CANON.md) (v1.142). Lệch nhau ⇒ rule gốc thắng, sửa file này.

<!-- [2026-10-08 11:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 R-BCB-11 — bản tóm luật cell. -->

## 1. Não chúa ở cell — [R-BIZ-CENTRAL-BRAIN](../../../docs/rules/PHASE-0-RULE-BIZ-CENTRAL-BRAIN.md) v1.9

| Luật | Một câu |
|---|---|
| R-BCB-1 | Agent loop, Turn Router, registry tool, prompt, chọn model, ghi nhớ, trace **chỉ ở cell**. |
| R-BCB-2 | Site = dữ liệu + MCP server + adapter + UI cấu hình; Hub = key, hạn mức, sổ kênh, relay. Không bên nào chọn tool hay gọi model cho lượt trả lời. |
| R-BCB-3 | Tool chỉ tồn tại với não khi qua registry của cell (builtin, hoặc `tools/list` MCP). |
| R-BCB-4 | Chỉ nhận lượt từ kênh đã khai định danh + hướng (R-CID-13). |
| R-BCB-5 | PHP TwinBrain/MPR là legacy, đóng băng. |
| R-BCB-6/7 | Dấu tác giả Biz Central Brain giữ ở NOTICE/LICENSE/authorship/log; giữ bản quyền MIT gốc. |
| R-BCB-8 | Cánh tay nối dài: năng lực mở rộng = kịch bản khai ở client (`bizcity-automation`), cell nghĩ, client làm rồi báo lại kèm link; đọc và ghi-chờ-mã vẫn là tool trực tiếp. |
| **R-BCB-9** | **Luật bác sĩ:** Hỏi (điều còn thiếu, tra trước, một câu hỏi gộp ≤ 3 ý/tin (luật chung "hỏi lại đúng một câu"), ≤ 2 vòng) → Hiểu (nói lại một câu khi có hệ quả) → Tìm trong client → Khớp với registry hoặc thông tin client (ngưỡng mặc định 60, chủ chỉnh 40–90; chống chỉ định ⇒ loại; ưu tiên kinh doanh chỉ phá hoà) → Gợi ý ≤ 3 + tool phù hợp (builtin trước, MCP sau). Không máy trạng thái. |
| **R-BCB-10** | **Tiến hoá có chủ duyệt:** vết tư vấn ⇒ báo cáo khoảng trống hằng ngày ⇒ bản nháp đề xuất ⇒ chủ duyệt ⇒ client có thêm dữ liệu. Cell không tự sửa ngưỡng, trọng số, dữ liệu client. Eval `evals/` không được tụt. |
| **R-BCB-11** | <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-7 — v1.9 --> **Phase chỉ đụng mã cell** ở [`zalo-hub/docs/phases/`](../phases/README.md) (giữ chỗ ở `CLAIMS.md`); phase chạm cả site / Hub vẫn ở `core/channel-gateway/docs/` theo [chuẩn thư mục phase](../../../core/channel-gateway/docs/standards/PHASE-FOLDER-STANDARD.md); `zalo-hub/docs/` còn giữ tài liệu kỹ thuật của cell. |
| **AF-12** | <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-1 --> **Cell điều phối, việc agentic ra ngoài cell** ([R-ASSISTANT-FIRST](../../../docs/rules/PHASE-0-RULE-ASSISTANT-FIRST.md) v1.3, đứng trên mọi dòng dưới): một lượt = một vòng agent của provider, model tự gọi tool; không LLM nào trước lượt để phân loại / chọn tool / làm rõ; tool lõi ≤ 30 (chủ) / ≤ 20 (khách); việc nhiều bước ⇒ tool handoff có sẵn `request_harness` / `request_deep_analysis` (AF-12 v1.4, bỏ `delegate_task`) <!-- [2026-11-13 09:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — AF-12 v1.4: bỏ delegate_task -->; không thêm planner / runner / soát / Worker / runner harness trong cell; mã lấy được thì không hỏi — **không bao giờ hỏi userId / UID**. |
| **R-BCB-12** | <!-- [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 doc 102 --> <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-5 --> (v1.9) harness là **dịch vụ MCP ngoài cell**, gọi qua `request_harness` (AF-12 v1.4 bỏ `delegate_task`); runner `native` trong cell bỏ sau khi đo. **Harness là công cụ có trần**, không phải não thứ hai: bậc 3 sau một câu hỏi, chỉ tool đọc qua lát cắt cell, trần việc/số/tenant (cell là nguồn sự thật), 0 thử lại, harness-scope@1. |
| **R-BCB-13** | **Skill là tri thức của client:** SKILL.md ở `core/skills`, cell nhận nhãn qua gói `skills`, thân qua `skills.get`; chủ + nhân sự dùng, chủ/admin sửa, khách không; tầng skill slash/`skill_intent`/`invoke_skill` bỏ hẳn. |
| **R-BCB-14** | **Cell nghĩ, client làm:** cell tư duy · phân tích · đánh giá · điều phối, hạn chế tự làm; trần chung không nâng cho một ca (Excel 200 dòng); vượt trần ⇒ bản giao việc có cấu trúc về add-on client (`bizcity-doc`), timeout phía client, kết quả về đúng chat; harness không tạo file; `sources` của skill chặn cứng ở tool + kiểm link; khớp skill tất định trước model. |
| **R-BCB-15** | <!-- [2026-10-18 02:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 --> **Dữ liệu nền tảng chưa tin:** kiểm hình dạng mọi trường của Zalo/Meta/Woo/tệp tải lên trước khi dùng; không ghép trường chưa kiểm vào tên / đuôi / đường dẫn; mỗi loại tin quan trọng có một payload thật đã che trong `contracts/real-payloads/` + ca rác; từ chối phải ghi giá trị thật gây lỗi. |
| **R-BCB-16** | **Scoreboard không tụt:** `corepack pnpm brain:scoreboard --check` xanh trước deploy; tiến lên thì `--write` cùng thay đổi; "mã + unit" không phải `verified`. Khung: [framework/](../framework/README.md). |
| **R-BCB-17** | <!-- [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 --> **Mọi file có phiên bản** ([R-FILE-VERSION](../../../docs/rules/PHASE-0-RULE-FILE-VERSION.md)): tên `<gốc> - v<n> sửa <yyyymmdd-HHmm>`; mỗi bản ghi yêu cầu / mới / thêm / bỏ / giữ / ghi chú / đã gửi; sửa bằng model ⇒ luôn kèm `historyBlock()` (cả chuỗi v1 → vn + luật không làm mất chỗ đã sửa); mỗi bản một dòng sổ trên site (kho riêng tư, không xoá). Kỹ thuật: [framework/FILE-VERSIONS.md](../framework/FILE-VERSIONS.md). |
| **R-BCB-18** | <!-- [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] --> <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-1 --> (AF-12, 2026-11-12) đích là **model của lượt tự chọn tool** trên bộ tool lõi nhỏ; bộ chọn chung dưới đây chỉ chạy sau công tắc `TOOL_ROUTER` và được gỡ khi PHASE-001 T001-4 đạt. **Chọn tool là việc của brain core, không của từng tính năng:** model không gọi được tool ⇒ bộ chọn chung `src/agent/tool-router/` xếp hạng ứng viên từ registry executor (`intents`), model nhỏ chọn + điền tham số bằng JSON, mã kiểm theo schema thật của tool, R0/R1 cell chạy thật, R2/R3 chỉ ghi nhận cần duyệt; kết quả thật vào lượt model. Tool mới = khai `intents` + câu mẫu là ca kiểm — không regex / luồng riêng. Lưới chung đính chính "đã lưu / ghi / đăng" không có công cụ chạy thật. Khung: [TOOL-ROUTER.md](../framework/TOOL-ROUTER.md). |
| **R-BCB-19** | <!-- [2026-10-21 01:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 --> <!-- [2026-11-12 09:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-1 --> (v1.4, 2026-11-12) Orchestrator–Workers là **hợp đồng của agent MCP ngoài cell**; trong cell còn bản ghi yêu cầu bằng mã, nén phiên, trace, scoreboard, feedback. Bản cũ: **Cell là Agentic AI chuẩn** ([R-AGENTIC-CELL](../../../docs/rules/PHASE-0-RULE-AGENTIC-CELL.md), Tối thượng): Orchestrator = mã, Worker = mắt xích LLM có vai; 5 năng lực × 5 lớp mỗi thứ có chỗ cấu hình + số đo; mọi prompt ⇒ `job-request@1` XML; phiên mới ⇒ `session-compact@1`; Worker trả `step-output@1.2`; `link-trace@1` mọi mắt xích; `handoff@1`; `feedback@1` ⇒ lesson ⇒ skill nháp ở client; `agent-config@1` 3 tầng; `agentic-scoreboard@1` không tụt, mỗi việc ghi "tăng chỉ số nào". Phase: [PHASE-0.127](../../../core/channel-gateway/docs/PHASE-0.127-AGENTIC-CELL-ORCHESTRATOR-WORKERS/README.md). |

## 2. Trục và ranh giới

| Rule | Một câu cho người sửa cell |
|---|---|
| [R-TWIN-AGENT-AXIS](../../../docs/rules/PHASE-0-RULE-TWIN-AGENT-AXIS.md) | Một `runAgentTurn` cho Zalo, TwinChat, /gpt/; bề mặt chỉ là adapter; chủ = người gửi 1-1 có UID bằng "UID chủ tài khoản"; nhóm luôn là khách. |
| [R-VERTICAL-AXIS](../../../docs/rules/PHASE-0-RULE-VERTICAL-AXIS-ZALO-HUB.md) | Cell nhận 100 % tin và làm 100 % AI của lượt trả lời; một việc một đường (R-VA-11); cánh tay không gọi model (R-VA-12). |
| [R-AUTOMATION-PERMISSION](../../../docs/rules/PHASE-0-RULE-AUTOMATION-PERMISSION.md) | Kịch bản chỉ chạy qua cell; `owner_agent` hoặc `guest`; kết quả về đúng người. |
| [R-CONTACT-ID](../../../docs/rules/PHASE-0-RULE-CONTACT-IDENTITY.md) | Người = `(tenant, platform, channel_ref, platform_uid)`; không id trần; UID/SĐT không vào log, trace, prompt. |
| [R-MEMORY-5-95](../../../docs/rules/PHASE-0-RULE-BRAIN-MEMORY-5-95.md) | Cell giữ ≤ 5 % (bộ nhớ làm việc, thang L0–L4); 95 % tri thức ở client qua MCP. |
| [R-LEAN-4](../../../docs/rules/PHASE-0-RULE-LEAN-FOUR-STEP.md) | Mọi việc và mọi màn ≤ 4 bước; đẩy việc về cell, không ngược về PHP. |
| [R-SETUP-4](../../../docs/rules/PHASE-0-RULE-FOUR-STEP-SETUP-AXIS.md) | Kết nối luôn 4 ô; admin cấu hình ①②, thành viên tự nối số/Guru ③④. |

## 3. Quyết định đã chốt hay bị quên

- Không máy trạng thái hỏi-đáp ở cell lẫn site; hỏi lại là hội thoại (đã thử `undo_message` 2 bước và gỡ).
- Thứ tự quyết của não: builtin làm trọn ⇒ làm; ngoài builtin có kịch bản ⇒ "làm theo kế hoạch đã chuẩn bị «tên»"; không có cả hai ⇒ nói thẳng (D91-27).
- Trí nhớ người ở cell theo identity; tài liệu dài, việc, ghi chú ở client (D-1 2026-10-08). Chỉ đẩy fact về site khi người dùng nói rõ "nhớ giúp" hoặc sửa sai (Q-MEM-1).
- Lịch nhắc một nguồn là cell (D-SCH-CELL-1); lịch site là bản chiếu.
- Dashboard cell light-only, đỏ nhạt BizCity, không dark mode.
- Deploy cell: manifest `deploy:manifest:write/check`, không `chown -R`, chờ 15 s rồi mới xét health.
- Stamp `[thời gian thật Johnny Chu - Chu Hoàng Anh]`, không bao giờ tên model; file mới mở bằng header Biz Central Brain.
