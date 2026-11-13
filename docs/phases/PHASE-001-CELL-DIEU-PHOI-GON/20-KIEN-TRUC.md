# PHASE-001 · 20 — Kiến trúc đích
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — kiến trúc đích: cell điều phối, một vòng agent của provider, bộ tool lõi nhỏ, handoff sang MCP -->

## §1. Cell làm đúng ba việc

```
tin Zalo / TwinChat / GPT
  → [1] nhận + gộp + lọc (giữ nguyên: batcher, allowlist, STT, đọc tệp, flood guard)
  → [2] chọn bộ tool cho lượt: toolsForTurn(role, surface, modes)  — hàm thuần, không gọi LLM
  → [3] MỘT vòng agent của provider (AI SDK streamText, maxSteps) — model tự gọi tool nhiều bước
  → trả lời (giữ nguyên: sanitize, chia đoạn, mention, ghi lịch sử, sổ cái)
```

Không còn bước nào gọi LLM **trước** [3] (phân loại ý định, chọn tool, làm rõ) và không còn bước nào **thay** câu trả lời của [3] trừ một lưới chung (§5).

Tính agentic (lập kế hoạch nhiều bước, tự sửa, gọi nhiều tool liền nhau) là việc của **model của provider** trong vòng [3], hoặc của **agent ngoài cell** qua MCP (§4) — không phải của mã cell.

## §2. Tag thành viên không hỏi uid (W1)

1. **Parser giữ mention của tin đến.** `ParsedMessage.mentions: { uid, name }[]` — `name` cắt từ `text` theo `pos/len` của `data.mentions`. Lượt agent nhận dòng gợi ý dạng `[@Trang Hana = đã biết]`; uid **không** đưa vào văn bản cho model (tránh lộ, tránh model chép sai).
2. **Bảng tên → uid theo nhóm, trong bộ nhớ của lượt**, dựng từ: mention của batch hiện tại → `senderId/senderName` trong lịch sử nhóm đã nạp → `getGroupInfo().currentMems[].dName` (đọc khi cần, có cache ngắn theo `threadId`).
3. **`tag_member` nhận `memberName`, `memberId` thành tuỳ chọn.** Mã tự phân giải tên (khớp không dấu, bỏ hậu tố sau " - "); một kết quả ⇒ tag; nhiều kết quả ⇒ trả `ketQuaLoi` liệt kê ≤ 3 tên để model hỏi **tên**, không bao giờ hỏi uid; không có ⇒ gửi `@Tên` dạng chữ thường và nói rõ đã không gắn được.
4. **`get_group_info` trả id + tên** đúng như mô tả của nó.
5. **Câu trả lời thường có `@Tên` khớp bảng** ⇒ `send-reply-in-parts` gắn mention thật (cùng cơ chế `chenTagLaiVaoDoanDau`, idempotent), để model không cần gọi `tag_member` chỉ để nhắc tên.
6. Luật persona một dòng: "Không bao giờ xin userId / UID của ai; cần tag thì viết @Tên."

## §3. Bộ tool lõi

**Mọi vai (19):** `get_datetime` · `web_search` · `web_fetch` · `read_image` · `product_lookup` · `get_group_info` · `add_reaction` · `send_file` · `send_sticker` · `undo_message` · `tag_member` · `save_memory` · `schedule_task` · `create_word_document` · `create_excel_file` · `create_powerpoint_file` · `create_text_file(format)` · `create_image` · `create_voice`.

**Thêm cho chủ (10):** `list_threads` · `read_thread` · `notebook_search` · `notebook_remember` · `read_document` · `send_document` · `find_recipient` · `send_to_contact` · `open_panel`. (`delegate_task` bỏ — chủ chốt 2026-11-13) <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) -->

**Tool nhóm, chỉ vào schema khi đúng bề mặt / mode** (gộp xong: `book_record(action)` · `biz_query(kind)` · `group_save(action)` · `create_poll(action)`; còn `profile(action)`; giữ tên riêng: 10 tool quản trị nhóm (nhận tên thành viên), 4 `connected_apps_*`, 4 `send_*`). <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) -->

Mọi tool khác ở [10 §B](10-AS-IS-AUDIT.md) mã MCP / NỀN đi qua tool MCP của site (`core/mcp`) hoặc qua `delegate_task`. Một tool vắng khỏi schema thì model **không thấy tên nó** ở đâu cả (mô tả, persona) — giữ đúng luật gate theo tool của `persona-tool-rules.ts`.

