# Việc đang có người nhận (giữ chỗ)
<!-- [2026-11-12 08:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 — bảng giữ chỗ theo khuôn open-ketoan: dòng vào main trước commit code của đợt -->

Đọc bản trên `origin/main` (`git fetch` rồi `git show origin/main:docs/phases/CLAIMS.md`), không đọc bản trong nhánh của mình. Lý do: nhiều phiên AI cùng sửa `src/agent/**` (đã có ca build hỏng vì mã dở của phiên khác lọt vào gói deploy).

## Cách lấy một dòng

1. `git fetch --all --prune`, đọc bảng dưới trên `origin/main`.
2. Phạm vi của bạn **không được chồng** lên dòng "đang làm" nào. Chồng thì dừng, báo chủ dự án.
3. Thêm một dòng vào bảng bằng commit **chỉ tài liệu** vào `main`.
4. Sau đó mới tạo nhánh code.
5. Commit cuối của đợt **xoá dòng** và ghi nhật ký vào `40-MASTER-CHECKLIST.md` của phase.

## Cột

| Cột | Ghi gì |
|---|---|
| Đợt | mã phase + đợt, vd `PHASE-001 · W1` |
| Việc | mã `S001-n` lấy từ checklist của phase; một mã chỉ ở một dòng |
| Phạm vi | đường dẫn sẽ sửa, cách nhau `;`, `/**` cho cả thư mục |
| Người nhận | tài khoản GitHub + tên phiên |
| Nhánh | tên nhánh code |
| Trạng thái | `đang làm` · `chờ merge` |
| Từ ngày | `YYYY-MM-DD`; quá 3 ngày không có commit thì coi là nhả |

## Đang có

| Đợt | Việc | Phạm vi | Người nhận | Nhánh | Trạng thái | Từ ngày |
|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — |
