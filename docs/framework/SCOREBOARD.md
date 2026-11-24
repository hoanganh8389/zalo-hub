# Scoreboard của Bizcity Central Brain (cell) — `brain-scoreboard@1`

<!-- [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 R-BCB-16 — đo não bằng số, mốc không tụt. -->

Hai tầng: **mã** (đo được ở mọi máy, `corepack pnpm brain:scoreboard`) và **lúc chạy thật** (đọc từ cell đang chạy). Tầng mã có mốc trong [scoreboard.json](scoreboard.json); `--check` đỏ khi một chỉ số ↑ giảm hoặc chỉ số ↓ tăng. Chỉ số `·` chỉ để xem.

## 1. Tầng mã (tự sinh — đừng sửa tay giữa hai dấu)

<!-- scoreboard:start -->
| Chỉ số | Giá trị | Mốc | Hướng | Đo bằng |
|---|---|---|---|---|
| Tệp test | **647** | 647 | ↑ | *.test.ts trong src, web/src, evals, scripts |
| Ca test (it) | **5986** | 5986 | ↑ | số dòng it( trong các tệp test |
| Bộ hợp đồng có checksum | **20** | 20 | ↑ | CHECKSUMS.json dưới contracts/ |
| Fixture hợp đồng | **197** | 197 | ↑ | tệp trong các CHECKSUMS.json |
| Payload thật của nền tảng (R-BCB-15) | **1** | 1 | ↑ | contracts/real-payloads/*.json (đã che UID/SĐT/URL) |
| Executor khai báo | **127** | 127 | ↑ | contracts/executors/*.json |
| Executor có câu mẫu cho bộ chọn tool (TOOL-ROUTER) | **28** | 28 | ↑ | intents.examples trong contracts/executors/*.json |
| Executor có nhóm việc (doc 122 R-REGISTRY-V2) | **127** | 127 | ↑ | group trong contracts/executors/*.json |
| Executor có bằng chứng chạy thật | **8** | 8 | ↑ | status "verified" (evidence/ có ca thật) |
| Tool trong catalog của cell | **102** | 102 | · | key: "…" trong tool-catalog-*.ts |
| Tool chưa có hợp đồng executor | **0** | 0 | ↓ | key catalog không nằm trong cell_tools của executor nào |
| Tool có luật dùng trong persona | **46** | 46 | ↑ | tools: [...] trong persona-tool-rules.ts |
| Ca eval (hành vi model) | **47** | 47 | ↑ | ten: "…" trong evals/eval-cases*.ts |
| Migration DB của cell | **60** | 60 | · | MIGRATIONS trong src/db/migrations/index.ts |
| Năng lực agentic có mã (cờ AGENTIC_STATIC = true) | **3** | 3 | ↑ | src/ops/ops-level.ts AGENTIC_STATIC (cờ bool true) |
| Cổng lọc tool có ghi lý do (G127-12) | **14** | 14 | ↑ | TOOL_DROP_GATES trong tool-registry.ts |
| Mã lỗi của cổng mã giữa mắt xích (PC-4) | **5** | 5 | ↑ | out.push("…") trong gateOfStep (quest-chain.ts) |
| Hợp đồng agentic có fixture (s127) | **3** | 3 | ↑ | tệp trong contracts/fixtures/s127/CHECKSUMS.json |
| Kind điều phối tách được trong sổ (D127-17) | **5** | 5 | ↑ | ORCH_SIDE_KINDS trong orch-kind.ts |
| Cờ agentic = true mà thiếu test gắn nhãn @scoreboard:<cờ> | **0** | 0 | ↓ | cờ true của replan_handled / review_fail_closed / session_compact không có test nhãn |
<!-- scoreboard:end -->

Đọc bảng thế nào:
- **Executor có bằng chứng chạy thật** thấp so với **Executor khai báo** = phần lớn việc mới có mã + unit. Lên `verified` chỉ khi `evidence/` có ca thật (không bao giờ vì test xanh).
- **Tool chưa có hợp đồng executor** phải về 0: mỗi tool model thấy phải có một tệp `contracts/executors/*.json` nói rủi ro, xác nhận, khán giả, ghi sổ.
- **Payload thật** là số ca thế giới thật đã được giữ làm bằng chứng (R-BCB-15); mỗi loại tin quan trọng (file, ảnh, thoại, sticker, nhóm, Messenger) nên có ít nhất một.
- **Ca eval** đo hành vi model (chọn tool, hỏi lại, không đoán); chạy cần khoá LLM — số ca không tụt, tỉ lệ đạt ghi ở `evidence/` mỗi lần chạy.

## 2. Tầng lúc chạy thật (đọc từ cell đang chạy, ghi vào evidence của phase)

| Chỉ số | Hướng | Lấy ở đâu |
|---|---|---|
| Tỉ lệ câu hỏi tài liệu dừng ở T1 (sổ đủ trả lời) | ↑ | `GET /wp/brain/usage?group=ladder` → `t1_share` |
| p50 / p95 thời gian trả lời | ↓ | cùng route → `p50_ms`, `p95_ms` |
| Tool lỗi / tổng lần gọi | ↓ | bảng `tool_usage` (`ok = 0`) theo tenant, 7 ngày |
| Lượt có "đã lưu" mà sổ không có dòng | ↓ (mục tiêu 0) | đối soát `owner-capture` outbox ↔ `journal/find` (selfcheck 0.121) |
| Ca thật mới / tuần (payload hoặc evidence) | ↑ | `contracts/real-payloads/` + `evidence/` của phase |
| Eval: tỉ lệ đạt | ↑ | `corepack pnpm eval` (cần khoá) — ghi số vào evidence |

## 3. Cách dùng

- Trước deploy cell: `--check` cùng `typecheck` + `contracts:check` (xem [README §3](README.md)).
- Một thay đổi làm chỉ số tiến lên ⇒ `--write` trong cùng thay đổi, để lần sau không lùi được.
- Chỉ số tụt có lý do chính đáng (vd gộp hai tool) ⇒ ghi lý do vào [EVOLUTION.md](EVOLUTION.md) §3 rồi mới `--write`.
