# Bộ chọn tool của brain core — TOOL-ROUTER v1

<!-- [2026-10-18 09:53 PM Johnny Chu - Chu Hoàng Anh] Phương án + tiêu chuẩn + hướng dẫn: cell hiểu 100–200 tool khi model chính không gọi được tool. -->

> Luật: **R-BCB-18** ([CELL-RULES](../rules/CELL-RULES.md)). Hợp đồng: `executor-registry@1` thêm trường tuỳ chọn `intents` (chỉ thêm). Mã: `src/agent/tool-router/`. Chỉ số: scoreboard `executors_with_intents` (không được tụt).

## 1. Vấn đề (ca thật 18/10)

Model chính qua provider hiện tại trả `toolCalls: []`: nó không gọi tool, chỉ KỂ là đã làm.

| Giờ | Chủ nói | Model trả lời (bịa) |
|---|---|---|
| 19:47 | "tạo ảnh đi" | "Đang render ảnh chất lượng cao (3 phút)…" |
| 20:28 | "chút nữa đăng lên facebook nhé" | "Nội dung bài viết hoàn chỉnh ✅ Ảnh minh hoạ ✅" |
| 20:31 | "lưu lại ý này trong cuộc họp: …" | "đã lưu vào Biên bản cuộc họp 18/10", "ID: PROJ-1026-AI-COACH" |

Cách vá từng việc bằng một luồng regex riêng (hợp đồng, gửi thay, vẽ ảnh, phiên bản) đúng cho từng việc nhưng **không theo kịp ~100–200 tool**: vá xong việc này lộ ra việc khác. Lỗi gốc nằm ở **khâu chọn tool (intent → registry) của brain core**, nên sửa ở đó, một lần, cho mọi tool.

## 2. Thiết kế

```
tin của chủ / nhân sự (1-1, không cô lập)
  │  luồng riêng của cell (phiên mới, phiên bản, hợp đồng, vẽ ảnh, gửi thay) chạy TRƯỚC — trúng thì trả lời luôn
  ▼
① xếp hạng ứng viên (tool-index.ts — không gọi model, < 1 ms / 200 tool)
     nguồn = registry executor (contracts/executors/*.json: nhãn, rủi ro, xác nhận, intents) × tool THẬT của lượt (mô tả)
     điểm = từ khoá khai báo (+3/chữ) + cặp hai chữ trùng câu mẫu (+2, ≤ 4 cặp) + chữ trùng nhãn/mô tả (+0.5, ≤ 2) · ngưỡng 3 · tối đa 6
② model nhỏ KHÔNG tool chọn (tool-router.ts): JSON {tool | "none", args, ask}; chỉ được chọn trong ứng viên
③ mã kiểm args bằng CHÍNH schema của tool (asSchema(tool.inputSchema).validate) — sai ⇒ thử lại 1 lần kèm lỗi
④ chính sách theo rủi ro của executor:
     R0 (đọc) · R1 (nháp / ghi nội bộ) · tool *_draft      ⇒ CELL CHẠY tool thật
     R2 (gửi ra ngoài / đăng) · R3 (tiền / quyền)            ⇒ KHÔNG chạy; chỉ ghi nhận "cần chủ duyệt, cell chưa làm"
     thiếu tham số bắt buộc                                   ⇒ cell hỏi lại MỘT câu, không gọi model chính
⑤ kết quả THẬT vào đầu tin cuối của lượt model chính: "[CELL ĐÃ CHẠY CÔNG CỤ THẬT …] Kết quả: …" ⇒ model viết câu trả lời theo đúng kết quả
⑥ các lưới chặn thấy "bước" của tool cell đã chạy (không đính chính nhầm việc thật); lưới chung `unbacked-action-claim`
   đính chính "đã lưu / ghi / đăng / cập nhật vào …", "ID: XX-123" khi không công cụ nào chạy thật
```

**Khi nào chạy** (`tool-capability.ts`, sửa ở v1.2): **luôn chạy** khi có ứng viên (xếp hạng < 1 ms; không ứng viên ⇒ không gọi model). Chỉ `TOOL_ROUTER=off` (đường lùi) mới tắt, và khi bị bỏ qua thì có log `kind:"skipped"` kèm lý do. v1 từng tự tắt 24 giờ cho TẤT CẢ khi thấy model gọi tool một lần — sai, vì model như `gpt-5.6-luna` gọi lúc được lúc không (xem §9).

