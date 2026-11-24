/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 05:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1, FV-8) — lệnh phiên bản của chủ trên Zalo, cell xử lý bằng mã (model không đụng).

/**
 *   "lịch sử sửa" / "các phiên bản" / "xem phiên bản"            ⇒ list
 *   "gửi (lại) bản v2" / "xem bản 2" / "mở phiên bản v3"         ⇒ send v
 *   "sửa từ bản v2 …" / "quay lại bản v2" / "dùng lại bản 2"     ⇒ base v (+ phần còn lại là yêu cầu sửa, có thể rỗng)
 * Cả tin phải là lệnh (đầu câu); câu thường có chữ "bản" không bị nuốt.
 */
export type VersionCommand = { kind: "list" } | { kind: "send"; v: number } | { kind: "base"; v: number; rest: string };

const LIST = /^\s*(?:xem\s+|cho\s+(?:anh|chị|em|mình)\s+xem\s+)?(?:lịch sử\s+(?:sửa|chỉnh sửa|phiên bản|các bản)|(?:các|danh sách|những)\s+(?:phiên bản|bản sửa|bản)(?:\s+đã\s+sửa)?|phiên bản)(?:\s+(?:của\s+)?(?:file|hợp đồng|tài liệu|bản)(?:\s+(?:này|đó|vừa soạn))?)?(?:\s+(?:nhé|nha|đi|với|ạ|em))*[^\p{L}\p{N}]*$/iu;
const SEND = /^\s*(?:gửi|gởi|cho\s+(?:anh|chị|em|mình)\s+xem|xem|mở)\s+(?:lại\s+)?(?:(?:anh|chị|mình|tôi)\s+)?(?:bản|phiên bản|version)\s*v?(\d{1,3})(?:\s+(?:cho\s+(?:anh|chị|mình|tôi|em)(?:\s+xem)?|nhé|nha|đi|với|ạ))*[^\p{L}\p{N}]*$/iu;
const BASE = /^\s*(?:(?:sửa|soạn|làm|chỉnh)\s+(?:lại\s+)?(?:từ|dựa trên|theo|trên)\s+|quay\s+(?:lại|về)\s+|dùng\s+lại\s+|lấy\s+lại\s+)(?:bản|phiên bản|version)\s*v?(\d{1,3})(?![\p{L}\p{N}])[\s,.:;-]*(.*)$/isu;

export function parseVersionCommand(text: string): VersionCommand | undefined {
  const t = text.normalize("NFC").trim();
  if (!t || t.length > 600) return undefined;
  if (LIST.test(t)) return { kind: "list" };
  const s = SEND.exec(t);
  if (s) return { kind: "send", v: Number(s[1]) };
  const b = BASE.exec(t);
  if (b) return { kind: "base", v: Number(b[1]), rest: b[2]!.trim() };
  return undefined;
}