## §3b. Danh sách lọc ra khỏi schema lượt chat (D001-3 chốt 2026-11-13)
<!-- [2026-11-13 12:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-001 D001-3 — đối chiếu khoá tool thật trong src/agent/tools/tool-catalog-*.ts -->

Đếm lại từ mã: **106 khoá** trong `tool-catalog-*.ts` (bản audit ghi 117 là đếm sai). "Lọc ra" = không còn **tên riêng** trong schema gửi model. Tool vẫn nằm trong registry nếu mã cell còn gọi.

**A. Ra hẳn khỏi schema — đi MCP của site / dịch vụ ngoài, hoặc qua `delegate_task` (23):**

| Nhóm | Tool | Đi đâu |
|---|---|---|
| Media lâu, tốn tiền | `create_music` · `create_video` · `create_photo_video` | NỀN qua `delegate_task` |
| Mạng xã hội | `scrape_social_data` | MCP |
| Bán hàng R2/R3 | `place_order` · `send_order_payment` | MCP site (Woo) |
| Sổ ghi chú | `learn_document` | MCP `notebook.study` (chỉ khi người dùng bấm "Học sâu", R-FILE-PIPELINE FP-7) |
| Họp / ghi âm | `meeting` · `transcribe_recording` | NỀN |
| Chiêm tinh | `astro_self` | MCP (vertical) |
| Dựng web | `create_landing_page` · `publish_landing_page` · `update_live_page` · `restore_landing_page` · `update_theme_settings` · `update_site_menu` · `change_form_recipient` · `create_website_account` · `set_website_account_role` | MCP site-builder |
| Hợp đồng | `save_contract_template` · `list_contract_templates` · `compose_contract` | MCP |
| Gửi hàng loạt | `broadcast_control` | đường CRM Inbox (PHASE-0.146), không cần trong chat |

**B. Không còn tên riêng — gộp vào một tool có `action` / `format` / `source` (21):**

| Tool gộp | Tool cũ |
|---|---|
| `web_search(source)` | `search_arxiv` · `search_scholar` · `search_github` · `search_stackexchange` · `search_hackernews` · `search_wikipedia` |
| `create_text_file(format)` | `create_markdown_file` · `create_html_file` · `create_csv_file` |
| ~~`send_media(kind)`~~ — **bỏ gộp, giữ 4 tool** <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) --> | `send_product_card` · `send_channel_card` · `send_channel_media` · `send_site_media` |
| `read_document(source document · image · notebooks)`; **`read_file` giữ riêng** — nó mở cho cả khách (channel-audience `ALL`), ba tool kia chỉ phía chủ / nhân sự (`BACK`, mode notebook): gộp khác đối tượng vào một tên làm mọi sổ đăng ký theo tên tool sai một bên <!-- [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 5 + 6 (chủ duyệt 2026-11-13) --> | `document_ocr` · `notebook_digest` |
| ~~`notebook_remember`~~ — **bỏ gộp, giữ cả hai** (chủ chốt 2026-11-13: quan trọng) <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt giữ notebook_remember + journal_note) --> | `journal_note` |
| `send_document` (nhận mảng) | `send_documents` |
| ~~`open_panel`~~ — **bỏ gộp, giữ cả hai** <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) --> | `panel_key_reset` · `delete_document` |
| `book_record(action record · void · export)` — ✅ 2026-11-13, giữ TÊN `book_record` (thẻ ghi sổ từ tài liệu, lưới "nói đã ghi mà không ghi", cổng kiểm đọc tên này); `action` trống = record <!-- [2026-11-13 09:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 8 --> | `book_void` · `book_export` |
| ~~`profile(action)`~~ — **không gộp**: `profile_list` là R0 nhóm read, `profile_propose` là R1 nhóm action; chế độ "Thử bot" giả lập theo nhóm (tool gộp sẽ hoặc giả lập luôn việc đọc, hoặc chạy thật việc soạn) và sổ executor tính sai bậc — cùng lý do giữ `group_brief` riêng <!-- [2026-11-13 09:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 — profile không gộp (R0 read khác R1 action) --> | `profile_propose` · `profile_list` |
| `biz_query(kind)` — ✅ 2026-11-13: `kind` chỉ gồm tool cũ mà người của lượt còn qua đủ cổng (mode sales · orders · customers · stock, gói, tắt) <!-- [2026-11-13 08:51 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 --> | `biz_sales` · `biz_orders` · `biz_customer_find` · `biz_stock` |
| ~~`group_admin(action)`~~ — **bỏ gộp, giữ 10 tool** (chủ chốt 2026-11-13); năm tool thành viên nhận `member` (tên), không đòi UID <!-- [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 --> | `kick_member` · `transfer_group_owner` · `set_group_deputy` · `list_pending_group_members` · `review_pending_member` · `set_group_member_blocked` · `set_group_invite_link` · `rename_group` · `change_group_avatar` · `pin_group_note` |
| `group_save(action save · compile · track)` (R1); `group_brief` (R0, đọc) và `group_secretary` (chỉ chủ) giữ riêng <!-- [2026-11-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 5 + 6 (chủ duyệt 2026-11-13) --> | `group_compile` · `group_track` |
| `create_poll(action)` (giữ tên cũ, xem ghi chú dưới bảng) | `lock_poll` |
| ~~`connected_app(action)`~~ — **bỏ gộp, giữ 4 tool** <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) --> | `connected_apps_read` · `connected_apps_draft` · `connected_apps_approve` · `connected_apps_report` |
| ~~`delegate_task`~~ — **bỏ kế hoạch, giữ 2 tool** <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) --> | `request_deep_analysis` · `request_harness` |

**Ghi chú tên tool gộp** <!-- [2026-11-13 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 3 -->: khi một tool cũ trong họ đủ nghĩa để làm tên chung (`create_poll`, `create_text_file`, `web_search`, `group_secretary`, `read_document`, `open_panel`), giữ tên đó và thêm tham số — tên mới phải đăng ký ở ~20 sổ (quyền gói, đo, phạm vi tool, executor, kênh). Tên mới (`group_admin`, `book`, `profile`, `biz_query`, `send_media`, `connected_app`, `delegate_task`) làm kèm đủ sổ đăng ký trong cùng đợt.

**C. Cell gọi bằng mã, model không thấy (1):** `approve_outbound` — `outreach-flow.ts` gọi khi chủ nói "ok / gửi / huỷ" lúc có nháp chờ.

**Còn giữ tên (61):** 10 tool quản trị nhóm · `journal_note` · `panel_key_reset` · `delete_document` · 4 `connected_apps_*` · `send_product_card` · `send_channel_card` · `send_channel_media` · `send_site_media` · `request_deep_analysis` · `request_harness` · 19 tool mọi vai · 9 tool chủ có sẵn (`list_threads` · `read_thread` · `notebook_search` · `notebook_remember` · `read_document` · `send_document` · `find_recipient` · `send_to_contact` · `open_panel`) · `mcp_site` (cửa tool MCP của site) · `group_secretary` (giữ tên, thành tool `action`). Tool nhóm ở §3 chỉ vào schema khi đúng bề mặt / mode.

Kiểm đếm: 23 + 21 + 1 + 61 = 106 — đếm lại từ cột "Tool cũ" của bảng B (số 52 / 41 trước đây tính cả tool chủ nhà giữ tên như `read_file`, `book_record`, `group_brief`, `group_save`) <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (đếm lại từ bảng) --> (chuyển từ B sang "còn giữ tên" theo chủ chốt 2026-11-13: 10 tool quản trị nhóm, `journal_note`, `panel_key_reset` · `delete_document`, 4 `connected_apps_*`, 4 `send_*`, `request_deep_analysis` · `request_harness`). <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) --> <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt giữ notebook_remember + journal_note) --> <!-- [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 -->

## §4. Handoff việc agentic: `delegate_task`

> **Bỏ kế hoạch này (chủ chốt 2026-11-13):** không tạo `delegate_task`; `request_deep_analysis` và `request_harness` giữ nguyên trong schema. Phần dưới giữ lại làm lịch sử thiết kế. Hệ quả cần chốt lại: nhóm A "NỀN qua `delegate_task`" (media lâu, họp / ghi âm) chưa có đường đi mới; luật R-ASSISTANT-FIRST AF-12 (`.github/copilot-instructions.md`, `docs/rules/PHASE-0-RULE-ASSISTANT-FIRST.md`) còn ghi `delegate_task`. <!-- [2026-11-13 09:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (chủ chốt 2026-11-13: giữ open_panel / connected_apps / send_* riêng, bỏ delegate_task) -->

Một tool, thay `request_harness` + `request_deep_analysis` + lối vào Quest:

```
delegate_task({ goal: string, deliverable?: "answer" | "word" | "excel" | "pptx" | "md", inputs?: string[] /* mã TL-/JB- hoặc id tệp */ })
  → cell ghi một hàng sổ cái (executor "delegate", R1), chuyển yêu cầu tới MCP agent đã cấu hình
  → trả ngay: "Đã giao, mã JB-…; có kết quả em gửi lại" (model nói lại bằng lời của mình)
  → kết quả về qua job_result → deliverFile (R-FILE-VERSION) → đúng người, đúng chat
```

- Cell **không** lập kế hoạch, **không** soát từng bước, **không** hỏi chủ theo trường. Việc đó thuộc agent nhận việc.
- Chưa cấu hình MCP agent ⇒ tool **vắng khỏi schema** (không trả lỗi lúc gọi); model tự làm trong vòng [3] hết khả năng của nó.
- Hợp đồng đầu ra giữ `step-output` / `handoff` hiện có để không phá Quest Map đã giao cho khách; chỉ đổi **ai** chạy các bước.

## §5. Thứ giữ, thứ gỡ

| Giữ | Gỡ (sau khi đo, theo [00 §4](00-MASTER-PLAN.md)) |
|---|---|
| batcher, lọc, STT, đọc tệp, sticker, flood guard, auto tag lại | router ý định + chọn tool trước lượt (C3) |
| scheduler, outbox, sổ cái, hub-sink | thẻ làm rõ, câu hỏi chờ chặn tin mới (C3) |
| deliverFile + phiên bản tệp | planner / runner / review / gate của Quest trong cell (C1) — chuyển cho agent ngoài |
| một lưới chung "khẳng định đã làm mà không có tool chạy" | bốn lưới chuyên biệt còn lại (C5) |
| `toolsForTurn` duy nhất | các lớp cổng chồng nhau (C7) |
| hợp đồng harness (để agent ngoài dùng) | runner `native` trong cell (C2) |

Không xoá thư mục một lần. Mỗi lớp: tắt bằng công tắc → đo 7 ngày → gỡ mã theo R-ORPHAN-FILE / R-REDUCTION-AUDIT (census → cut → prove → record).