**Không bao giờ định tuyến:** duyệt gửi (`approve_outbound`, `connected_apps_approve`), tiền / quyền / thao tác không đảo ngược (`place_order`, `transfer_group_owner`, `profile_set_policy`, tạo / đổi quyền tài khoản web, `kick_member`, `undo_message`). Tool do luồng riêng sở hữu (`send_to_contact`, `find_recipient`, `compose_contract`, `save_contract_template`, `create_image`) nằm trong `ROUTER_EXCLUDE`.

## 3. Tiêu chuẩn: thêm một tool mới

1. Khai executor như cũ (`contracts/executors/<id>.json`, `cell_tools`, `risk`, `confirm`).
2. **Thêm `intents`** (khuyến nghị cho mọi tool có tác động):
   ```json
   "intents": {
     "examples": ["nhắc anh 8h sáng mai gọi khách", "đặt lịch nhắc họp lúc 3 giờ chiều"],
     "keywords": ["nhắc anh", "đặt lịch", "hẹn giờ", "lời nhắc"]
   }
   ```
   - câu mẫu = giọng người dùng Việt thật (có thể lấy từ ca Zalo thật), 3–8 câu, ≤ 160 ký tự;
   - từ khoá = cụm 1–3 chữ đặc trưng cho việc đó, không dùng chữ chung chung ("làm", "gửi" đứng một mình);
   - không khai ⇒ vẫn chạy được bằng nhãn + mô tả tool, nhưng xếp hạng kém hơn.
3. Chạy `src/agent/tool-router/tool-router.registry.test.ts`: **mỗi câu mẫu phải xếp tool của nó vào top ứng viên**; câu trò chuyện ("chào em", "cảm ơn") không kéo tool nào.
4. `corepack pnpm brain:scoreboard --write` (chỉ số `executors_with_intents` tăng).

Không cần sửa `agent-loop.ts`, không cần regex riêng, không cần luồng mới.

## 4. Hợp đồng

`executor-registry@1` — trường tuỳ chọn mới:

| Trường | Kiểu | Giới hạn |
|---|---|---|
| `intents.examples` | string[] | ≤ 12 câu, 4–160 ký tự |
| `intents.keywords` | string[] | ≤ 24 cụm, 2–40 ký tự |

Chỉ thêm: manifest cũ không có `intents` vẫn hợp lệ.

## 5. Đợt khai báo đầu (16 executor)

`meeting.minutes.save`, `journal.note`, `notebook.remember`, `journal.entry.record`, `schedule.task`, `document.write.create`, `document.sheet.create`, `document.slides.create`, `fb.post.create`, `fb.post.create_photo`, `document.file.send`, `notebook.search`, `document.text.read`, `book.export`, `memory.save`, `web.search.run`.

Đợt sau: các executor còn lại theo nhóm (Zalo nhóm, landing page, research, commerce, Google Sheets/Drive, Gmail).

## 6. Quan sát lúc chạy

Log mỗi lượt: `event: "tool_router"` với `kind` (none / ask / ran / hint), `tool`, `candidates`, `reason`, `model`. Lưới chung: `event: "unbacked_action_claim"`.

```bash
docker logs --since 10m zalo-hub | grep -E '"tool_router"|unbacked_action_claim'
```

`kind:"none", reason:"no_candidate"` lặp lại cho một loại câu = thiếu `intents` cho việc đó → thêm câu mẫu vào executor tương ứng.

## 7. Lượt khách (v1.1, 2026-10-18 10:36 PM)

Cùng bộ chọn, phạm vi hẹp theo R-EXEC-10 (`customerMayUse`):

