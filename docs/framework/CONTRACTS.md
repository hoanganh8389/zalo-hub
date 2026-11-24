# Hợp đồng của Bizcity Central Brain (cell)

<!-- [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — danh mục hợp đồng: nội bộ cell và phía client dùng. -->

Hai loại, một nguyên tắc: **hợp đồng là dữ liệu có phiên bản** (fixture + checksum hoặc JSON trong `contracts/`), mã chỉ là một bên thực hiện. Trong `1.x` chỉ **thêm**; phá vỡ ⇒ tăng major và giữ fixture cả hai. Mỗi hợp đồng phải có ít nhất một test đọc fixture của nó.

## 1. Mục lục tổng (cell · Hub · client) — một nơi

<!-- [2026-10-19 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 D125-12 — bảng hợp đồng chuyển về MỘT file tổng; ở đây chỉ còn phần riêng của cell. -->

Mọi hợp đồng có tên `tên@phiên-bản` (cell ⇄ Hub ⇄ site, plugin) — bản sống, chạy ở đâu, nguồn sự thật, fixture, bậc: **[docs/contracts/CONTRACT-INDEX-v1.md](../../../docs/contracts/CONTRACT-INDEX-v1.md)**. Thêm hoặc đổi hợp đồng ⇒ sửa dòng ở đó (bước 4 dưới đây).

## 2. Nội bộ cell không có tên hợp đồng (không ai ngoài cell đọc)

Hợp đồng nội bộ CÓ tên (`executor-registry@1`, `cell-tool-catalog@1`, `real-payload@1`, `brain-scoreboard@1`, `file-version@1`, `plan@1`, `step-output@1`, `review@1`, `quest-view@1`, `identity@1`…) nằm trong mục lục tổng.

| Hợp đồng | Là gì | Ở đâu | Test |
|---|---|---|---|
| Registry tool 3 cấp | builtin (catalog) · site MCP · kênh; lọc vai × kênh × gói × mode | `src/agent/tools/tool-catalog-*.ts`, `channel-audience.ts`, `tool-class.ts` | catalog tests |
| Persona tool rules | luật dùng từng tool cho model (thang trả lời, họp, ghi âm, gửi thay…) | `src/agent/persona-tool-rules.ts` | eval `evals/` |
| DB của cell | migration đánh số, chỉ thêm (`056_meeting_sessions` mới nhất) | `src/db/migrations/` | `sqlite-migration-guard.test.ts` (đếm bảng) |
| Vết lượt (trace) | `answer_ladder`, `mcp_calls`, bước tool — không UID / SĐT | `src/brain-core/trace/`, `agent_turns` | `answer-ladder-report.test.ts` |

## 3. Thêm hoặc đổi hợp đồng

1. Viết fixture (hoặc JSON hợp đồng) trước mã; tên `<tên>@<major>[.minor.patch]`.
2. `corepack pnpm contracts:checksum` khi fixture đổi; tăng version nếu hình dạng đổi.
3. Một test đọc đúng fixture đó; một ca rác bên cạnh nếu dữ liệu đến từ nền tảng (R-BCB-15).
4. Ghi dòng vào [mục lục tổng](../../../docs/contracts/CONTRACT-INDEX-v1.md) + `brain:scoreboard --write` nếu chỉ số tiến lên.
