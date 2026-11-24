# Kinh nghiệm vận hành cell — triển khai · cấu hình model · tuning · trace lỗi · sửa lỗi

<!-- [2026-10-25 08:32 PM Johnny Chu - Chu Hoàng Anh] chủ: "Update vào framework contract, các tài liệu kinh nghiệm triển khai, kinh nghiệm tuning, tối ưu, kinh nghiệm cấu hình, kinh nghiệm trace lỗi, sửa lỗi." Mỗi dòng dưới đây có ca thật và bằng chứng (lượt / log / sổ token) — không ghi điều chưa kiểm. Chỉ thêm; sửa sai thì gạch và ghi lý do. -->

> Đọc cùng: [EVOLUTION.md](EVOLUTION.md) (vòng ca thật ⇒ bài học, sổ chỉ thêm) · [TOOL-ROUTER.md](TOOL-ROUTER.md) · [../deploy-vps-guide.md](../deploy-vps-guide.md) · luật tối thượng sổ cái [R-JOURNAL §1e](../../../docs/rules/PHASE-0-RULE-JOURNAL.md).
> **Luật làm việc số 0 (chủ, 2026-10-25): không đoán mù.** Trước khi sửa: lấy bằng chứng (log · DB · sổ token · ảnh cấu hình). Không có bằng chứng ⇒ viết script đọc để lấy, rồi mới sửa. Câu "nguyên nhân nhiều khả năng" không phải chẩn đoán.

## 1. Triển khai

| # | Kinh nghiệm | Ca thật / bằng chứng | Cách làm |
|---|---|---|---|
| D-1 | Giao **từng file + sha8**, không nén; file test / docs ghi riêng "không up" | quy ước của chủ | `sha256sum <file> \| cut -c1-8` ngay trước khi giao |
| D-2 | File **dùng chung** bị phiên khác sửa sau khi lập danh sách ⇒ sha trong danh sách cũ sai | 0.137 90-DEPLOY-LIST: 5 file lệch (bootstrap, twin-vault, owner-panel.js, job-result-delivery, persona-tool-rules) | đối chiếu lại toàn bộ sha của danh sách trước khi bàn giao; một file chỉ MỘT dòng (sha mới nhất) |
| D-3 | **Hai phiên build cùng lúc** bundle Channel Gateway ⇒ `emptyOutDir` làm trống `assets/dist` khoảng 1 phút | 2026-10-25 19:53–19:54 (0.137 + 0.139) | báo "đang build" / "build done" qua tin nhắn phiên; sau build `grep -c` chuỗi của mỗi bên trong bundle; upload CẢ thư mục `assets/dist` |
| D-4 | File PHP **mới chưa track** phải lên cùng file `require` nó (bootstrap) | `class-journal-turn-uses.php` + `core/kg-hub/bootstrap.php` | ghi cặp đó cùng dòng ghi chú trong danh sách |
| D-5 | Bước [5/9] của `deploy-cell.sh` (grep chuỗi trong image) là bằng chứng mã mới THẬT nằm trong image | dry-run 19:4x | thêm một chuỗi riêng của đợt vào bước đó khi đợt quan trọng |
| D-6 | Thay container ⇒ `docker logs` chỉ còn log của container mới; bảng DB thì còn | `entry-meta-evidence.sh` 2026-10-25 ~20:0x: phần log trống vì container vừa thay | chạy lại script sau ≥ 30 phút; đọc DB (sổ token) để xem quá khứ |
| D-7 | `deploy:manifest:write` chỉ sau khi deploy xong — nó là ảnh chụp đã lên | `deploy:manifest:check` báo 91 file lệch (gồm của phiên khác) | không ghi manifest thay người deploy |

## 2. Cấu hình model theo mục đích (trang "Mô hình theo mục đích")

**Mục đích nào chạy việc gì** (đọc từ mã, 2026-10-25). Bảng cấu hình đầy đủ + bài học K1–K8 (2026-10-19): [PHASE-0.125 / 10-MODEL-PURPOSES](../../../core/channel-gateway/docs/PHASE-0.125-AGENT-QUEST-PLANNER/10-MODEL-PURPOSES.md).

| Mục đích | Dùng cho | Ở đâu trong mã |
|---|---|---|
| `bot_zalo` | **mặc định** của lượt doanh nghiệp: vòng agent (model gọi tool thật + viết câu trả lời) ở Zalo, Cell Chat | `DEFAULT_TENANT_PURPOSE` (`brain-core/llm/tenant-model.ts`), `message-turn-processor.ts`, `cell-chat-turn.ts` |
| `chat` | chat web (Ask Brain, TwinChat); sổ phí `chat_web` | `ledger-missing-price.ts` |
| `router` | lớp ý định + bộ chọn tool của cell (điều phối) | `tool-router/router-model.ts`, `intent.ts` |
| `fast` (trống ⇒ `router`) | việc nhỏ trả JSON: đọc câu trả lời khi đang chờ, đọc lệnh gửi thay (outreach) | `fastModelOverride` |
| `json` · `fast` · `summary` | đọc tài liệu lúc lưu (entry-meta), thử theo thứ tự đó, chỉ mục có model | `brain-api/entry-meta-generate.ts` |
| `summary` | tóm tắt hội thoại (thread summary) | `conversation/thread-summarizer.ts` |
| `plan` (trống ⇒ model của lượt) | lập kế hoạch việc nền | `planModelOverride` |
| `vision` | đọc ảnh | `runVision` |