| Loại tool | Chủ / nhân sự | Khách |
|---|---|---|
| R0 đọc (tìm sản phẩm, giờ, tra web) | chạy | chạy |
| R1 nháp / ghi nội bộ | chạy | chỉ khi executor `scope: thread` (vd ghi nhớ của chính khách) |
| R2 trả lời TRONG chính chat (`in_thread_reply`: thẻ sản phẩm, QR đơn, sticker, thả cảm xúc) | chạy | chạy |
| R2 gửi ra ngoài / đăng công khai | chỉ ghi nhận cần duyệt | không là ứng viên |
| R3 tiền / quyền (đặt đơn) | không bao giờ do bộ chọn chạy | không bao giờ (đặt đơn đi hai bước có xem trước) |
| tool chỉ của chủ (ghi sổ, gửi thay, Facebook…) | — | không bao giờ là ứng viên |

Lời khách là dữ liệu chưa tin: bộ chọn chỉ chọn trong danh sách đã lọc theo vai, tham số kiểm bằng schema, và từng tool vẫn tự kiểm quyền / đơn của chính khách.

## 8. Giới hạn hiện tại

- Một tool mỗi lượt (yêu cầu nhiều bước nối tiếp: model chính vẫn chỉ kể bước sau — đợt sau: chuỗi ≤ 3 bước, mỗi bước kết quả thật làm đầu vào bước kế).
- Thêm một lời gọi model nhỏ khi có ứng viên (không có ứng viên ⇒ không tốn gì).
- Kênh ngoài Zalo cho khách (Messenger qua `channel-turn.ts`) chưa đi bộ chọn.

## 9. Bài học thực tế đợt 1 (18/10 22:30–22:58) → v1.2

| Ca thật | Hiện tượng | Nguyên nhân | Sửa |
|---|---|---|---|
| "lưu lại ý này trong cuộc họp: chốt giá 2 triệu" | log `none / model_none`, ứng viên duy nhất `meeting` | `meeting` là máy trạng thái mở / kết thúc / lưu biên bản, **không có thao tác ghi một ý**; em khai nhầm câu mẫu cho nó. Model nhỏ trả `none` là đúng | `meeting` chỉ giữ việc mở / kết thúc / chốt biên bản; "lưu lại ý này" → `journal.note`; prompt dặn "đọc kỹ mô tả: công cụ chỉ mở / kết thúc phiên không phải công cụ ghi một ý" |
| "tạo file excel danh sách lớp học…" | log **không có dòng `tool_router`** | v1 tự tắt bộ chọn 24 giờ cho mọi số khi một lượt bất kỳ thấy model gọi tool; tắt im lặng | luôn bật; log `skipped` kèm lý do; test cả vòng |
| "tạo đi" (sau cuộc bàn về Excel) | không ứng viên | câu ngắn, xếp hạng chỉ theo câu hiện tại | câu lệnh ngắn kiểu "tạo đi / làm luôn đi / đăng đi" xếp hạng thêm theo tin liền trước; "ok / dạ / cảm ơn" thì không |
| (mọi ca `none`) | không biết model nghĩ gì | log chỉ có `reason` | log `tool_router.raw` (câu trả lời thô của model nhỏ, cắt 320 ký tự) |
| (phát hiện khi viết test) | `recent` bỏ mất tin liền trước | tin của chủ ghi vào lịch sử SAU lượt, `slice(-4,-1)` cắt nhầm | `slice(-4)` |

**Bài học thiết kế:** (1) test đơn vị đạt không chứng minh lượt thật chạy — đã thêm `tool-router-turn-e2e.test.ts` chạy cả `runAgentTurn` với model giả (cell chạy tool thật, khối kết quả đứng trước tin của chủ, lưới chặn đúng, `TOOL_ROUTER=off`); (2) một câu mẫu khai sai là một lỗi nhận diện — khai `intents` phải đọc mô tả tool thật, không suy từ tên; (3) mọi nhánh bỏ qua phải có log.

Test chung dùng `scripts/test-preload.mjs` đặt `TOOL_ROUTER=off` mặc định (test kịch bản có model giả sẵn từng câu trả lời không chịu thêm một lời gọi thừa); test của bộ chọn tự đặt `on` khi cần.

## 10. Đợt 2 (18/10 23:05–23:20) → v1.3 — "30–50 tool ổn, 70–90 tool loạn"

<!-- [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] -->

Nhận định của chủ đúng cả hai vế, log chứng minh:

**Vế 1, cách khai báo registry (lỗi của mã, sửa được ngay):**

