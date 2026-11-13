# `real-payloads/` — payload THẬT của nền tảng (R-BCB-15)

<!-- [2026-10-18 02:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 — bài học ca thật đầu tiên: payload tự viết thì đẹp, payload thật thì không. -->

Mỗi tệp = **một tin thật** đã nhận từ một nền tảng (Zalo, Messenger, Woo webhook…), che hết UID / số điện thoại / URL / mã băm tệp, kèm `expect` (cell phải hiểu ra cái gì). Test đọc thẳng các tệp này (`src/zalo/real-payloads.test.ts`) — thêm một tệp là thêm một ca, không cần sửa test.

| Trường | Ý nghĩa |
|---|---|
| `contract` | `real-payload@1` |
| `platform` · `message_type` | nguồn + loại tin (vd `zalo_personal` · `share.file`) |
| `observed_at` · `source` | khi nào, từ đâu (log cell / ảnh biên nhận) — **không** dán log thô |
| `partial` | `true` khi chỉ biết một phần trường (vd từ ảnh chụp); thay bằng bản log đầy đủ khi có |
| `payload` | đúng hình dạng cell nhận (`parseIncomingMessage(accountId, selfId, payload)`) |
| `expect` | điều cell phải rút ra (tên tệp, đuôi, có ảnh, có thoại…) |

Khác `fixtures/`: fixture là **hợp đồng** giữa các bên (đổi ⇒ tăng version + checksum); đây là **bằng chứng về thế giới bên ngoài** — chỉ thêm, không sửa cho "đẹp". Nằm trong `contracts/` nên đi theo deploy manifest — vì vậy tuyệt đối không có dữ liệu thật chưa che.