| # | Kinh nghiệm | Bằng chứng | Cách làm |
|---|---|---|---|
| M-1 | **Trần token của mục đích là trần CỨNG**: mã lấy giá trị NHỎ NHẤT (`outputCap(tuning, purpose.max_tokens, snapshot)`) — nâng trong mã không qua được | ảnh cấu hình: `summary` trần 1024; mã xin 3000 vẫn bị kéo về 1024 | đổi trần ở trang cấu hình; mã chỉ chọn mục đích khác |
| M-2 | **"Suy nghĩ: Tắt" trên đường OpenRouter / openai-compatible chỉ BỎ tham số**, không ra lệnh tắt — model suy luận vẫn tự nghĩ theo mặc định | `reasoning-options.ts`: off ⇒ `undefined` cho openai-compatible; sổ token: `deepseek-v4.1-flash` "Tắt" nhưng `reasoning_tokens` ≈ 970 / 1024 | việc nhỏ trên model suy luận: xin `reasoningEffort: "low"` tường minh + để trần ≥ 4k (hoặc trống) |
| M-3 | Model suy luận + trần nhỏ ⇒ **câu trả lời rỗng**, không lỗi (`err = 0`, `out = trần`) | 50 × `summary_empty` / 3 h; 97 lời gọi phụ `out = 1024`, `reason ≈ 970` | đọc sổ token (`completion_tokens`, `reasoning_tokens`) trước khi kết luận "model im lặng" |
| M-4 | `router` cần model **nhanh**: lớp ý định có hạn 6 giây; `luna-pro` hay quá hạn ⇒ không có ý định ⇒ rơi về xếp hạng bằng mã | lượt 14165, 14174 (`intent.llm_error … timeout`, `routerModel: openai/gpt-6-luna-pro`) | đặt `router` = model nhanh (vd `deepseek-v4.1-flash`, suy nghĩ Thấp); `luna-pro` để dự phòng |
| M-5 | Hạ `bot_zalo` (vd `luna-pro` ⇒ `luna`) không đổi bộ điều phối (`router`) nhưng đổi **model gọi tool thật** trong vòng agent | lượt 14174–14176 chạy `openai/gpt-6-luna`; ca hợp đồng / nghiên cứu 20:21–20:25 đạt ý chủ | theo dõi bằng số: `baseline-0135.sh` (right-first-time theo loại việc) trước / sau vài ngày |
| M-7 | **deepseek-v4.1-flash không gọi tool** ⇒ chỉ cho vai trả JSON (`router`, `fast`, `json`, `summary`), **không bao giờ** cho `bot_zalo` / `chat` (vòng agent cần gọi tool) | bài học 2026-10-19 (PHASE-0.125 doc 10, K1–K8) | đổi `bot_zalo` thì chỉ trong họ model gọi tool được (luna / luna-pro) |
| M-8 | Mục đích để trống ⇒ dùng model của `chat` ⇒ việc nhỏ chạy model to, chậm (ý định quá 6 giây) | 2026-10-19 và 2026-10-25 (M-4) | mọi mục đích chạy nền phải có model riêng |
| M-6 | "Chỉ dùng chính" (`no_fallback`) tắt dự phòng: model chính lỗi là lượt lỗi | ảnh 2026-10-25: `summary` từng bật | chỉ bật khi có lý do; để lại dự phòng cho việc nền |

## 3. Tuning (khoá ở Cấu hình / env)

| Khoá | Giá trị | Vì sao | Từ |
|---|---|---|---|
| `ENTRY_META_BACKFILL` | **20** tệp / lượt quét (0 = tắt) | tài liệu cũ tự đọc lại để `journal_find` tìm được theo ghi chú (R-JN-28) | chủ 2026-10-25 |
| nhịp quét `SWEEP_MS` | **5 phút** | như trên | chủ 2026-10-25 |
| chừa cho tệp mới `BACKFILL_RESERVE` | **50** suất của trần ngày | tệp cũ dùng chung hàng đọc + trần `ENTRY_META_DAILY_MAX` (200 / số / loại) với tệp gửi hôm nay — second brain trước | 0.137 doc 70 |
| thử lại tệp lỗi | sau **1 h**, ≤ **3** lần / tệp | tệp `failed` không bao giờ được thử lại trước đây | 0.137 B5 |
| lean ratchet | `docs/contracts/CLIENT-LEAN-BUDGET-v1.json` | `lean-scoreboard --check` FAIL ⇒ ghi `growth_log` phần CỦA MÌNH, không nâng trần thay phiên khác | 2026-10-25 12.68 / 12.57 MB |

## 4. Trace lỗi — công cụ (đều CHỈ ĐỌC, chạy trên VPS)

