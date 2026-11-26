# PHASE-017 — Facebook cá nhân qua Cell (fbchat-v2)
<!-- [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — phase chạm cả site / Hub nên kế hoạch ở phía plugin; thư mục này giữ phần của cell -->

**Trạng thái:** 🟡 mã Cell xong (hợp đồng `zalo-hub-bridge/1.3`, đăng nhập mật khẩu, tin hai chiều); spike thật đạt S1, S3, S4, S6, S7; trọn chuỗi trên máy dev đạt tới bước tạo / gỡ nick. Còn nợ S2 E2EE và S5 khi rớt mạng.

**2026-11-26 — lần chạy đầu trên production** (Cell VPS từ GitHub `main`, bridge trong image, `FB_PERSONAL_ENABLED=true`; Hub `bizcity-llm-router` 1.3.5 / schema 3.11.1; site qua Open CRM): tạo nick Facebook, đăng nhập một nick phụ **có số điện thoại** (duyệt trên điện thoại), và **tin Facebook đã vào hộp thư Open CRM**. Nick phụ **không có số điện thoại** bị Facebook từ chối ở bước email / mật khẩu ("Invalid username or password"). Chi tiết, lỗi đã gặp và cách sửa ở [70-TEST-PLAN.md](70-TEST-PLAN.md) §7.

**Mục tiêu:** nick Facebook cá nhân vào chung hộp thư với Zalo; Cell là xương sống, Facebook là một adapter (D017-9); zca vẫn là kênh chính.

| Tài liệu | Ở đâu |
|---|---|
| Kế hoạch, quyết định D017-n, checklist 017.x | `bizcity-twin-crm/docs/phases/PHASE-017-FACEBOOK-CA-NHAN-ZALO-HUB/README.md` |
| Các bước chạy thử (máy dev → VPS → site) | cùng thư mục đó, `RUNBOOK-CHAY-THU.md` |
| Ca kiểm, kết quả, kinh nghiệm chạy thật | [70-TEST-PLAN.md](70-TEST-PLAN.md) |
| Bridge (AGPL, repo công khai) | `hoanganh8389/bizcity-fb-bridge` — `fbchat-bridge-e2ee` + `fbchat-login` |
| Hợp đồng | `contracts/fixtures/fb017/` |
