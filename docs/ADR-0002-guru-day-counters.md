# ADR-0002 — Bộ đếm ngày theo Guru `guru_day_counters` + 5 cột uy tín ở Hub (PHASE-0.144 · S144-CELL1 / S144-CELL2)

**Trạng thái:** đề xuất, 2026-10-28 — chờ chủ duyệt (mã đã có, migration `062_guru_day_counters`). **Luật:** R-DATA-STORAGE (cổng Tier 1), R-TABLE-FREEZE, R-DDV-TRACE, R-B2B2C, R-CELL-METER-ONLY. **Thiết kế:** [doc 30 BM-5 / BM-8](../../core/channel-gateway/docs/PHASE-0.144-PLAN-VARIATION-DAYS/30-BRAIN-MASTER-REPUTATION.md), [doc 35 C-BM2 / C-BM3 / C-BM4](../../core/channel-gateway/docs/PHASE-0.144-PLAN-VARIATION-DAYS/35-CONTRACTS-BM.md).

<!-- [2026-10-28 Johnny Chu - Chu Hoàng Anh] PHASE-0.144 — ADR cho bảng mới của cell và 5 cột mới của bảng Hub, theo cổng R-DATA-STORAGE (10 mục). -->

## Bối cảnh

- Chủ (2026-10-27): Guru phải có thống kê **một ngày trả lời bao nhiêu khách, bao nhiêu lời khen / chê**, và tổng khen của Guru **cộng điểm uy tín** cho chủ, tính từ gốc tenant ở cell.
- Trước 0.144, mọi số đo của cell theo **số / tài khoản** (`tool_usage`, `tenant_usage_counters`, `activity-day@1`, `brain-standing@1`); không chỗ nào có `guru_id`. Suy ngược Guru từ binding kênh sau sự việc là sai khi binding đổi.
- Sự kiện khen / chê đã lưu trong `audit_log` (`guru.feedback`, chỉ mã — C-BM3). Nhưng câu hỏi hằng ngày "Guru X hôm nay trả lời bao nhiêu khách" là **đếm theo nhóm** trên lượt chat, không phải sự kiện hiếm — quét `audit_log` / `messages` mỗi lần đọc là sai hình dạng truy vấn.

## Quyết định

### 1. Cell: bảng `guru_day_counters` (migration 062, SQLite + MySQL)

| Mục cổng R-DATA-STORAGE | Phân loại |
|---|---|
| **data_role** | bộ đếm thống kê (derived counters), không phải sổ gốc |
| **criticality** | thấp — sai lệch vài đơn vị không ảnh hưởng tiền / quyền; ảnh hưởng điểm KPI `workday`, `tool_ok`, `first_10_replies` (có trần ngày) |
| **capacity** | 1 dòng / (tenant, ngày, số, Guru): ~ số × Guru × 365. Site 30 số × 3 Guru ⇒ ~ 33k dòng / năm / tenant; dòng ~ 100 byte |
| **consistency** | cộng dồn lúc ghi bằng upsert `x = x + EXCLUDED.x` trong một câu SQL (như `tenant_usage_counters`); không cần giao dịch đa bảng |
| **query shape** | đọc theo `(tenant_id, day)` cho `ops-day` / sổ uy tín (SUM theo ngày, theo Guru); khoá chính `(tenant_id, day, account_id, guru_id)` + index `(day, tenant_id)` cho dọn dẹp |
| **retention** | 400 ngày (cùng ledger-retention), dọn mỗi ngày bởi `repTick` |
| **rebuild / relearnability** | dựng lại được một phần từ `messages` + `tool_usage` + `audit_log guru.feedback` trong thời hạn lưu của chúng; mất bảng chỉ mất thống kê cũ, không mất dữ liệu khách |
| **sensitivity** | thấp — chỉ số nguyên + `account_id` + `guru_id`; **không** tên, nội dung, SĐT, contact (R-DDV-TRACE, R-B2B2C) |
| **storage target** | SQL typed ở cell (DbPort, ADR-0001). Cell không thuộc R-TABLE-FREEZE của site; site **không** thêm bảng (nhận khối `gurus` vào option có sẵn) |
| **CRUD shape** | C/U = upsert cộng dồn lúc ghi (`recordGuruTurn`, `guru.feedback`); R = SUM theo ngày / Guru; D = dọn theo tuổi |

**Bị loại:** (a) thêm cột `guru_id` vào `tool_usage` / `tenant_usage_counters` — đổi khoá chính của bảng quota đang chạy, rủi ro hồi quy hạn mức; (b) đếm từ `audit_log` — sai hình dạng (bảng sự kiện, không có index theo Guru); (c) JSONL / option — cell đã có DbPort, bộ đếm cần upsert nguyên tử.

### 2. Hub: 5 cột mới trên `{base}bizcity_hub_brain_standing` (SCHEMA 1.0.0 ⇒ 1.1.0)

`reputation_365 INT`, `form_30 INT`, `praise_30d INT UNSIGNED`, `complaints_30d INT UNSIGNED`, `missions TEXT` (JSON `{done[], next[]}`), thêm bằng `dbDelta` khi nạp. Không bảng mới: cùng một dòng / tenant / ngày đã có của `brain-standing@1`; `missions` là mảng mã ngắn (≤ 60 + ≤ 3 id theo regex `MISSION_RE`). Retention theo bảng (400 ngày `HISTORY_DAYS`). Bị loại: option theo tenant (5000 tenant × 365 ngày không hợp option).

### 3. Sổ thành tích uy tín: KHÔNG bảng mới

Điểm là dòng `audit_log action=rep.point` (chỉ mã + số, khoá chống trùng `rep:<tenant>:<kind>:<ref>`), tổng hằng giờ ⇒ `brain-standing@2`. Site chỉ đọc qua relay standing; option `bizcity_guru_day_<account>` (31 ngày, chỉ khối `gurus`) cho bảng thành tích Guru.

## Hệ quả

- Bảng thành tích Guru, khối `gurus` của `ops-day@1` và KPI uy tín đọc O(ngày × số × Guru) thay vì quét lượt chat.
- `customers` của một ngày làm việc cộng gộp qua số và Guru ⇒ là **cận trên** (một khách nhắn 2 số tính 2) — chấp nhận cho KPI có trần.
- Nhiều tiến trình cell chung một DB: upsert cộng dồn an toàn; ghi `rep.point` có khoá chống trùng (S144-CELL4 bổ sung khoá ghi).
- Probe sau deploy: `SELECT COUNT(*), MAX(day) FROM guru_day_counters` tăng sau lượt khách; `GET zalo-hub/standing` có `reputation.form_30`.