| Script | Trả lời | Ghi chú |
|---|---|---|
| `scripts/trace-cell.sh` | container · image · 8 lượt gần nhất · ý định / cổng việc nền / bộ chọn tool · việc nền | bước 1b: `event intent · quest · tool_router` của từng lượt |
| `scripts/baseline-0135.sh [ngày] [số]` | token / lượt · cổng việc nền · planner · **đúng ngay lượt đầu** theo loại việc × nấc | 2026-10-25: 79.1 % (tài liệu 66.7 %, nghiên cứu 42.9 %) |
| `scripts/gold-0135.sh T-GOLD-2…6 [phút] [số]` | chấm ca vàng trên lượt thật mới nhất | gọi không tham số ⇒ in cách dùng |
| `scripts/entry-meta-evidence.sh [phút]` | mã lỗi đọc tệp · **sổ token lời gọi phụ** (completion vs reasoning) · cấu hình mục đích (SQL `runtime_settings.llm_purposes`) | lời gọi phụ ngoài lượt có `turn_id` = mốc ms (13 chữ số) |
| `src/agent/turn-context/scope-eval.test.ts` | độ trúng của scope (precision@3 · recall@5 · hit@1) trên câu mẫu | local; `SCOPE_EVAL_FILE=` cho bộ câu thật |

| # | Kinh nghiệm | Ca |
|---|---|---|
| T-1 | Câu trả lời của bot nói tên cửa ("lần tra sổ ghi chép…" = `journal.find`) — đối chiếu với `tool_router` trong log trước khi nói "đi sai tool" | 16:23 lượt 14167: chủ thấy "tìm theo notebook", log: `ran journal_find` |
| T-2 | Bộ chọn tool của cell **không lưu tham số** của lần gọi (chỉ tên tool) ⇒ không biết `q` / `layer` đã gửi | 14167 — mở (đề xuất ghi tham số vào `agent_steps` hoặc audit MCP site) |
| T-3 | Mốc thời gian: log `time` là ms UTC; `agent_turns.created_at` UTC; ảnh chat giờ VN (+7) | so 20:21 VN ⇔ 13:21Z |
| T-4 | Trace chụp TRƯỚC khi lượt xong thì không có lượt đó | trace 20:23:24 không có lượt nghiên cứu FPT 20:23 |

## 5. Sửa lỗi — ca đã sửa (2026-10-25)

| Ca | Gốc (có bằng chứng) | Sửa | Ở đâu |
|---|---|---|---|
| "Tháng này anh đã lưu những tài liệu gì?" ⇒ "0 dòng" | luật persona đẩy câu liệt kê vào `notebook_search` (khớp chữ câu hỏi với tên file); gói `doc_index` bỏ qua `from` / `to` | R-JOURNAL v1.6 **R-JN-28…31**: `journal_find` trước, `notebook_search` chỉ tìm sâu, định tuyến bằng model + mô tả tool (không regex); `findInPack` lọc ngày + mới nhất trước + đếm dòng không ngày | `persona-tool-rules.ts`, `notebook-search-tool.ts`, `brain-api/find.ts`, test `journal-index-door.test.ts` |
| "gửi file này cho anh, tóm tắt…" ⇒ tra danh bạ cả câu | đường regex của luồng gửi thay đọc "anh, tóm tắt…" là tên người nhận, chạy TRƯỚC lớp ý định | luồng gửi thay hạ ưu tiên: lệnh mới chỉ do model `fast` đọc; câu nhờ trợ lý tự làm việc ⇒ `none`; không có model fast ⇒ nhường lượt agent | `outreach-flow.ts`, `outreach-intent.ts`, `agent-loop.ts` |
| Tài liệu "Model không trả lời khi đọc" (`summary_empty`) | M-1 + M-2 + M-3 | bộ sinh riêng: `json` ⇒ `fast` ⇒ `summary`, `reasoningEffort: "low"`, 4096, log lý do khi rỗng; chủ bỏ trần 1024 của `summary` | `entry-meta-generate.ts` |
| Tài liệu cũ không bao giờ được đọc | `ENTRY_META_BACKFILL` mặc định 0; `failed` không thử lại | mục §3 | `entry-meta-sweep.ts`, `GET /api/entry-meta/status` |
| "tóm tắt tài liệu marketing tiếng trung" ⇒ 0 dòng | `q` là AND từng chữ (thêm "tóm tắt / đâu đó" là trượt); chữ bỏ dấu không so với tên file slug | site so chữ bỏ dấu với cả `title` (web-76); còn mở: dặn `q` chỉ từ chủ đề + thử lại ít chữ khi 0 dòng | `class-journal-database.php` `q_word_clause` |

## 6. Quy trình (cho người / agent sửa mã)

- Dấu thời gian trong comment = **giờ thật** (`date` trước mỗi đợt sửa) — hôm nay vẫn có lần ghi vượt giờ, đã sửa lại.
- Sửa file của phiên khác: hỏi trước, báo sha sau; file dùng chung: chỉ thêm, không viết lại khối của người khác.
- Không dùng regex từ khoá để định tuyến ý định (R-JN-30, chủ 2026-10-25): việc đó là của model `fast` / `router` + mô tả tool.
