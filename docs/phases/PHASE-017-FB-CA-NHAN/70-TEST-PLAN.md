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
- Open CRM: "Chưa rõ đã gửi" khi `delivery: unknown`; lọc hộp thư theo nền tảng; câu gỡ nick Facebook còn nói "SĐT / quét QR"; phản hồi tạo nick trả `bot.mode: auto` dù Cell giữ manual.
- E1: chủ đăng nhập nick phụ trên giao diện và nhắn hai chiều.
