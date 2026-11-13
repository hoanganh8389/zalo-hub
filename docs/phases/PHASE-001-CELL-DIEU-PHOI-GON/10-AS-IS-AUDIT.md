# PHASE-001 · 10 — Kiểm kê hiện trạng
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — audit đọc mã ngày 2026-11-12 (main a1b76d3): userId khi tag, 117 tool builtin, sáu lớp điều phối -->

> Đọc mã trên `main` tại `a1b76d3` ngày 2026-11-12. Số dòng đếm bằng `wc -l`, không tính `*.test.ts`. Cột "Đề xuất" là **đề xuất chờ chủ duyệt**, chưa phải quyết định.

## §A — Vì sao bot xin `userId` khi được nhờ tag

Ca thật (ảnh chụp nhóm, 13:07): người dùng nhờ tag "@Trang Hana - Phiên Bản Số", bot trả "Bạn cho mình userId của @Trang Hana… nhé?". Bot thứ hai trong nhóm cũng hỏi y như vậy.

| # | Sự thật | Chỗ |
|---|---|---|
| A1 | Parser đọc `data.mentions` của tin đến nhưng **chỉ giữ cờ `mentionsMe`**; uid của người được @ trong tin bị bỏ. Model thấy chữ "@Trang Hana" mà không có uid. | `src/zalo/zalo-message-parser.ts:206-207` |
| A2 | `tag_member` bắt buộc `memberId` ("userId của thành viên cần tag"); mô tả dặn "cần biết đúng userId (lấy từ get_group_info nếu chưa biết)". | `src/agent/tools/tag-member-tool.ts:14-16` |
| A3 | `get_group_info` mô tả "danh sách thành viên (id + tên)" nhưng thực tế **chỉ trả id** (`memVerList` cắt `uid_ver`), tối đa 50, không có tên. Model không nối được "Trang Hana" với id nào. | `src/agent/tools/get-group-info-tool.ts:12, 22-35` |
| A4 | Đường tự tag lại người vừa @ bot đã chạy **bằng mã** (biết uid người gửi) — đúng mẫu cần nhân rộng. | `src/zalo/send-reply-in-parts.ts:193`, `src/zalo/message-turn-processor.ts:456` |
| A5 | zca-js có dữ liệu tên: `getGroupInfo` trả `currentMems[].dName` (đang dùng ở `group-admin-lookup.ts` cho cảnh báo flood); tin trong lịch sử nhóm có `senderId` + `senderName`. | `src/zalo/group-admin-lookup.ts` |

**Kết luận:** câu hỏi xin uid là hệ quả của thiếu dữ liệu, không phải của luật. Thêm lời dặn "đừng hỏi uid" không đủ — model vẫn không có uid để gọi tool. Cách sửa ở [20 §2](20-KIEN-TRUC.md).

## §B — Kiểm kê tool builtin (117 khoá)

Nguồn: `key: "…"` trong `src/agent/tools/tool-catalog-*.ts`. Chưa tính tool MCP của site (`site-tool-definitions.ts`) và nhóm export (`tool-catalog-export.ts`, 11 nhóm). Mã đề xuất:
**GIỮ** = ở bộ lõi, có trong schema mặc định · **GỘP** = gộp vào một tool có tham số `action` / `format` · **MCP** = chuyển sang tool MCP phía site / dịch vụ ngoài, cell chỉ gọi · **NỀN** = không vào schema lượt chat, chỉ gọi qua tool handoff · **XOÁ** = bỏ.

### B1. Đọc / tra (15) — `tool-catalog-read.ts`

| Tool | Đề xuất | Lý do |
|---|---|---|
| `get_datetime` | GIỮ | rẻ, hay dùng |
| `web_search` | GIỮ | lõi; đã có chuỗi provider + chế độ `sau` |
| `web_fetch` | GIỮ | lõi |
| `read_image` | GIỮ | lõi |
| `product_lookup` | GIỮ | hay dùng ở nhóm bán hàng |
| `get_group_info` | GIỮ, sửa | trả **id + tên** (A3) |
| `list_threads`, `read_thread` | GIỮ (chủ) | việc thư ký hằng ngày |
| `search_arxiv`, `search_scholar`, `search_github`, `search_stackexchange`, `search_hackernews`, `search_wikipedia` | GỘP → `web_search(source)` hoặc MCP | sáu tool gần giống nhau làm model phân vân; ca 13194 model chọn `search_scholar` rồi lạc đường |
| `scrape_social_data` | MCP | Apify, chậm, ít dùng |

### B2. Hành động / tạo tệp (25) — `tool-catalog-action.ts`

