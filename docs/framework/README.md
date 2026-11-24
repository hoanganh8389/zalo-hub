# Bizcity Central Brain — khung của cell (framework v1)

<!-- [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — chủ: "framework contract, các rule, tài liệu kỹ thuật của zalo-hub riêng theo định nghĩa bizcity central brain phía cell … có scoreboard, contract nội bộ và phía client sử dụng; central brain luôn tiến hoá, trưởng thành, xử lý tốt prompt người dùng, phối hợp MCP của client". -->

> Rule gốc (Tier 0): [R-BIZ-CENTRAL-BRAIN](../../../docs/rules/PHASE-0-RULE-BIZ-CENTRAL-BRAIN.md) — bản tóm: [rules/CELL-RULES.md](../rules/CELL-RULES.md). Thư mục này là **khung kỹ thuật** của não ở cell: não là gì, nó hứa gì với ai (hợp đồng), đo nó bằng gì (scoreboard), và nó lớn lên thế nào (vòng tiến hoá). Lệch nhau ⇒ rule gốc thắng.

## 1. Não chúa phía cell là gì

Cell (`zalo-hub`) là **nơi duy nhất nghĩ**: nhận lượt từ mọi kênh, hiểu ý, chọn tool, gọi model, ghi nhớ làm việc, điều phối client làm việc, rồi trả lời. Client (site WordPress + MCP) giữ **dữ liệu và việc làm**; Hub giữ **khoá, gói, hạn mức**.

| Trụ | Não làm | Không làm | Hợp đồng chính |
|---|---|---|---|
| **Hiểu** | vai (chủ / nhân sự / khách) theo định danh, luật bác sĩ (hỏi → hiểu → tìm → khớp → gợi ý), thang trả lời T0–T5 | đoán khi thiếu, hỏi > 1 câu gộp | `twin-agent-turn@1`, `agent-mode-access@1` |
| **Nhớ** | ≤ 5 % bộ nhớ làm việc (L0–L4), sổ tài liệu đọc qua gói | giữ tri thức dài hạn | `projection-pack@1`, `doc-index@2` |
| **Điều phối** | chọn tool qua registry 3 cấp, giao việc cho client qua MCP, theo dõi, tường thuật | tự sản xuất việc vượt trần | `bizcity-mcp-bridge@1.0.0`, `executor-registry@1`, `automation-scenario@1.5.0` |
| **Ghi sổ** | mỗi việc có kết quả ⇒ một dòng sổ (journal) ở client trước, bảng tính là gương | ghi Sheet khi sổ chưa ghi | `owner-capture@1.x`, `journal-kinds@1`, `executor-registry@1.journal` |
| **Tiến hoá** | vết lượt, báo cáo khoảng trống, eval, scoreboard không tụt, payload thật làm bằng chứng | tự sửa ngưỡng / dữ liệu client | `brain-scoreboard@1`, `real-payload@1` |

## 2. Bản đồ tài liệu

| Tệp | Trả lời câu hỏi |
|---|---|
| [CONTRACTS.md](CONTRACTS.md) | Não hứa gì với ai? Hợp đồng nội bộ (chỉ trong cell) và hợp đồng client dùng; phiên bản, fixture, test. |
| [SCOREBOARD.md](SCOREBOARD.md) | Não đang khoẻ cỡ nào? 12 chỉ số đo từ mã + chỉ số lúc chạy thật; mốc không được tụt. |
| [EVOLUTION.md](EVOLUTION.md) | Não lớn lên thế nào? Vòng ca thật → bằng chứng → eval → sửa → mốc mới; R-BCB-15/16; sổ bài học. |
| [../rules/CELL-RULES.md](../rules/CELL-RULES.md) | Luật tóm R-BCB-1…16 + trục. |
| [SKELETON.md](SKELETON.md) | Bộ xương của Zalo Brain là gì? Journal là trục dọc (xương sống, không phải cả não), 5 loại dữ liệu, khoá nối Job, quyền ở nguồn, vòng khép kín 6 bước. <!-- [2026-10-20 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 --> |
| [FILE-VERSIONS.md](FILE-VERSIONS.md) | File cell tạo được sửa thế nào mà không "mù"? R-FILE-VERSION: tên theo bản, sổ phiên bản, lịch sử gửi model, dòng sổ web, kho riêng tư, hướng dẫn thêm luồng mới. |
| [OPS-LESSONS.md](OPS-LESSONS.md) | Vận hành thế nào cho đúng? Kinh nghiệm triển khai, cấu hình model theo mục đích (mục đích nào chạy việc gì, trần cứng, "Tắt" suy nghĩ chỉ bỏ tham số), tuning, công cụ trace chỉ đọc, ca đã sửa có bằng chứng. <!-- [2026-10-25 08:32 PM Johnny Chu - Chu Hoàng Anh] --> |
| [TOOL-ROUTER.md](TOOL-ROUTER.md) | Model không gọi được tool thì não chọn tool thế nào? Bộ chọn chung từ registry (`intents`), chính sách R0–R3, tiêu chuẩn thêm tool mới, log quan sát. |
| [../../contracts/README.md](../../contracts/README.md) · [../../contracts/real-payloads/README.md](../../contracts/real-payloads/README.md) | Fixture hợp đồng · payload thật của nền tảng. |

## 3. Cổng trước mỗi lần giao (cell)

```bash
corepack pnpm typecheck
corepack pnpm contracts:check        # hợp đồng không lệch checksum
corepack pnpm brain:scoreboard --check   # không chỉ số nào tụt so với mốc
corepack pnpm test                   # đỏ có sẵn đã biết phải ghi rõ, không che
```

Đổi mốc (khi thật sự tiến lên): `corepack pnpm brain:scoreboard --write` — commit cùng thay đổi làm nó tiến.
