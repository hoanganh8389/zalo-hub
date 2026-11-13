/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-22 01:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W0 S128-B2 (D128-9, K3 of the 11:56 case) — new file.
//
// A COMMAND FOR THE CELL ITSELF (open the Bảng nhanh, reset its key, how to use) is never an answer to a background job's question nor a note for it:
// the turn skips the job inbox and goes to the normal tool router (open_panel / reset key). Case 2026-10-22 12:19: "mở lại bảng nhanh cho anh nhé" was
// taken as information for the open gate ⇒ the step ran again and the panel link never came. Pure, no model.

export type CellCommand = "panel" | "panel_key" | "guide";

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// [2026-10-22 11:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 TwinZalo TZ0-5 — nút "Làm mới link" gửi "mở lại twinzalo": phải là lệnh cell (không vào hộp thư việc)
// [2026-10-23 09:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — the remember / save receipts say "nhắn 'mở bản đồ não'": that sentence is a cell command too
const PANEL = /\b(bang nhanh|bzpanel|bang dieu khien|link bang|trang quan ly|twinzalo|twin zalo|ban do nao)\b/;
const OPEN = /\b(mo|mo lai|gui|gui lai|cho|xin|lay|vao|link)\b/;
const KEY = /\b(doi khoa|khoa het link|khoa lai link|doi ma bang|reset khoa)\b/;
const GUIDE = /^(huong dan|cach dung|dung the nao|xem huong dan)( (su dung|dung|bang nhanh|cell|em))?( (voi|nhe|nha|di|a))*$/;

/** the command the text gives the cell, or null (anything longer than 14 words is a message, not a command) */
export function cellCommandOf(text: string): CellCommand | null {
  const t = fold(text);
  if (!t || t.split(" ").length > 14) return null;
  if (KEY.test(t)) return "panel_key";
  if (PANEL.test(t) && OPEN.test(t)) return "panel";
  if (GUIDE.test(t)) return "guide";
  return null;
}