| Tool | Đề xuất | Lý do |
|---|---|---|
| `add_reaction`, `send_file`, `send_sticker`, `undo_message`, `tag_member` | GIỮ (`tag_member` sửa theo §A) | thao tác chat cơ bản |
| `save_memory`, `schedule_task` | GIỮ | lõi |
| `create_word_document`, `create_excel_file`, `create_powerpoint_file` | GIỮ | ba định dạng văn phòng |
| `create_markdown_file`, `create_html_file`, `create_csv_file`, `create_text_file` | GỘP → `create_text_file(format)` | bốn tool cùng nhận chuỗi thô |
| `create_image`, `create_voice` | GIỮ | hay dùng |
| `create_music`, `create_video`, `create_photo_video` | MCP / NỀN | lâu (60–130 s), bất đồng bộ, tốn tiền; đúng kiểu việc nên giao đi |
| `send_product_card`, `send_channel_card`, `send_channel_media`, `send_site_media` | GỘP → `send_media(kind)` | bốn tool gửi thẻ / media gần nhau |
| `place_order`, `send_order_payment` | MCP | việc của site (Woo); bậc R2/R3 |

### B3. Owner Agent (41) — `tool-catalog-owner.ts`

| Nhóm | Tool | Đề xuất |
|---|---|---|
| Sổ ghi chú | `notebook_search`, `notebook_remember`, `read_document`, `read_file`, `send_document` | GIỮ |
| Sổ ghi chú (phụ) | `notebook_digest`, `journal_note`, `document_ocr`, `learn_document`, `send_documents`, `delete_document` | GỘP vào nhóm trên (`read_document` đã OCR; `send_documents` = `send_document` nhận mảng) hoặc MCP (`learn_document` = "Học sâu", R-FILE-PIPELINE: chỉ khi người dùng bấm) |
| Họp / ghi âm | `meeting`, `transcribe_recording` | MCP / NỀN |
| Bảng điều khiển | `open_panel`, `panel_key_reset` | GIỮ `open_panel`; `panel_key_reset` gộp vào nó |
| Sổ Twin Sheet | `book_record`, `book_void`, `book_export` | GỘP → `book(action)` |
| Hồ sơ trợ lý | `profile_propose`, `profile_set_policy`, `profile_list` | GỘP → `profile(action)` |
| Số liệu kinh doanh | `biz_sales`, `biz_orders`, `biz_customer_find`, `biz_stock` | GỘP → `biz_query(kind)` (đọc gói chiếu, R0) |
| Chiêm tinh | `astro_self` | MCP (vertical, chỉ vài khách dùng) |
| Agentic | `request_deep_analysis`, `request_harness` | GỘP → **một** tool handoff `delegate_task` ([20 §4](20-KIEN-TRUC.md)) |
| Ứng dụng kết nối | `connected_apps_read`, `connected_apps_draft`, `connected_apps_approve`, `connected_apps_report` | MCP (Composio đứng sau một cửa `connected_app(action)`) |
| Dựng web | `create_landing_page`, `publish_landing_page`, `update_live_page`, `restore_landing_page`, `update_theme_settings`, `update_site_menu`, `change_form_recipient`, `create_website_account`, `set_website_account_role` | MCP (chín tool của site-builder; một phiên chat hiếm khi cần cả chín trong schema) |

### B4. Quản trị nhóm (10), thư ký nhóm (5), gửi thay (4), bình chọn (2), hợp đồng (3)

| Tool | Đề xuất |
|---|---|
| `kick_member`, `transfer_group_owner`, `set_group_deputy`, `list_pending_group_members`, `review_pending_member`, `set_group_member_blocked`, `set_group_invite_link`, `rename_group`, `change_group_avatar`, `pin_group_note` | GỘP → `group_admin(action, …)`; chỉ vào schema khi lượt là của chủ trong nhóm |
| `group_brief`, `group_save`, `group_compile`, `group_track`, `group_secretary` | GỘP → `group_secretary(action)` |
| `find_recipient`, `send_to_contact`, `approve_outbound`, `broadcast_control` | GIỮ `find_recipient` + `send_to_contact` (model tự gọi); `approve_outbound` giữ cho R2; `broadcast_control` thuộc đường CRM Inbox (PHASE-0.146), không cần trong schema chat |
| `create_poll`, `lock_poll` | GỘP → `poll(action)` |
| `save_contract_template`, `list_contract_templates`, `compose_contract` | MCP |

### B5. Tổng kết số

| | Hiện | Sau đề xuất |
|---|---|---|
| Tool builtin có tên | 117 | **19 lõi mọi vai + 10 thêm cho chủ** ([20 §3](20-KIEN-TRUC.md)) + ~8 tool nhóm có `action`, chỉ vào schema khi đúng vai / bề mặt |
| Tool trong schema một lượt chủ 1-1 (ước) | phần lớn trong 117 + tool MCP site, sau khi router lọc | ≤ 30 |
| Tool cần router trước lượt để lọc | có (`runToolRouter`) | không cần: bộ lõi đủ nhỏ |

Số tool thật trong schema từng lượt phải **đo**, chưa đo ở audit này ⇒ ca T001-3 ([70](70-TEST-PLAN.md)).

## §C — Các lớp làm cell vấp, ôm đồm

