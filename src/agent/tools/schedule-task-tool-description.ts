/**
 * Mô tả tool `schedule_task` - chưng cất từ `cronjob_tools.py` của Hermes
 * (mục 7, `thiet-ke-scheduler.md`), CHỈ giữ 4 điều có lý do CHỨC NĂNG. Không kê
 * đơn ví dụ cụ thể để model chép nguyên văn - bài học đã trả giá ở
 * `create-image-tool-description.ts` (nhét "brief thiết kế 5 mục" làm mọi ảnh
 * ra một khuôn). Ví dụ cú pháp cron là NGOẠI LỆ chấp nhận được: không phải gu
 * thẩm mỹ, mà là hình dạng bắt buộc của tham số (5 trường cách nhau bằng dấu
 * cách) mà model không thể tự suy ra nếu thiếu.
 */
export const SCHEDULE_TASK_DESCRIPTION =
  "Đặt, xem, sửa hoặc hủy lịch để bot tự nhắn vào ĐÚNG cuộc trò chuyện này ở một mốc giờ " +
  "trong tương lai (nhắc hẹn, báo cáo định kỳ...). Không đặt được lịch gửi sang hội thoại khác.\n" +
  "action='create': kind='message' gửi nguyên văn payload lúc tới giờ, không tốn lượt LLM - " +
  "dùng cho nhắc hẹn đơn thuần, RẺ HƠN NHIỀU. kind='agent' chạy một lượt agent (có tool) với " +
  "payload là PROMPT - chỉ dùng khi lúc chạy cần tra cứu/tổng hợp gì đó.\n" +
  "Payload của kind='agent' phải TỰ CHỨA đủ ngữ cảnh: lúc job chạy KHÔNG còn thấy lại cuộc " +
  "trò chuyện hiện tại, chỉ có đúng payload này.\n" +
  // [2026-10-09 11:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-W14 — lịch tự đăng (doc 80 §8.3)
  "Việc theo lịch phải ĐĂNG kết quả lên kênh của website (vd 'mỗi sáng 8h đăng một bài web về …'): kind='agent' + " +
  "publish_scenario = mã kịch bản đăng (vd web_post); payload nói rõ viết gì. Tới giờ trợ lý viết xong rồi chạy kịch bản đó một lần.\n" +
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B7 — lịch chạy skill (doc 102 §6.5)
  "Việc theo lịch là làm theo MỘT skill của website (vd 'mỗi thứ Hai 8h gửi bảng nghiên cứu dinh dưỡng mới'): kind='agent' + skill = tên skill; " +
  "payload ghi chủ đề cụ thể. Tới giờ trợ lý làm đúng skill đó (đúng nguồn, đúng file) rồi gửi kết quả.\n" +
  // [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-W2 (R-NB-12/13) — một lịch bị từ chối vì thiếu quyền không kéo theo các lịch khác
  "Nhắc lịch bằng tin nhắn (kind='message') và lịch kind='agent' không kèm publish_scenario/skill KHÔNG cần quyền gì thêm: ai nhắn cũng đặt được. " +
  "Nhắc đơn giản thì CHỈ điền action, name, kind, payload, schedule — KHÔNG điền publish_scenario hay skill (đừng điền giá trị tượng trưng cho chúng). " +
  "Chỉ publish_scenario/skill mới đòi quyền; nếu tool từ chối vì thiếu quyền thì báo đúng việc đó cần liên hệ quản trị viên, các lịch còn lại vẫn đặt.\n" +
  // [2026-10-26 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B13 (MS-2, ca 22:19 "hàng ngày 8h00 và 13h00 tìm tin nóng …") — nhiều giờ cùng một việc = MỘT cron; việc khác nhau = mỗi việc một lần gọi
  "Nhiều mốc giờ CÙNG MỘT việc trong ngày (vd 'hàng ngày 8h00 và 13h00 tìm tin nóng …') ⇒ MỘT lịch cron liệt kê giờ: expr='0 8,13 * * *' (phút giờ ngày tháng thứ). " +
  "Tin tức / báo cáo / tra cứu định kỳ ⇒ kind='agent', payload = yêu cầu đầy đủ (chủ đề, số tin, có kèm nguồn), KHÔNG điền publish_scenario hay skill. " +
  "Nhiều việc KHÁC NHAU trong một tin (vd '8h nhắc uống thuốc, 12h nhắc ăn trưa') ⇒ gọi action='create' MỘT LẦN cho MỖI việc rồi đọc lại tất cả cho người dùng. " +
  "'Tạo nhắc hẹn / tạo lịch' là đặt lịch bằng tool này, KHÔNG phải tạo tài liệu — đừng hỏi người dùng muốn file Word / Excel / PDF.\n" +
  "action='list': xem lịch đang có trong cuộc trò chuyện này, trả về id từng lịch; scope='mine' = mọi lịch người đang nhắn đã đặt ở số này (ghi nguồn, lịch nào chỉ xem).\n" +
  "action='cancel'/'update': PHẢI gọi action='list' trước để lấy đúng id - TUYỆT ĐỐI không tự đoán id.\n" +
  // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9/B10 (D145-10) — thẻ xác nhận hai lượt, tạm dừng / bật lại
  "Huỷ / sửa giờ / sửa nội dung LUÔN qua thẻ xác nhận: lần gọi đầu CHƯA đổi gì, chỉ trả câu hỏi + confirm_token; hỏi người dùng đúng một câu, " +
  "họ đồng ý ('ok' = 1) thì gọi lại kèm confirm_token. Chỉ người tạo lịch, chủ số hoặc quản trị đổi được; lịch đặt từ web chỉ sửa trong tab Lịch. " +
  "Chỉ nói 'đã huỷ / đã sửa' khi tool trả 'Đã …'; lỗi schedule_backend_failed ⇒ nói chưa xong và hỏi thử lại. " +
  "action='pause'/'resume' = tạm dừng / bật lại một lịch (không cần thẻ).\n" +
  "Sau khi tạo/sửa xong, đọc lại mốc giờ tool vừa trả cho người dùng nghe để họ xác nhận đúng ý.";