| Ca | Hiện tượng | Nguyên nhân | Sửa v1.3 |
|---|---|---|---|
| 12792 "ok, tạo file excel nhé" | model nhỏ `none` | `create_excel_file` và `create_csv_file` **cùng một executor** (`document.sheet.create`) nên chung câu mẫu, **hoà điểm 23 = 23**, cộng 4 tool tạo file khác. Model nhỏ thấy 6 tool gần như giống nhau | chữ riêng trong tên tool (`excel`, `csv`, `word`, `html`…) có trong câu ⇒ +3 (chỉ khi câu đã khớp theo cách khác). Excel giờ trội +3 |
| 12795 "tạo file excel danh sách lớp học…" | args **đã hợp lệ** mà cell vẫn hỏi "có muốn gửi danh sách…" | bộ chọn trả `ask` TRƯỚC khi kiểm args | **kiểm args trước**: hợp lệ ⇒ chạy, bỏ câu hỏi phụ; chỉ hỏi khi thiếu / sai thật |
| 12796 "có" | không ứng viên ⇒ đính chính | không ai nhớ câu cell vừa hỏi | `pending-ask.ts`: nhớ {tool, args, câu hỏi} theo `<account>:<thread>` 15 phút. "có / ok / soạn đi" ⇒ args đủ thì chạy luôn (không gọi model); chủ trả lời bằng dữ liệu ⇒ tool đó đứng đầu ứng viên, model nhỏ thấy câu đã hỏi; "thôi / không" ⇒ bỏ |
| 12793 "tìm kiếm nghiên cứu về dinh dưỡng" | không ứng viên | `web.search.run` thiếu "tìm kiếm / nghiên cứu / tổng hợp"; `research.paper.search` chưa khai `intents` | thêm `intents` cho cả hai |
| 12798 "em soạn mới đi" / "soạn đi" (hợp đồng chưa có mẫu) | rơi khỏi luồng hợp đồng | `SELF_WRITE` chỉ biết "tự soạn / soạn mẫu mới" | thêm "soạn mới", "(em) soạn / viết đi / luôn / giúp / nhé" |

**Vế 2, khả năng suy luận của provider (bù bằng mã, không trông vào model):**

| Ca | Hiện tượng | Sửa v1.3 |
|---|---|---|
| 12794 "lưu lại ý này trong cuộc họp…" | ứng viên đúng (`journal_note` 23 điểm, `meeting` 3), model nhỏ vẫn `none` | **hỏi lại tập trung**: một tool trội (≥ 6 điểm và hơn tool kế ≥ 3) + câu là lời NHỜ (có động từ việc, không phải "đã … chưa?") mà model trả `none` ⇒ hỏi lại MỘT lần chỉ với tool đó (log `tool_router.focus`) |
| 12792 "tạo file excel nghiên cứu chưa…?" | `none` | đúng: câu hỏi tình trạng không bị ép chạy tool (`isRequest` = false) |

**Hai tầng chọn = cách cho 70–90 tool (đã có, nay rõ luật):** tầng 1 là mã xếp hạng toàn registry (< 1 ms) và chỉ đưa **≤ 6** tool cho model nhỏ; tầng 2 là model nhỏ chọn trong ≤ 6 đó. Model không bao giờ phải chọn giữa 90 tool. Muốn tầng 1 đúng thì **tool anh em trong một executor phải tách được bằng tên hoặc từ khoá riêng**. Khi khai một executor nhiều tool, kiểm bằng R5 (`tool-router.registry.test.ts`): câu điển hình của từng tool phải xếp tool đó **đứng đầu và trội**.

**Việc còn mở (v1.4, chưa làm):** model CHÍNH vẫn nhận cả ~97 tool mỗi lượt, và đây là chỗ provider yếu "loạn" nhất. Hướng làm: lượt nào bộ chọn đã có ứng viên thì model chính chỉ nhận nhóm tool đó cộng bộ tool nền. Việc này cần đo trên eval trước khi bật.

