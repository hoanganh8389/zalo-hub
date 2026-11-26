# PHASE-017 — Kế hoạch kiểm và kinh nghiệm chạy thử Facebook cá nhân
<!-- [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — gom kinh nghiệm chạy thử thật (spike + trọn chuỗi trên máy dev) để lần sau và VPS thử không phải tìm lại -->

Kế hoạch, quyết định D017-n và checklist 017.x nằm phía plugin: `bizcity-twin-crm/docs/phases/PHASE-017-FACEBOOK-CA-NHAN-ZALO-HUB/` (README + RUNBOOK-CHAY-THU). Tệp này chỉ ghi **cách kiểm** và **điều học được khi chạy thật**.

## 1. Ca kiểm và kết quả (2026-11-24, một nick phụ, máy dev)

| Ca | Kiểm gì | Kết quả |
|---|---|---|
| S1 | Tin thường hai chiều | ✅ 6 tin vào / 6 chuyển lên Hub / 0 trùng; gửi ra `delivery: sent`; tin vọng lại gắn `origin: crm` |
| S2 | Tin E2EE (Messenger mã hoá đầu cuối) | ☐ **nợ**, chủ hoãn |
| S3 | Khởi động lại Cell không phải đăng nhập lại | ✅ |
| S4 | Đăng nhập bằng email + mật khẩu, duyệt trên thiết bị khác | ✅ |
| S5 | Không phát lại tin cũ khi nối lại | ✅ lúc kết nối 0 tin phát lại; ☐ **nợ** ca rớt mạng |
| S6 | Bộ nhớ một bridge | ✅ khoảng 30 MB |
| S7 | Mật khẩu → mã / duyệt → đã kết nối | ✅ |
| E1 | Trọn chuỗi Open CRM → Zalo Brain → Hub → Cell (Hub thật, máy dev) | ✅ `facebook_personal_allowed`, tạo nick, gỡ nick đi tới Cell; ☐ đăng nhập + nhắn qua giao diện |

Lệnh kiểm tự động: `node --import tsx --import ./scripts/test-preload.mjs --test --test-reporter=tap src/contracts/fb017-fixtures.test.ts src/wp-surface/routes/*.test.ts src/facebook/*.test.ts` (346/346 lúc `7cebc59`). `npm run contracts:check` sau mọi lần sửa fixture `contracts/fixtures/fb017/`.

## 2. Ba tầng chạy thử, theo thứ tự

1. **Spike** (`npm run fb:spike`): chỉ gọi bridge, không có Cell. Dùng để biết Facebook trả gì.
2. **Cell thật + Hub giả** (`scripts/fb-local/`, `npm run fb:local-trial`): script đóng vai site.
3. **Trọn chuỗi**: WordPress thật (Hub + Zalo Brain + Open CRM) trên tên miền giả `https://<tên>.com` (hosts → 127.0.0.1, chứng chỉ tự ký). Cell tin chứng chỉ qua `NODE_EXTRA_CA_CERTS`.

**Bài học lớn nhất: Hub giả che lỗi thật.** Script tầng 2 đẩy `config_bundle` thẳng vào Cell, nên không lộ ra rằng Hub thật chỉ chuyển bundle tới Cell **đang giữ số** của site. Vì vậy site có nick đầu tiên là Facebook kẹt mãi ở 409 `platform_not_accepted` (sửa ở 017.12, `7cebc59`). Trước khi lên VPS, luôn chạy tầng 3.

## 3. Facebook trả lời thật — và cách Cell xử lý

| Gặp | Nguyên nhân | Đã xử lý |
|---|---|---|
| `not a valid mfa method` khi chọn "text message" | Facebook đòi khớp đúng chữ của lựa chọn | Cell chuẩn hoá: không phân biệt hoa thường, nhận số thứ tự (`chuanHoaLuaChon`) |
| `expected int64 in mins.ge, got float64` | mautrix-meta cũ | bản đăng nhập dựng trên mautrix-meta `6dbec464` |
| `session expired before two-factor` | Facebook chặn khi thử nhiều lần | câu tiếng Việt dễ hiểu + 2 lần lỗi trong 30 phút thì Cell chờ (`fbLoginCooldownMs`) |
| `AFAD callback … context canceled` sau khi duyệt trên máy khác | mỗi bước một context | một context cho cả lượt đăng nhập (bridge `login/main.go`) |
| `permission denied ./.e2ee_device.json` | bridge ghi file vào thư mục chạy | bản vá `0001-device-data-new.patch`: `deviceData: "new"` tạo thiết bị trong bộ nhớ, Cell lưu mã hoá |
| `x509: certificate signed by unknown authority` | image thiếu `ca-certificates` | thêm gói vào Dockerfile |
| **checkpoint** | Facebook nghi ngờ | **dừng**: xử lý trên điện thoại, không thử lại liên tục |

## 4. Kỷ luật với tài khoản thật

- Chỉ dùng **nick phụ**, không dùng nick chính. Không ghi email của nick vào tệp, commit hay log.
- Mật khẩu chỉ gõ vào ô ẩn (script `hoi(..., true)` hoặc giao diện Open CRM). Không dán vào chat, không để trong `.env`, không log. Cell chỉ giữ cookie đã mã hoá (D017-3).
- Muốn thử lại đăng nhập: đợi qua thời gian chờ, đừng bấm liên tục, vì Facebook khoá nhanh hơn Cell.
- Trước khi trỏ Cell sang Hub khác: gỡ nick thử gắn tenant cũ. Nếu không, cùng một nick Facebook sẽ chạy hai phiên song song.

## 5. Bẫy môi trường khi dựng trọn chuỗi trên Windows

- **File hosts**: cần quyền admin. Dùng `Start-Process powershell -Verb RunAs -ArgumentList '-EncodedCommand', <base64>`; truyền lệnh thường sẽ mất dấu ngoặc, tiến trình thoát 0 mà không ghi gì. Ghi xong phải đọc lại file để kiểm.
- **Chốt chặn "site thử nghiệm"** (đúng cho production, chỉ nới trong một mu-plugin ở máy dev): `bizcity_is_dev_site` (Zalo Brain), `bizcity_zalo_hub_key_allowed` (Hub từ chối domain dev), `bizcity_zalo_hub_allow_http_cell_host` (Cell `http://cell:3901` trong mạng Docker), `http_request_host_is_external` + `sslverify` (WordPress tự gọi chính nó qua https tự ký). Không đặt `WP_ENVIRONMENT_TYPE=local`, vì Zalo Brain sẽ coi là site dev.
- **Worktree có `vendor` là junction**: trong Docker nó thành symlink `/mnt/host/...`, và composer tìm `core/` cạnh `vendor` thật. Gắn thêm `core/` của worktree vào đúng đường dẫn đó. Gắn cả worktree vào đó thì sinh vòng lặp symlink.
- **Plugin con `bizcity-zalo-personal`** chỉ nạp khi request vào admin hoặc `/wp-json/`. Script PHP chạy CLI phải đặt `$_SERVER['REQUEST_URI'] = '/wp-json/...'`.
- **Git Bash**: `docker exec … /tmp/x` cần `MSYS_NO_PATHCONV=1`. `curl -d` chữ tiếng Việt bị hỏng bảng mã, nên gửi từ tệp UTF-8 (`--data-binary @body.json`). Chuỗi `\f` trong đường dẫn Windows viết qua `node -e` thành ký tự form feed, làm YAML hỏng.
- **Site sạch lòi lỗi lần đầu**: trang CRM của site mới bị lỗi nghiêm trọng (`class-training-seeder.php` dùng `force` thay cho `$force`). Các site đang chạy đã qua bước seed nên không gặp. Mỗi đợt nên dựng một site sạch.

## 6. Còn nợ

- S2 E2EE; S5 khi rớt mạng.
- Open CRM: "Chưa rõ đã gửi" khi `delivery: unknown`; lọc hộp thư theo nền tảng; phản hồi tạo nick trả `bot.mode: auto` dù Cell giữ manual.
- **Nick phụ không có số điện thoại**: Facebook từ chối đăng nhập mật khẩu từ IP máy chủ ("Invalid username or password" ở bước nhập thông tin, không bao giờ tới bước xác thực). **Dùng được bằng cookie phiên do quản trị Cell nạp** (xem dưới). Đường cookie cho người dùng Open CRM (đổi quyết định Q017-2) chủ chưa chốt.
- Tên người gửi (PR #9 lấy `threadName` của bridge) và nhãn "Facebook ######" khi chưa có tên: chưa kiểm sau khi cập nhật Cell.
- Kiểm tin **ra** từ Open CRM tới Facebook trên production (đã gửi thử trong CRM, chưa xác nhận bên Facebook nhận).
- Hub: `bizcity_llm_usage_dims` chưa khai trong `global_tables` của `wp-content/db.php` (đọc báo cáo trên blog nằm shard khác có thể lỗi bảng không tồn tại).

## 7. Chạy thật trên production, 2026-11-26

Chuỗi: Open CRM (tranghana.vn) → Zalo Brain → Hub → Cell `zh-hn-1` (VPS) → bridge fbchat-v2. Nick thử là nick phụ; không ghi email / mật khẩu vào tệp.

| Ca | Kết quả |
|---|---|
| Tạo nick từ Open CRM, Hub ghi sổ, Cell nhận | ✅ sau khi sửa cột `platform` của Hub (xem dưới) |
| Đăng nhập nick có SĐT: duyệt trên điện thoại → "Đã đăng nhập" | ✅ |
| Tin Facebook vào hộp thư Open CRM | ✅ |
| Đăng nhập nick không SĐT bằng mật khẩu | ❌ Facebook: "Invalid username or password. Enter your Facebook credentials…" (chuỗi sau "Enter your…" chỉ là câu hướng dẫn của mautrix-meta; phản hồi thật là "Invalid username or password"); vẫn ❌ sau khi cắt khoảng trắng email (zalo-hub #10) |
| Nick không SĐT bằng **cookie phiên** (quản trị Cell nạp) | ✅ thẻ "Đã kết nối Messenger", tên thật lấy từ Facebook |
| Xoá nick từ Open CRM | sửa: hộp thư `facebook_personal` được purge (zalo-brain #11) |

**Lỗi đã gặp và cách xử lý**

| Gặp | Nguyên nhân | Xử lý |
|---|---|---|
| Open CRM: "Zalo Brain chưa hỗ trợ Facebook cá nhân" | REST `crm-phones/providers` thiếu `facebook_personal_allowed`: file `plugins/bizcity-zalo-personal/.../class-zalo-bridge-rest.php` trên site còn bản cũ | up bản `main`; kiểm bằng `grep -c facebook_personal_allowed` (cẩn thận `find` còn trả cả bản trong `bps-backup/autorestore`) |
| `managed_registry_write_failed` khi tạo nick | Hub schema ghi 3.11.0 nhưng bảng `bizcity_zca_managed_accounts` **thiếu cột `platform`** (3.11.0 chỉ dựa `dbDelta`, không alter bảng có sẵn) ⇒ INSERT lỗi | `ALTER TABLE` tay + Hub PR #4 (`migrate_3_11_0`, schema 3.11.1, plugin 1.3.5). Bảng là **global** (`db.php`, DB `huongnguyen2`) nên `wp db query` đúng DB |
| "Facebook hỏi lại email / mật khẩu" không rõ lý do | `trangThaiTuBuoc` bỏ `step.instructions` | PR #8: thông báo kèm "Facebook nói: …" (che email / số / cookie) + log `warn` |
| Tin Facebook hiện "Zalo 982373", không tên | `from_user_name` luôn rỗng; adapter Facebook kế thừa nhãn dự phòng của Zalo | Cell PR #9 dùng `threadName` của bridge (tin đến, 1-1, không E2EE); zalo-brain PR #9 nhãn "Facebook ######" |
| Huy hiệu chưa đọc không giảm khi mở hội thoại | backend chỉ đặt `unread_count = 0` khi nhân viên trả lời | zalo-brain PR #10 `POST conversations/{id}/read` + Open CRM PR #9 gọi khi mở hội thoại (không dừng đồng hồ SLA) |
| Cả trang trắng, React error #31 | server trả `{error:{code,message}}` (500) và `errText()` trả đối tượng đó | Open CRM PR #10: `errText()` luôn trả chuỗi |
| "Xoá nick" báo `purge_failed` | `purge_managed_personal_inbox()` chỉ nhận `zalo_personal` | zalo-brain PR #11 nhận cả `facebook_personal` |

**Nạp cookie phiên cho nick mật khẩu bị từ chối** (đã chạy thật 2026-11-26; script có sẵn trong image ở `/app/dist/scripts/fb-import-cookies.js`)

1. Trong Open CRM tạo nick Facebook như thường (đăng nhập sẽ lỗi, không sao): Cell có sẵn tài khoản; ghi mã số trên thẻ.
2. Lấy `c_user`, `xs`, `fr`, `datr` từ trình duyệt đã đăng nhập (F12 → Application → Cookies → facebook.com, cột **Value**). `c_user` phải là dãy chữ số, giá trị trong JSON dùng dấu nháy thẳng.
3. Nạp qua stdin, nhập ẩn, không để file: `read -rs -p "Dán JSON cookie: " C; echo; printf %s "$C" | docker exec -i zalo-hub node dist/scripts/fb-import-cookies.js <mã>; unset C`.
4. `bash scripts/swap-cell-image.sh --no-build` để Cell nối Messenger bằng phiên mới; thẻ chuyển "Đã kết nối Messenger".

Lỗi hay gặp: `c_user phải là uid số` (chép nhầm tên cột, nháy cong, ký tự lạ); chạy với mã giữ chỗ chưa thay; `cat > file` rồi bấm `Ctrl+C` thay vì `Ctrl+D` làm file rỗng. Cookie có quyền như mật khẩu: không dán vào chat, không để file. Facebook có thể giữ tài khoản (checkpoint) khi phiên đổi IP: dừng, xử lý trên điện thoại, không thử lặp.

**Bài học vận hành**

- Nguồn chân lý là GitHub `main`: VPS chạy `cap-nhat.sh` rồi `swap-cell-image.sh`; lần đầu chuyển từ tarball sang git, script liệt kê file khác `main` và hỏi trước khi ghi đè (mã chạy thật mà chưa vào git đã được đưa vào `main` ở PR #7 sau khi đối chiếu SHA-256 từng file).
- Log của Cell nằm trong volume Docker (`docker exec zalo-hub ls /data/logs`), **không** phải `data/logs` trên host (bản cũ). `docker logs` chỉ hiện mức `info` trở lên; tiến trình `fb-login` ở mức `debug` chỉ vào file. Không `grep "facebook"` bừa trong file log: nó kéo theo hội thoại khách.
- Cell đọc `/config/.env` (không qua biến môi trường container): kiểm cờ bằng `docker exec zalo-hub grep -c '^FB_PERSONAL_ENABLED=true$' /config/.env` và so giờ container khởi động với giờ sửa file. `/wp/health` cổng 3901 cần xác thực.
- Hub chọn Cell theo `bridge_instance_id`: đối chiếu `SELECT bridge_instance_id … WHERE platform='facebook_personal'` với `CELL_ID` của Cell.
- Phiên bản schema lưu trong option không chứng minh cột tồn tại: kiểm `SHOW COLUMNS`.
- Người dùng hay dán lệnh kèm dấu nhắc `[root@…]#` hoặc dán hai lần: mỗi khối một lệnh, nhắc chỉ dán dòng lệnh.
