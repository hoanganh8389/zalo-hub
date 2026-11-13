# ADR-0001 — Cổng DB async `src/db/port.ts` (PHASE-0.80 · 0-A1 / 2a-1)

**Trạng thái:** chấp nhận, 2026-09-26. **Track:** A + D (luật P-4). **Thay:** `conversation/database.ts` với `DatabaseSync` đồng bộ dùng chung.

## Bối cảnh
- Nút thắt quy mô số 1 của Libe: mọi truy vấn của mọi tenant chặn event loop (`node:sqlite` đồng bộ, [`60 §3 S1`](../../core/channel-gateway/docs/PHASE-0.80-LIBE-BRIDGE/60-QUALITY-AND-SCALE-ASSESSMENT.md)).
- SW-2 chuyển sang CSDL `zalohub` trên MySQL của WP (D-L29 = a) nhưng **hợp đồng HTTP của cell không được đổi** và pilot 1a/1b vẫn chạy SQLite.
- Track A viết store mới (tenants, outbox, idempotency, journal) song song với Track D chuyển store cũ — hai bên phải cùng một giao diện để không xung đột (R10).

## Quyết định
1. **Một giao diện** `DbPort { get, all, run, exec, withTx, dialect, ping, close }` — mọi hàm trả Promise. Hai driver: `sqlite-driver.ts` (bọc `DatabaseSync`, cache prepared statement, khoá giao dịch bằng promise) và `mysql-driver.ts` (`mysql2/promise` pool ≤ 10, `query` chứ không `execute` để `?` dùng được ở LIMIT/OFFSET).
2. **Mọi store thành `async`**, lan ra caller (agent loop, batcher, routes, scheduler, ~190 file test). Không còn `db.prepare()` ở module scope.
3. **Hai đường đọc đồng bộ giữ nguyên** bằng cache bộ nhớ ghi-xuyên: `runtime_settings` + `account_settings` (`config/settings-cache.ts` → `getTuning()` vẫn sync, gọi ở hàng trăm chỗ) và `account_id → tenant_id` (`tenant/tenant-registry.ts`, O(1) ở đường ghi nóng). Cache nạp lúc `initDatabase()`; SQLite nạp đồng bộ ở lần `getDb()` đầu nên test/CLI không cần `await` khởi tạo.
4. **Migration theo bước có tên**, chạy ở cả hai dialect (`db/migrations/index.ts`, bảng `schema_migrations`): SQLite = schema gốc Libe + `addColumnIfMissing` (nâng cấp tại chỗ DB đang chạy trên VPS); MySQL = schema đầy đủ một bước. Bước `003_read_model_views` chỉ MySQL (view `ro_*` cho Network-admin, D-L30).
5. **Quy ước dữ liệu chung**: thời gian ISO-8601 UTC ms do JS sinh (`nowIso()`), boolean 0/1, JSON chuỗi, `key` bọc backtick, upsert qua `sql.ts::upsertSql` (dịch `EXCLUDED.x` → `VALUES(x)`; `WHERE` của SQLite → `CASE` ở MySQL). `tenant_id` trên mọi bảng theo account, index `(tenant_id, account_id, …)` để chuyển shard (b) không đổi query.
6. **Chọn driver bằng `STORE_DRIVER`**; MySQL bắt buộc `await initDatabase()` và **không** rơi âm thầm về SQLite.

## Hệ quả
- Đổi driver không sửa store; hợp đồng `/wp/*` không đổi (01 §2).
- Chi phí: mọi hàm store là async — diff lớn (đã xong 2026-09-26, 2165 test xanh trên SQLite); MySQL chỉ mới có test bật bằng `ZALOHUB_MYSQL_TEST_URL`, **chưa chạy trên MySQL thật** (G-2a chưa đóng).
- Khác biệt SQLite ↔ MySQL còn lại phải nhớ: `MAX` ↔ `GREATEST`, không subquery trên bảng đang DELETE (đã tính mốc trước), `ONLY_FULL_GROUP_BY` (đã đổi sang subquery đếm), `INSERT OR IGNORE` ↔ `INSERT IGNORE`.
- Cache settings/tenant là theo tiến trình: ≥ 2 cell dùng chung một CSDL phải `refreshSettingsCache()` định kỳ (chưa cần ở 1a/1b vì mỗi cell một DB logic).

## Bị loại
- SQLite/tenant + `AsyncLocalStorage` (T-1): đắt, mỗi chỗ mất ngữ cảnh là một lỗ rò chéo khách.
- PostgreSQL (D-L20): thêm một hệ phải vận hành; MySQL của WP đã có backup.
- Async hoá `getTuning()`: lan ra toàn repo chỉ để đọc bảng vài chục dòng.
