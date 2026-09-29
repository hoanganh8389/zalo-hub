# MySQL cho zalo-hub — tạo CSDL, backup/restore, cutover (Track D · SW-2)

> Thuộc [PHASE-0.80 doc 15](../../../../docs/PHASE-0.80-LIBE-BRIDGE/15-LANE-D-SW2-MYSQL-DATA-PLANE.md). Không có IP/mật khẩu thật ở đây — chúng chỉ nằm trong `.env` trên VPS và runbook private.

## 1. 2a-2 · Tạo CSDL `zalohub` + 2 user

```bash
# sửa 2 chỗ CHANGE_ME trong create-db.sql trước (openssl rand -base64 32), KHÔNG commit
mysql -u root -p < scripts/mysql/create-db.sql
```

| User | Quyền | Dùng cho |
|---|---|---|
| `zalohub_rw@127.0.0.1` | ALL trên `zalohub.*`, `max_user_connections 10` | cell (`MYSQL_USER`/`MYSQL_PASSWORD` trong `.env`) |
| `zalohub_ro@127.0.0.1` | SELECT trên các view `ro_*` | Network-admin WP Hub đọc read model (2c-1) |

Kiểm từ container (host network ⇒ loopback):

```bash
docker exec zalo-hub node -e "require('mysql2/promise').createConnection({host:'127.0.0.1',user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE}).then(c=>c.query('SELECT 1')).then(()=>console.log('OK')).catch(e=>{console.error(e.code);process.exit(1)})"
```

Schema và view do **cell tự tạo** khi khởi động với `STORE_DRIVER=mysql` (`runMysqlMigrations`, các bước `001_base`, `002_tenant`, `003_read_model_views`). Không có file `.sql` schema riêng để không lệch với code.

## 2. Biến môi trường (`.env`)

```
STORE_DRIVER=mysql
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=zalohub_rw
MYSQL_PASSWORD=...        # từ create-db.sql
MYSQL_DATABASE=zalohub
MYSQL_POOL_SIZE=8         # ≤ 10 = max_user_connections
# MYSQL_SOCKET=/var/lib/mysql/mysql.sock   # thay cho host/port nếu dùng socket
```

## 3. 2a-7 · Backup vào lịch backup MySQL hiện có của WP

`zalohub` là một CSDL thường trên cùng server nên **thêm nó vào lịch mysqldump đang chạy cho WP** (cùng cron, cùng nơi lưu, cùng retention). Script sẵn có: [`scripts/backup/backup-zalohub.sh`](../backup/backup-zalohub.sh).

```bash
# ví dụ cron hằng ngày 03:10, cạnh job backup WP
10 3 * * * MYSQL_USER=zalohub_rw MYSQL_PASSWORD_FILE=/root/.zalohub-db-pass BACKUP_DIR=/backup/mysql /opt/zalo-hub/scripts/backup/backup-zalohub.sh
```

Điểm quan trọng:
- `mysqldump --single-transaction --routines=0 --triggers=0 zalohub` — InnoDB nên **không khoá bảng**, cell chạy tiếp trong lúc dump.
- Dump **kèm view** `ro_*` (mysqldump xuất view bình thường).
- **Khoá mã hoá** `CREDENTIALS_ENCRYPTION_KEY` (và `_PREVIOUS` khi đang xoay) phải backup **cùng chỗ** — dump DB không có khoá thì cột API key/cookie vô dụng. Backup volume (media + `credentials.enc`): [`backup-volume.sh`](../backup/backup-volume.sh).
- Giữ dump ≥ 14 ngày (đường lùi 2b).

## 4. 2a-7 · Restore drill (diễn tập, làm ĐỊNH KỲ — ít nhất trước G-2a và mỗi quý)

Mục tiêu gate: *restore đủ bảng, cell chạy được trên bản restore*. Script: [`scripts/backup/restore-drill.sh`](../backup/restore-drill.sh).

