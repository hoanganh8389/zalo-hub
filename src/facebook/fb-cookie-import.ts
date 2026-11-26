// [2026-11-26 Johnny Chu - Chu Hoàng Anh] PHASE-017 — chuẩn hoá cookie phiên Facebook do người dùng dán (Open CRM) hoặc quản trị Cell (script).
// Dùng khi đăng nhập mật khẩu bị Facebook từ chối (nick không có số điện thoại / xác thực): cookie lấy từ trình duyệt đã đăng nhập, bỏ qua form đăng nhập.
// Hàm THUẦN: không chạm DB / đĩa; không bao giờ đưa giá trị cookie vào thông báo lỗi.
// @axis twin-agent-axis@1 seam fb-cookie-import

export type FbCookieCheck = { ok: true; uid: string; cookies: Record<string, string> } | { ok: false; code: "missing" | "bad_uid" | "bad_value"; message: string };

const CHO_PHEP = ["c_user", "xs", "fr", "datr", "sb"] as const;
// giá trị cookie Facebook: chữ, số và . _ - % : | ~ + / = ; (xs có %3A). Không khoảng trắng, không dấu nháy, không ký tự điều khiển.
const GIA_TRI = /^[A-Za-z0-9._\-%:|~+/=]{1,600}$/;

/** Bỏ dấu nháy thẳng / cong bao quanh và khoảng trắng hai đầu (hay gặp khi copy từ bảng cookie hoặc từ trình soạn thảo). */
function gon(v: unknown): string {
  return String(v ?? "").trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
}

export function chuanHoaCookieFb(raw: unknown): FbCookieCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, code: "missing", message: "Thiếu cookie. Cần ít nhất c_user và xs." };
  const src = raw as Record<string, unknown>;
  const cookies: Record<string, string> = {};
  for (const k of CHO_PHEP) {
    const v = gon(src[k]);
    if (!v) continue;
    if (!GIA_TRI.test(v)) return { ok: false, code: "bad_value", message: `Giá trị của ${k} có ký tự lạ (khoảng trắng, dấu nháy hoặc ký tự không phải cookie). Chép đúng ô Value.` };
    cookies[k] = v;
  }
  const thieu = ["c_user", "xs"].filter((k) => !cookies[k]);
  if (thieu.length) return { ok: false, code: "missing", message: `Thiếu cookie bắt buộc: ${thieu.join(", ")}.` };
  if (!/^\d{5,20}$/.test(cookies.c_user!)) return { ok: false, code: "bad_uid", message: "c_user phải là một dãy chữ số (uid Facebook). Chép ô Value của c_user, không phải tên cột." };
  return { ok: true, uid: cookies.c_user!, cookies };
}
