# Vòng tiến hoá của Bizcity Central Brain (cell)

<!-- [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — não "luôn tiến hoá, trưởng thành, xử lý tốt prompt người dùng, phối hợp MCP của client" bằng một vòng có bằng chứng. -->

Nền: **R-BCB-10** (tiến hoá có chủ duyệt: vết tư vấn → báo cáo khoảng trống → bản nháp → chủ duyệt; cell không tự sửa ngưỡng, trọng số, dữ liệu client). Tệp này thêm hai luật làm vòng đó **đo được**.

## 1. Vòng

```
 ca thật (tin người dùng / ảnh biên nhận / log)          ◄── nguồn tiến hoá duy nhất có giá trị
      │  che UID · SĐT · URL · mã băm
      ▼
 bằng chứng: contracts/real-payloads/*.json  hoặc  evidence/T…/   (R-BCB-15)
      ▼
 ca kiểm: test đọc payload thật  +  ca eval hành vi model (evals/)
      ▼
 sửa ở ĐÚNG tầng: cell nghĩ (prompt/tool/registry) · client làm (MCP/sổ) · không vá ở kênh
      ▼
 mốc mới: brain:scoreboard --write (R-BCB-16) · executor coded → verified khi có ca thật
      ▼
 sổ bài học (§3)  →  luật mới khi lặp lại lần hai
```

## 2. Luật

| ID | Luật |
|---|---|
| **R-BCB-15 · Dữ liệu nền tảng là dữ liệu chưa tin** | Mọi trường đến từ nền tảng (Zalo, Meta, Woo, trình duyệt, tệp tải lên) phải được **kiểm hình dạng** trước khi dùng; không ghép trường chưa kiểm vào tên, đường dẫn, đuôi tệp, URL, khoá. Mỗi loại tin quan trọng có **một payload thật đã che** trong `contracts/real-payloads/` cùng một ca rác bên cạnh; payload tự viết không phải bằng chứng về nền tảng. Từ chối kiểu "không hỗ trợ" phải ghi **giá trị thật gây lỗi** vào log / biên nhận. Kiểm ở cả cell lẫn client. |
| **R-BCB-16 · Scoreboard không tụt** | Não được đo bằng `brain-scoreboard@1` (mã) và chỉ số lúc chạy thật (`/wp/brain/usage?group=ladder`, `tool_usage`). Trước deploy cell: `brain:scoreboard --check` xanh. Thay đổi làm chỉ số tiến lên thì cập nhật mốc cùng lúc. Tụt có chủ đích phải ghi lý do ở §3. "Có mã + unit" không bao giờ là `verified`. |

Áp dụng cho phối hợp MCP: tool site mới ⇒ một tệp executor (rủi ro, xác nhận, ghi sổ) + luật persona nếu model phải biết khi nào gọi + ca eval "gọi đúng / không gọi khi chưa đồng ý". Tool không qua registry thì não không thấy (R-BCB-3).

## 2b. Hướng dẫn: chat tự nhiên, nhanh, không mất lời

<!-- [2026-10-24 09:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 TC-13/TC-14 — chủ: "Việc treo quá 20p thì nên tự đóng, vì người dùng luôn cần nhanh … Hỏi intent trước khi ghi chú … ghi vào rule, guider phát triển" (ca 2026-10-23 22:31 số 100006) -->

Mục tiêu của mọi lần sửa lượt chat: người dùng nói một lần, được trả lời đúng việc, nhanh. Năm nguyên tắc rút từ ca thật, áp cho mọi tầng của cell:

| # | Nguyên tắc | Kiểm khi review |
|---|---|---|
| **G1 Trạng thái trước, hiểu sau** | Gặp ca "hỏi không ra", soát thứ tự các cổng trước khi chỉnh prompt hay lớp ý định: cổng nào chặn tin trước lớp ý định, và nó dựa vào trạng thái nào. | Có cổng nào chạy trước `runIntent` mà giữ được tin không? Trạng thái nó dựa vào có hạn sống không? |
| **G2 Cổng sớm không nuốt tin chưa rõ** | Cổng sớm (hộp thư việc, thẻ chọn, câu hỏi chờ, ô điền) chỉ giữ câu nó chắc chắn hiểu; câu còn lại đi tiếp qua lớp ý định và Turn Context. | Bộ phân loại từ cố định trả "chưa rõ" thì tin đi đâu? |
| **G3 Không im lặng** | Đường nào cất lời người dùng thay vì trả lời thì phải nói lời đó đi đâu và khi nào được dùng. Không chỗ dùng ⇒ không cất. | Câu trả lời có tên việc / bước / mã không, hay chỉ "Dạ."? |
| **G4 Chờ phải có hạn ngắn** | Mọi trạng thái chờ (việc, câu hỏi, khoá) có hạn sống trong tuning, mặc định ngắn vì người dùng cần nhanh (việc treo: 20 phút). Hết hạn ⇒ đóng, nói ra, tin chạy như thường. | Hạn có trong `tuning-definitions.ts` không? Hết hạn có ai nói với người dùng không? |
| **G5 Đo lời đi mất** | Mỗi đường cất lời có một bộ đếm (`meta.inbox.road`, `notes_unread_closed`) và một chế độ trace (`trace-cell.sh inbox <số>`). Mục tiêu 0; tăng ⇒ thành ca thật của vòng §1. | Chỉ số nằm trong ops-day / scoreboard chưa? |

## 3. Sổ bài học (chỉ thêm)

| Ngày | Ca thật | Bài học | Thành cơ chế |
|---|---|---|---|
| 2026-10-18 | Chủ gửi `Dinh_vi_Tro_ly_so_AI_Zalo.docx`; bot báo "định dạng chưa hỗ trợ" | `propertyExt.ext` của Zalo chứa JSON `{"shouldParseLinkOrContact":0}`; bộ phân tích ghép nó vào tên ⇒ đuôi rỗng ⇒ cell và site cùng từ chối. 5.800 test xanh vì payload test do mình tự viết. Ảnh biên nhận có tên thô nên tìm ra trong một bước. | R-BCB-15 · `contracts/real-payloads/zalo.share-file.junk-ext.json` · `src/zalo/real-payloads.test.ts` · chuẩn plugin `docs/developer/STANDARD.md` §10 (R-ZBF-11) |
| 2026-10-18 | Ghi âm cuộc họp gửi dạng tệp `.m4a` | Tệp ghi âm bị coi là tài liệu "chưa hỗ trợ" và tải bị chặn 20 MB — chỉ tin thoại được chuyển chữ. | `voice/recording-*.ts`, tool `transcribe_recording` (PHASE-0.121 S121-M1) |
| 2026-10-18 | (quy trình) Dấu thời gian ghi vượt giờ thật ba lần trong một ngày | Ước giờ thay vì đọc đồng hồ. | Script vá tự lấy `new Date()`; chạy `date` trước mỗi đợt sửa |
| 2026-10-23 | Số 100006 (22:31–22:56): chủ trả lời câu hỏi của việc nền rồi nhắn "Ok triển đi"; không gì chạy | Việc ở `waiting_approval` không còn câu hỏi mở từ 21:53 vẫn bị coi là "đang chạy". Hộp thư việc chạy trước lớp ý định, bộ phân loại từ cố định trả "chưa rõ" ⇒ hai lời thành ghi chú không bước nào đọc. Lớp ý định và capability không được hỏi. | TC-13 (`notePolicy`, câu ghi chú nêu việc + bước) · TC-14 (`jobLiveness`, đóng sau 20 phút) · `notes_unread_closed` · nguyên tắc G1–G5 (§2b) |
| 2026-10-25 | "Tháng này anh đã lưu những tài liệu gì?" ⇒ "0 dòng khớp" (24 tài liệu trong sổ) | Luật persona đẩy câu liệt kê vào `notebook_search` (tìm nội dung), khớp chữ câu hỏi với tên file; gói `doc_index` bỏ qua `from`/`to`. Sổ cái là cửa vào bộ nhớ, không phải tìm sâu. | R-JOURNAL v1.6 R-JN-28…31 (CANON v1.174) · `journal-index-door.test.ts` · lượt 14173 (19:51): ý định `notebook` 0.96 ⇒ bộ chọn tool chạy `journal_find` ✅ |
| 2026-10-25 | "gửi file này cho anh, tóm tắt cho anh file này nói gì" ⇒ tra danh bạ tên "anh, tóm tắt…" | Một cổng regex chạy TRƯỚC lớp ý định (luồng gửi thay) giành lượt của việc second brain. Cổng sớm phải do model `fast` đọc và mặc định nhường lượt (G2). | `outreach-flow.ts`: lệnh mới chỉ qua model fast; câu nhờ trợ lý tự làm ⇒ `none` |
| 2026-10-25 | 50 × "Model không trả lời khi đọc tài liệu" (`summary_empty`) / 3 h | Sổ token: 97 lời gọi phụ dừng đúng 1024 token, ≈ 970 là suy nghĩ, `err = 0` — model suy luận ăn hết trần cứng 1024 của mục đích `summary`; "Tắt" suy nghĩ chỉ bỏ tham số. Lần đầu sửa theo phỏng đoán (nâng trần trong mã) — vô hiệu vì trần mục đích là MIN. Chủ: "không nên đoán mù". | `scripts/entry-meta-evidence.sh` (bằng chứng trước khi sửa) · `entry-meta-generate.ts` (`json`⇒`fast`⇒`summary`, effort low, 4096) · chủ bỏ trần 1024 của `summary` · [OPS-LESSONS §2](OPS-LESSONS.md) M-1…M-3 |
| 2026-10-25 | Ca vàng chạy thật: "soạn cho anh cái hợp đồng thuê nhà" (20:21) và "nghiên cứu … FPT … rồi xuất Word" (20:23) | Chủ: "khá đúng ý". Hợp đồng: lượt 14178 `cell-flow` (mẫu trong sổ ⇒ model viết ⇒ Word), 0 việc nền. Nghiên cứu: markdown trong chat ⇒ Word, 0 planner (lượt 20:23 chưa có trong trace chụp 20:23:24; lượt 14175/14176 cùng loại: ý định `research`, cổng đóng, `web_search`). | 0.135 T-1 (T-GOLD-2) ✅ · T-2 (T-GOLD-3) ✅ ảnh, trace lượt 20:23 còn chờ |
| 2026-10-25 | Hai phiên build Channel Gateway cùng phút ⇒ `assets/dist` trống ~1 phút | `emptyOutDir` của vite; ai build sau thắng, nguồn vẫn đủ. | báo "đang build / build done" qua tin phiên; `grep -c` chuỗi của mỗi bên trong bundle ([OPS-LESSONS](OPS-LESSONS.md) D-3) |
