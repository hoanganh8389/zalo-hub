/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1 — new file: giá trị một ô Excel (exceljs) → chữ đọc được.

/**
 * PHASE-0.119 - bản cũ `String(v)` in ô công thức / chữ định dạng / liên kết thành "[object Object]" và ngày thành chuỗi `Date` dài của JS: bảng tính thật
 * (báo giá, bảng lương, công nợ) đọc ra rác ở đúng những ô quan trọng nhất (tổng tiền là công thức). Thuần hàm, không phụ thuộc exceljs.
 *
 * - công thức: lấy KẾT QUẢ đã tính; chưa có kết quả (file chưa mở lại trong Excel) thì in `=công thức` để model biết đó là công thức chứ không phải ô trống
 * - chữ định dạng (richText): nối các đoạn
 * - liên kết: chữ hiển thị, kèm địa chỉ trong ngoặc
 * - ngày: yyyy-mm-dd (kèm giờ khi có giờ); exceljs trả UTC nên không lệch ngày theo múi giờ máy
 * - lỗi ô (#N/A, #DIV/0!): giữ nguyên chữ lỗi
 */
export function cellText(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return "";
    const iso = v.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  }
  if (typeof v !== "object" || depth > 3) return "";
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.richText)) return (o.richText as { text?: unknown }[]).map((r) => (typeof r?.text === "string" ? r.text : "")).join("");
  if ("formula" in o || "sharedFormula" in o) {
    if (o.result !== undefined && o.result !== null) return cellText(o.result, depth + 1);
    const f = typeof o.formula === "string" ? o.formula : typeof o.sharedFormula === "string" ? o.sharedFormula : "";
    return f ? `=${f}` : "";
  }
  if ("hyperlink" in o) {
    const text = cellText(o.text, depth + 1);
    const link = typeof o.hyperlink === "string" ? o.hyperlink : "";
    return text && link && text !== link ? `${text} (${link})` : text || link;
  }
  if (typeof o.error === "string") return o.error;
  return "";
}
