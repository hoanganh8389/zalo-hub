# Bộ xương Zalo Brain — trục dọc

> **Luật:** [R-BRAIN-SKELETON](../../../docs/rules/PHASE-0-RULE-BRAIN-SKELETON.md) — Tối thượng, v1.0 (2026-10-20). **Hợp đồng máy đọc:** [BRAIN-SKELETON-v1.json](../../../docs/contracts/BRAIN-SKELETON-v1.json). <!-- [2026-10-20 08:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 Q126-14 -->

<!-- [2026-10-20 08:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 — chủ 2026-10-20: "sơ đồ canvas cần được định hình cốt lõi trong bộ tài liệu framework contract về zalo brain. Trục dọc quan trọng nhất, cột xương sống, skeleton của zalo brain". Bản chuẩn của sơ đồ; phân tích ở core/channel-gateway/docs/PHASE-0.126-JOURNAL-LEDGER-BRAIN-INDEX/05. Trạng thái: framework (tài liệu) — luật R-BRAIN-SKELETON chờ chủ chốt (Q126-14). -->

## 1. Sơ đồ
```text
 ① Zalo Brain / TwinChat / Channel Gateway          người dùng nói tự nhiên — Zalo, web, Messenger, Instagram…
                         │
 ② Cell — hiểu · lập kế hoạch · điều phối            ý định · nguồn ngữ cảnh · tạo Job · chọn executor     (nơi duy nhất NGHĨ)
                         │
 ③ JOURNAL — sổ cái & chỉ mục chung  ══ TRỤC DỌC ══  ai · cái gì · ở đâu · thuộc ai · bản nào · trạng thái · việc nào
      Tài liệu (file + phiên bản) · Notebook (memory + RAG + KG) · Twin Sheet (dữ liệu cấu trúc) · Skill registry
                         ⇅
 ④ Workflow Runner (kịch bản, MCP, automation)  ·  Hermes Agent (việc mở, nghiên cứu, nhiều bước)
                         │
 ⑤ Job Ledger + Evidence + Deliverables               tiến độ · bằng chứng · sản phẩm · đánh giá · kinh nghiệm
                         └──► kết quả ghi lại vào ③ và kho tương ứng
```

## 2. Năm luật của bộ xương
1. **Journal là xương sống, không phải cả bộ não.** Nó là chỉ mục + khoá nối; nội dung ở kho của từng loại (file ở kho riêng tư, chunk / vector / đồ thị ở KG-Hub, thân skill ở kho skill, bước chạy ở Job Ledger). Cell giữ ≤ 5 % (R-MEMORY-5-95).
2. **Mọi thứ chủ có hoặc việc đã xảy ra = MỘT dòng có mã gọi lại** (`TL-` tài liệu · `NB-` notebook · `TC-`/`CN-`/… dòng sổ · `SO-` định nghĩa sổ · `KN-` skill · `JB-` việc).
3. **Mọi hợp đồng ghi dữ liệu của não phải khai nó gắn vào trục thế nào**: `kind`, `ref_code`, và các khoá nối dùng chung.
4. **Khoá nối dùng chung (`job-link@1`):** `job_ref` · `source_ref` · `derived_from[]` · `output_refs[]` · `actor` · `version_ref` (+ `step_ref`, `role`, `parent_job_ref`, `conversation_ref`). Nhờ đó một yêu cầu nhiều bước là **một Job tra lại được**, không phải năm nhóm bản ghi rời.
5. **Quyền kiểm ở nguồn (`brain-access@1`):** `decide(tenant_id, owner_id, principal, resource, permission)` cho đọc metadata · nội dung · vector · KG · lấy file · gửi file · ghi · trạng thái. Cell mang principal, site quyết định.

## 3. Năm loại dữ liệu
| Loại | Nguồn thật | Hợp đồng | Dòng | Tìm ưu tiên | Thước |
|---|---|---|---|---|---|
| Tài liệu | kho riêng tư site + journal | `journal-entry` · R-FILE-VERSION · `document.*` | `TL-` mỗi bản | metadata → full-text / vector → KG nếu quan hệ | L1 · L2 · L3 |
| Notebook | site (nguồn, KG) | notebook · `knowledge.search` · `kg.*` | `NB-` + nguồn | index → vector → KG | L1 · L2 · L3 |
| Twin Sheet | journal (dòng) + định nghĩa sổ | `twin-sheet@1` · `twinsheet.*` | dòng nghiệp vụ + `SO-` | lọc · tính · tổng (site cộng) | — |
| Skill | **client** (định nghĩa · bản · quyền); cell giữ registry + bản ghim (BS-9) | skill client + `cell-skill@1` (bản nháp) | `KN-` sự kiện | ý định + quyền + executor | eval · bản |
| Job | cell `assistant_jobs` + journal `JB-` | `job-contract@1.1` · `step-output@1` · `job-event@1.1` · `job-link@1` | `JB-` + dòng con | trạng thái · người giao · thời gian · kết quả | 6 trạng thái |

**L1 · L2 · L3 chỉ là thước trưởng thành của tri thức tài liệu** (instant · đã embed · đã KG), không phải ba cấp của cả hệ. **KG không thay nguồn gốc**: KG cho câu hỏi quan hệ; số liệu và nguyên văn luôn lấy từ thẻ / đoạn / file.

## 4. Vòng khép kín — một Job
NHẬN (dòng `TL-` v1, sha256, người gửi, nhóm, liên hệ) → NHỚ (L1, L2 khi có chữ, gắn notebook bằng con trỏ) → HIỂU (`plan@1`, dòng `JB-`) → LÀM (executor; dòng sổ, lịch nhắc sau xác nhận) → BÁO CÁO (`job-result@1`, biên nhận có mã) → HỌC (`skill.lesson`, duyệt, bản mới). Cả sáu bước mang cùng `job_ref`; tra lại được từ Zalo hoặc BrainLedger sau khi hội thoại kết thúc.

## 5. Bề mặt
Chat là cửa vào mặc định. **BrainLedger** (TwinChat, tab mặc định của visualize panel) là nơi chủ nhìn toàn cảnh và quản trị bộ não; mở được từ Zalo bằng link một lần. CRM là bề mặt phụ (quản lý nhiều Zalo Brain), không có sổ cái.

## 6. Hợp đồng của bộ xương (mục lục: docs/contracts/CONTRACT-INDEX-v1.md)
| Hợp đồng | Bậc | Nơi |
|---|---|---|
| `journal-entry` 1.1.0 (→ 1.2.0) · `journal-kinds` 1.1.0 (→ 1.3) | code (1.1) · doc (1.2) | `core/kg-hub/contracts/` |
| `doc-register` 1.0.0 | code | `core/kg-hub/contracts/DOC-REGISTER-v1.json` |
| `twin-sheet` 1.0.0 | code | 0.123 |
| `job-contract` 1.1.0 · `step-output` 1.0.0 · `job-event` 1.1.0 | code (cell) | 0.125 |
| `job-link` 1.0.0 · `brain-access` 1.0.0 · `brain-ledger` 1.0.0 · `doc_index` 3 | doc | 0.126 docs 15 · 25 · 30 · 00 |