1. Tạo CSDL tạm (một lần): `CREATE DATABASE zalohub_restore …; GRANT ALL ON zalohub_restore.* TO 'zalohub_rw'@'127.0.0.1';` (cuối `create-db.sql`).
2. `restore-drill.sh /backup/mysql/zalohub-YYYYMMDD.sql.gz` — nạp dump vào `zalohub_restore`, đếm từng bảng trong `DATA_TABLES`, so với số đếm ghi lúc dump (file `.counts` cạnh dump).
3. Chạy cell **thứ hai, tạm** trên bản restore — KHÔNG đụng cell đang chạy:
   ```bash
   # thư mục riêng, .env riêng: copy .env rồi đổi
   MYSQL_DATABASE=zalohub_restore DASHBOARD_PORT=3910 WP_SURFACE_PORT=3911 DATA_DIR=/tmp/zalohub-restore-drill \
     node dist/src/index.js
   curl -fsS http://127.0.0.1:3911/wp/health      # cần CELL_SECRET header như Hub gọi
   curl -fsS http://127.0.0.1:3910/api/health     # {"ok":true}
   ```
   `/wp/health` phải báo driver `mysql` và số account đúng bản restore. Cell tạm **không** có `credentials.enc` (DATA_DIR khác) nên không đăng nhập Zalo — đúng ý: drill không được gửi tin thật.
4. Ghi kết quả (ngày, dump, số bảng, thời gian restore) vào evidence của G-2a; `DROP DATABASE zalohub_restore` hoặc để tới lần drill sau.

## 5. 2b · Checklist cutover SQLite → MySQL (doc 15 §4, gate G-2)

**Cửa sổ:** giờ vắng (đêm/ sáng sớm), báo trước cho chủ site pilot; dự kiến ≤ 30 phút, đường lùi 14 ngày.

- [ ] **T-1 ngày:** dry-run di trú trên **bản sao volume** (`docker cp zalo-hub:/data/zalo-agent.db /tmp/copy.db` — hoặc `sqlite3 /data/zalo-agent.db ".backup /tmp/copy.db"`), `pnpm migrate:mysql --from /tmp/copy.db --to mysql://… --dry-run` rồi chạy thật vào **CSDL bench/tạm** để đo thời gian; 0 lệch đếm.
- [ ] **T-1 ngày:** backup MySQL + volume mới nhất (§3), restore drill xanh (§4).
- [ ] **Đóng băng:** dừng nhận inbound — Zalo giữ tin, outbox giữ event: `docker compose stop zalo-hub` (KHÔNG `down -v`, KHÔNG `--force-recreate`, R7 / doc 15 §6).
- [ ] **Di trú:** `pnpm migrate:mysql --from <volume>/zalo-agent.db --to mysql://zalohub_rw:…@127.0.0.1:3306/zalohub` (lần đầu; nếu chạy lại sau lỗi: thêm `--truncate`). Exit 0 và bảng đếm **0 lệch** — copy bảng đó vào evidence.
- [ ] **Đổi driver:** trong `.env`: `STORE_DRIVER=mysql` + `MYSQL_*`. `docker compose up -d` (không recreate volume). Healthcheck của compose (`/api/health`) xanh; `/wp/health` báo `driver: mysql`.
- [ ] **Kiểm 1 tin thật:** nhắn từ nick test → bot trả lời; `/wp/diagnostics` outbox `pending=0`; journal batch rỗng sau lượt.
- [ ] **Journal bền (§3.3):** restart cell giữa một batch (nhắn 2 tin rồi `docker compose restart` trong 3 s) → tin được replay, 0 mất.
- [ ] **Giữ SQLite read-only 14 ngày:** `chmod 0444 <volume>/zalo-agent.db*` (hoặc đổi tên `.db.pre-mysql`) — đường lùi.
- [ ] **Sau 7 ngày:** đối chiếu đếm inbound/`bot_reply` hai phía (G-2) không lệch.

**Rollback** (bất kỳ lúc nào trong 14 ngày): `STORE_DRIVER=sqlite` trong `.env`, mở lại quyền ghi file SQLite, `docker compose up -d`. Tin/dữ liệu sinh ra trong lúc chạy MySQL **không tự về SQLite** — nếu cần, di trú ngược bằng tay theo bảng (chưa có tool, chấp nhận ở pilot vì cửa sổ ngắn).

## 6. Bench (2a-5) — số K account/cell

```bash
pnpm bench -- --quick                       # SQLite, N=20, ≤ 60 s
pnpm bench -- --driver mysql --sweep 10,20,40,80 --json bench-mysql.json
```
Chạy MySQL bench trên **CSDL bench riêng** (vd `zalohub_bench`, `MYSQL_DATABASE` trỏ vào đó) — bench ghi rồi xoá dữ liệu tiền tố `bench-…` nhưng không được chạy trên production. Kết quả K luôn là `[ƯỚC LƯỢNG]`; G-2 đòi đo lại trên cell thật.

## 7. Xoay khoá (1c-1)

`pnpm rotate-keys` (dry-run) / `pnpm rotate-keys -- --apply` — xem đầu file [`scripts/rotate-keys.ts`](../rotate-keys.ts). Chạy được cả hai driver.
