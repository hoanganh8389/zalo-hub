/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G3 fix — "lượt này có tool tìm sản phẩm của website không?", không import gì.
// Lý do có module riêng: tool-catalog-read (product_lookup) cần câu hỏi này, nhưng import thẳng site-tool-definitions từ danh mục tool dễ đẻ
// vòng import (bài học TOOL_KEYS TDZ). site-tool-definitions đăng ký hàm kiểm khi nạp; chưa đăng ký ⇒ false (giữ hành vi cũ).
//
// Chat thật 2026-10-11 (tranghana.vn): "brain eye có ko", "áo thun cotton trắng" có trong shop nhưng trợ lý gọi product_lookup (gói `catalog`
// cũ, đòi đúng tên món) và nói "không có". Khi lượt có commerce.search_products thì product_lookup rút khỏi lượt: tool tìm của site trả cả
// giá/còn hàng, chạy luật bác sĩ (R-BCB-9) và đọc dữ liệu thật thay vì bản chiếu ≤ 300 món.

/** Hình tối thiểu của ngữ cảnh lượt mà hàm kiểm cần (khớp TurnToolContext, không import type để giữ module rỗng phụ thuộc) */
export type BizCitySearchGateTurn = { axis?: unknown; tenantId: number };

let checker: ((t: BizCitySearchGateTurn) => boolean) | null = null;

/** site-tool-definitions gọi một lần khi nạp */
export function bizcitySetSiteSearchChecker(fn: ((t: BizCitySearchGateTurn) => boolean) | null): void {
  checker = fn;
}

/** true ⇒ lượt này mở commerce.search_products (cùng cổng với lúc gắn tool site vào lượt) */
export function bizcitySiteSearchOffered(t: BizCitySearchGateTurn): boolean {
  try {
    return checker ? checker(t) : false;
  } catch {
    return false;
  }
}
