/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-11 01:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B10 (R-NB-10, FRAMEWORK-GUIDE-v1 Phụ lục A) — site từ chối vì user đang làm việc THIẾU QUYỀN WP:
 * `MCP_PERMISSION_DENIED` (tool) hoặc lý do `scenario_cap_denied` / `block_cap_denied` (kịch bản). Thiếu quyền không tự hết khi thử lại ⇒ cell KHÔNG gọi lại,
 * nói đúng câu site soạn (việc gì + quyền thiếu) và cách xử lý. Lượt khách: chỉ câu chung, không đọc `hint` (hint viết cho chủ shop).
 * Module THUẦN.
 */
export const CAP_DENIED_REASONS: ReadonlySet<string> = new Set(["scenario_cap_denied", "block_cap_denied"]);
export const CAP_DENIED_CODE = "MCP_PERMISSION_DENIED";

export type CapDeniedInput = { code: string; reason: string; message: string; hint?: string; customer: boolean };

/** true khi lỗi là thiếu quyền WP */
export function bizcityIsCapDenied(code: string, reason: string): boolean {
  return code === CAP_DENIED_CODE || CAP_DENIED_REASONS.has(reason);
}

/** Câu trả về model khi thiếu quyền; null khi không phải lỗi thiếu quyền */
export function bizcityCapDeniedText(e: CapDeniedInput): string | null {
  if (!bizcityIsCapDenied(e.code, e.reason)) return null;
  const tag = e.reason && CAP_DENIED_REASONS.has(e.reason) ? e.reason : CAP_DENIED_CODE;
  const said = e.message.trim();
  if (e.customer) {
    return `${tag}: THIẾU QUYỀN - KHÔNG gọi lại, KHÔNG nói mã lỗi, KHÔNG nói tên quyền hay vai trò. Nói với khách đúng ý: "${said || "Mục này chưa mở qua tin nhắn, mình báo chủ shop nhé."}"`;
  }
  const hint = (e.hint ?? "").trim();
  return `${tag}: THIẾU QUYỀN - KHÔNG gọi lại (thử lại vẫn bị từ chối), KHÔNG nói mã lỗi. Nói với người dùng đúng hai ý: (1) "${said}"${hint ? ` (2) cách xử lý: "${hint}"` : ""}`;
}
