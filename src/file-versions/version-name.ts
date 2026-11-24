/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 04:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1, FV-2) — tên file theo phiên bản. Thuần hàm.

/**
 * Bản đầu (v1) giữ tên gốc. Mỗi bản sửa: `<gốc> - v<n> sửa <yyyymmdd>-<HHmm>.<đuôi>` — có số bản, ngày, giờ; tên gốc không bị nối dài
 * ("… - sửa … - sửa …"): `rootOf` bỏ mọi đuôi phiên bản cũ (kể cả kiểu `- sửa yyyymmdd` của §11) trước khi đặt đuôi mới.
 */
const VERSION_TAIL = /(?:\s*-\s*v\d{1,3}\s+sửa\s+\d{8}(?:-\d{4})?|\s*-\s*sửa\s+\d{8}(?:-\d{4})?)+$/iu;

export function rootOf(fileName: string): { root: string; ext: string } {
  const name = fileName.normalize("NFC").trim();
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && dot >= name.length - 6 ? name.slice(dot + 1).toLowerCase() : "";
  // [2026-10-18 07:16 PM Johnny Chu - Chu Hoàng Anh] tiền tố "Riêng tư: " (WordPress private) lọt vào tên tải về ⇒ "Rieng-tu-…" — không thuộc tên tài liệu
  const base = (ext ? name.slice(0, dot) : name).replace(/^(?:riêng tư|rieng[-_ ]tu|private)\s*[:_-]\s*/iu, "");
  return { root: base.replace(VERSION_TAIL, "").trim() || base.trim(), ext };
}

const parts = (at: Date, tz: string): Record<string, string> =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );

/** `20261018-1624` */
export function versionStamp(at: Date, tz: string): string {
  const p = parts(at, tz);
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}`;
}

/** `18/10 16:24` (cho người đọc) */
export function versionWhen(at: Date, tz: string): string {
  const p = parts(at, tz);
  return `${p.day}/${p.month} ${p.hour}:${p.minute}`;
}

/** v1 ⇒ tên gốc; v ≥ 2 ⇒ `<gốc> - v<n> sửa <stamp>.<đuôi>` */
export function versionedName(fileName: string, v: number, at: Date, tz: string): string {
  const { root, ext } = rootOf(fileName);
  if (v <= 1) return ext ? `${root}.${ext}` : root;
  const tail = ` - v${v} sửa ${versionStamp(at, tz)}`;
  return ext ? `${root}${tail}.${ext}` : `${root}${tail}`;
}