Mỗi lớp dưới đây chạy **ngoài** vòng agent của provider: trước lượt (chặn, phân loại, hỏi lại), thay lượt (mã tự gọi tool, mở việc nền) hoặc sau lượt (thay câu trả lời).

| # | Lớp | Quy mô | Móc ở đâu | Gây vấp thế nào | Công tắc sẵn có | Đề xuất |
|---|---|---|---|---|---|---|
| C1 | **Quest / việc nền** — planner, runner, review, gate, replan, Quest Map, hỏi chủ theo trường | `src/jobs/` 13.421 dòng (40+ tệp, `gate/` 4 tệp) | `agent-loop.ts:2202-2252` (`startQuest`) | một câu "làm A rồi B" thành một job có planner + soát + câu hỏi lại + link bản đồ; trễ phút; chủ phải "duyệt"; lượt chat trả lời "đã nhận việc" thay vì làm | `QUEST` (env, mặc định `on`, `tool-capability.ts:41`) | tắt mặc định; việc thật sự dài ⇒ `delegate_task` sang MCP |
| C2 | **Harness / não phải trong cell** | `src/harness/` 3.833 dòng | tool `request_harness`, runner `native` | thêm một vòng agent thứ hai trong chính tiến trình cell, có cầu dao, hàng chờ, trần tenant riêng | tuning `HARNESS_ENABLED`, `HARNESS_RUNNER` | giữ hợp đồng, bỏ runner `native`; harness là MCP ngoài cell |
| C3 | **Router ý định + chọn tool + thẻ làm rõ** | `src/agent/tool-router/` 1.238 dòng | `agent-loop.ts:2113` (`runIntent`), `:2328` (`shouldClarify`), `:2356` (`runToolRouter`) | thêm **một lời gọi LLM** trước lượt chính; thẻ "anh muốn A hay B" khi ý định mơ hồ; câu hỏi chờ chặn tin mới (`askBlocksNewRequest`, `:2191`) | `TOOL_ROUTER`, `CLARIFY`, `TOOLSET` (env, mặc định `on`) | tắt khi bộ lõi ≤ 30 tool; model tự chọn |
| C4 | **Mã tự gọi tool thay model** — tra trước, gửi thay, ép tool đầu | `agent/outreach-*.ts` 2.433 dòng; `forced-first-tool.ts` | `agent-loop.ts:1155` (`forcedFirstTool`), `:1832` (`runOutreachFlow`) | sinh ra vì model yếu không gọi tool khi prompt 76k token + hàng trăm tool; mã quyết thay model ⇒ nhiều nhánh đặc biệt, khó đoán | — | sau W2 đo lại tỉ lệ model tự gọi tool; đạt ngưỡng thì gỡ dần |
| C5 | **Năm lưới chặn "nói mà không làm"** | `unbacked-{action,file,ledger,outreach,page}-claim.ts` 646 dòng | `agent-loop.ts:104-107`, `:2598-2611` | thay câu trả lời bằng câu đính chính; luôn thua câu bịa kiểu mới (bài học runbook 2026-10-17) | — | giữ **một** lưới chung "khẳng định đã làm mà không có tool chạy" sau khi bộ tool nhỏ |
| C6 | **Kịch bản / skill probe / persona-tool-rules** | `src/skills/` 5.441 dòng; `scenario-*` trong `tools/`; `persona-tool-rules.ts` 526 dòng | `agent-loop.ts:143, 602-668` | mỗi lượt dò skill, khớp kịch bản, dán luật theo tool vào prompt ⇒ prompt dài, lệch khi tool đổi | — | skill là của client (AC-16): đọc khi được gọi, không dò mỗi lượt; luật theo tool chuyển vào mô tả tool |
| C7 | **Các lớp cổng quyền tool chồng nhau** | `tool-scope*.ts`, `tool-tier.ts`, `tenant-tool-policy.ts`, `site-tool-visibility.ts`, `cell-chat/tool-class.ts` | dựng bộ tool mỗi lượt | năm nơi cùng quyết "tool này có hiện không"; khó biết vì sao một tool vắng | — | một hàm `toolsForTurn(role, surface, modes)` duy nhất |

Tổng các lớp C1–C7: **khoảng 30 nghìn dòng**, so với lõi một lượt (`agent-loop.ts` 2.666 dòng + `channel-turn.ts` 698).

## §D — Điều chưa đo (phải đo ở W0b trước khi gỡ)

1. Số tool thật trong schema của lượt chủ 1-1, lượt khách, lượt nhóm.
2. Token đầu vào trung bình mỗi lượt (runbook ghi ca ~76k token, chưa có trung bình).
3. Độ trễ từ tin tới câu trả lời, p50 / p95, theo ba công tắc `QUEST` / `TOOL_ROUTER` / `CLARIFY`.
4. Tỉ lệ lượt model **tự** gọi tool khi cần (so với mã gọi thay).
5. Số lượt có câu hỏi lại (thẻ làm rõ, xin uid, hỏi chủ theo trường) trên 100 lượt.
