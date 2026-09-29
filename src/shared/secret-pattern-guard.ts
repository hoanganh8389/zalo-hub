/**
 * Nhận diện chuỗi TRÔNG NHƯ mã OTP/xác thực trong một đoạn chữ ngắn, để chặn
 * `save_memory` lỡ ghi nó vào trí nhớ VĨNH VIỄN - một mã OTP ai đó lỡ dán vào
 * chat không nên sống mãi trong DB của bot.
 *
 * Cố ý KHÔNG làm bộ lọc nội dung nhạy cảm tổng quát (đúng tinh thần
 * `sanitize-reply-text.ts`: bot cá nhân, chỉ chặn thứ ĐO ĐƯỢC rõ ràng, không
 * đoán ý). Phạm vi hẹp: `save_memory` - nơi có giá trị nhất vì đây là đường
 * DUY NHẤT khiến một chuỗi số sống qua nhiều phiên chat.
 *
 * HAI BƯỚC, không phải một biểu thức gộp - để giữ TUYẾN TÍNH (bot đọc tin
 * người lạ, cùng luật với mọi file lọc chữ khác trong repo):
 *   1. Có từ khóa liên quan OTP/xác thực không (so chuỗi con, O(n)).
 *   2. Có dính CHUỖI SỐ 4-8 ký tự không (`\d{4,8}` chặn trần, không lượng từ
 *      lồng nhau).
 * Chỉ chặn khi CẢ HAI đều có - "sinh năm 1990" có số nhưng không có từ khóa
 * thì không đụng; "gửi OTP giùm em" có từ khóa nhưng không có số thì cũng
 * không đụng (chưa có gì nhạy cảm để mà chặn).
 */

const TU_KHOA_OTP =
  /otp|mã xác nhận|ma xac nhan|mã xác thực|ma xac thuc|verification code|mã pin|ma pin|security code|mã bảo mật|ma bao mat/i;

const CHUOI_SO_RE = /\b\d{4,8}\b/;

/** Đoạn chữ này có TRÔNG NHƯ chứa mã OTP/xác thực không */
export function coDauHieuMaOtp(text: string): boolean {
  return TU_KHOA_OTP.test(text) && CHUOI_SO_RE.test(text);
}