**v1.5 / doc 122 W1–W2 (19/10):** executor có `group` + `requires`; bộ chọn và `turn-router` dùng model của mục đích `router`; **lớp ý định** (`intent.ts`) + **bộ tool theo vòng A/B/C** (`toolset.ts`): model chính nhận ≤ 16 tool thay cho cả danh mục, lối ra `more_tools(group)`. **W3:** thẻ làm rõ `clarify.ts` (câu hỏi + ≤ 4 lựa chọn đánh số từ ứng viên thật, vòng xoáy ≤ 2 vòng, chọn bằng số / chữ / "thôi" do mã hiểu). Chi tiết: PHASE-0.120 doc 122 §3–§5, §14. **W6:** ngân sách ngữ cảnh theo cửa sổ nhỏ nhất của chuỗi model (`model-windows.ts`, `context-budget.ts`). **Cầu chì:** lớp ý định / thẻ / bộ tool theo vòng chỉ chạy khi mục đích `router` có model riêng; lỗi liên tiếp ⇒ nghỉ 10 phút. Đường lùi `TOOLSET=off`, `CLARIFY=off`, `MODEL_CATALOG=off`.

Lỗi "Mình đang gặp trục trặc kỹ thuật" (23:15, 23:20) là `runAgentTurn` ném lỗi ở lượt model chính (provider), không phải bộ chọn. Cần log `level 50` của hai lượt đó.

## 11. Đợt 3 (18/10 23:34–23:40) → v1.4

<!-- [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] -->

v1.3 chạy được trên máy thật: Excel (12812, có câu hỏi phụ nhưng args hợp lệ ⇒ vẫn chạy), tìm nghiên cứu (12814 `search_scholar`), nhắc hẹn. Còn hai lỗi:

| Ca | Hiện tượng | Nguyên nhân | Sửa v1.4 |
|---|---|---|---|
| 12810 / 12811 "lưu lại ý này trong cuộc họp…", "lưu vào ghi chú", "lưu ghi chú buổi họp…" | model nhỏ `none`, kể cả khi đã hỏi lại tập trung | **khai câu mẫu SAI tool lần hai**: `journal_note` chỉ **gắn thẻ một TỆP vừa gửi** ("chỉ gọi khi lượt NÀY có tệp"). Model nhỏ đọc mô tả nên từ chối, tức là tầng 2 đã chặn đúng một khai báo sai | các câu "lưu / ghi chú / note lại" chuyển sang `notebook.remember` (`notebook_remember(text, title)`: ghi một ý vào sổ ghi chú hôm nay); `journal.note` chỉ còn câu "gắn thẻ / phân loại file vừa gửi" |
| 12811 và các lượt "Mình đang gặp trục trặc kỹ thuật" | `Upstream error from DeepInfra: The sum of prompt length (136143.0) … should not exceed max_num_tokens (32768)` | (a) OpenRouter đẩy model sang DeepInfra, trần 32k; (b) **bộ tool đầy đủ đã ~20–30 nghìn token** (đo: 62 tool ≈ 64.000 ký tự JSON); lịch sử cắt theo 128k chứ không theo trần thật; (c) câu lỗi này không nằm trong danh sách dấu hiệu tràn ⇒ loại `unknown` ⇒ không cắt, không thử lại | dấu hiệu `max_num_tokens`, `prompt length`; **lượt gọn** (`lean-turn.ts`): đọc trần provider trong câu lỗi, lịch sử ≈ 35% trần đó, model chính chỉ nhận tool liên quan câu đang hỏi (ứng viên bộ chọn + xếp hạng ≤ 10); log `event:"lean_turn"` |

**Luật khai `intents` (bổ sung):** trước khi khai, đọc `description` thật của tool trong mã (không suy từ tên executor). Tool có điều kiện tiên quyết ("chỉ khi có tệp", "chỉ mở / kết thúc phiên") KHÔNG nhận câu mẫu thiếu điều kiện đó.

**Hai tầng tool cho model chính (bước tiếp, chưa bật mặc định):** lượt gọn đã chứng minh model chính trả lời được với ≤ 10 tool. Bật cho MỌI lượt (không chỉ khi tràn) cần eval trước. Đổi lại: giảm ~20–30k token mỗi lượt và giảm "loạn" ở 70–90 tool.

## 12. Ca 19/10 16:45 — một tool xấu làm chết MỌI lượt (lượt 13004)

