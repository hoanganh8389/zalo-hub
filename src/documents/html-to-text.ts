/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 12:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119 S119-B1 — new file: HTML → chữ thường, GIỮ cấu trúc bảng (hàng/ô) để đọc hợp đồng, bảng giá, báo giá.

/**
 * PHASE-0.119 - dùng cho (1) docx: `mammoth.convertToHtml` rồi qua đây (đường `extractRawText` làm MẤT cấu trúc bảng: mỗi ô thành một dòng riêng,
 * bảng giá của hợp đồng đọc ra như danh sách rời), (2) file .html/.htm người dùng gửi. Thuần hàm, không thư viện, không chạy script.
 *
 * Quy ước đầu ra: mỗi đoạn một dòng, danh sách gạch đầu dòng `- `, bảng = mỗi hàng một dòng, các ô nối bằng ` | `.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
    if (name[0] === "#") {
      const code = name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

const oneLine = (s: string): string => decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** Bảng → các dòng "ô | ô | ô" (ô rỗng giữ chỗ để cột không lệch; hàng toàn rỗng bỏ) */
function tableToLines(tableHtml: string): string {
  const lines: string[] = [];
  for (const tr of tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => oneLine(m[1] ?? ""));
    if (cells.some((c) => c !== "")) lines.push(cells.join(" | "));
  }
  return lines.join("\n");
}

export function htmlToPlainText(html: string): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    // bảng trước: các ô chứa đoạn <p> không được tách thành nhiều dòng
    .replace(/<table[\s\S]*?<\/table>/gi, (t) => `\n${tableToLines(t)}\n`)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|section|article|blockquote|pre)>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  s = decodeEntities(s);
  return s
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n\n(?=- )/g, "\n") // các mục danh sách liền nhau, không cách dòng trống
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