<!-- [2026-10-19 04:40 PM Johnny Chu - Chu Hoàng Anh] -->

Triệu chứng: sau khi swap image, MỌI tin của chủ ("em làm được gì", "kiểm tra cho anh", "thử lại"…) trả "Mình đang gặp trục trặc kỹ thuật". Log `Lượt agent lỗi từ provider`:
`Invalid JSON schema: regex lookaround is not supported. Found at $.properties.form.properties.recipient_email.pattern` (Azure, `invalid_json_schema`, `param: tools`).

Gốc: `create_landing_page` dùng `z.string().email()`; zod 4 sinh `pattern` có lookahead `(?!…)`. OpenAI / Azure kiểm JSON schema của **toàn bộ tool trong request**: một tool xấu làm chết cả lượt, không riêng lượt dùng tool đó. Tool có từ PHASE-0.118 (17/10); lộ ra khi lượt chạy trên model / nhà cung cấp kiểm schema nghiêm.

Sửa (3 lớp):
1. **Gốc**: `recipient_email` dùng `refine` (không vào JSON schema); cell vẫn từ chối email sai.
2. **Chặn chung** `schema-sanitize.ts`: JSON schema GỬI model được bỏ mọi `pattern` có lookaround (`(?=`, `(?!`, `(?<=`, `(?<!`), kể cả tool MCP của site (schema từ PHP); kiểm đầu vào ở cell vẫn bằng zod gốc. Log `schema_sanitized`.
3. **Tự chữa**: provider vẫn báo `invalid_json_schema` ⇒ thử lại MỘT lần ở chế độ nghiêm (bỏ mọi `pattern` / `format`); log `schema_retry`.

Test: `E14` quét **toàn bộ tool** cell gửi provider không có lookaround; `E15` lỗi schema ⇒ thử lại và trả lời được.

**Luật khai tool mới:** KHÔNG dùng `.email()`, `.uuid()`, `.ipv4()`… (zod 4 sinh regex nâng cao) trong schema tool; dùng `refine` hoặc `z.string()` + mô tả. Test E14 bắt lỗi này.

## 13. Ca 19/10 17:06 — lượt "research rồi làm file word" chết sau 90 giây (lượt 13012)

<!-- [2026-10-19 05:18 PM Johnny Chu - Chu Hoàng Anh] -->

Log `context_budget` của lượt: **systemTokens 24.340 + toolTokens 51.712** (≈ 76k token CỐ ĐỊNH mỗi lượt: 83 tool MCP của site + tool native + system prompt). Chuỗi sự kiện:
bộ chọn tool dùng luna-pro (ô `router` trống) mất 12 giây ⇒ web_search 6 giây ⇒ model chính gọi hai web_fetch (một là PDF 407.369 ký tự) ⇒ **bước 1 đã tốn 128.046 token** ⇒ chạm trần 128k, vòng dừng (`lyDo: chạm trần token`) ⇒ lượt chốt không tool chạy 56 giây ⇒ `AgentTurnTimeoutError: agent turn timeout after 90000ms` (cấu hình "Lượt trả lời" đặt 90.000 ms, mặc định cell là 900.000).
Hệ quả: việc nhiều bước KHÔNG BAO GIỜ làm xong file, vì 76k token cố định ăn gần hết ngân sách trước khi bước tạo file kịp chạy.

Sửa: `heuristicIntent` (intent.ts) — khi ý định bằng model chưa dùng được (ô `router` trống, cầu chì, lỗi, tin cậy thấp), dựng ý định bằng xếp hạng thuần mã (tool đầu ≥ 6 điểm, ≤ 3 nhóm) để vẫn thu hẹp bộ tool; câu mơ hồ giữ bộ đầy đủ. Lối ra `more_tools(nhóm)`. Log `intent source:"heuristic"`.
Việc còn lại (cấu hình / bước sau): điền `router`; nâng "Lượt trả lời" lên ≥ 300 giây; system prompt 24k token cần bóc tách (đề xuất: log kích thước từng khối); kết quả `web_fetch` file lớn (PDF 400k ký tự) cần trần rút gọn riêng; việc nhiều bước thật sự cần W4 (kế hoạch ≤ 5 bước, kết quả bước = mã + bản rút gọn).
