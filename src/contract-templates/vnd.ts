/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT2 — new file: tiền đồng (định dạng, đọc số thành chữ) và ngày theo kiểu của đoạn mẫu. Thuần hàm.

/**
 * PHASE-0.120 doc 70 BR-2 - tiền, bằng chữ và ngày trong hợp đồng do CODE tính, không do model: model sai số học và hay đọc sai chữ số tiếng Việt
 * ("một trăm linh năm", "hai mươi lăm", "hai mươi mốt"). Mọi hàm ở đây có test bảng giá trị.
 */

const DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const GROUP_UNITS = ["", "nghìn", "triệu", "tỷ"];
export const MAX_VND = 999_999_999_999;

/** Một nhóm 3 chữ số (1..999). `hasHigher` = còn nhóm lớn hơn khác 0 ⇒ phải đọc "không trăm", "linh". */
function readTriple(n: number, hasHigher: boolean): string {
  const tram = Math.floor(n / 100);
  const chuc = Math.floor((n % 100) / 10);
  const don = n % 10;
  const parts: string[] = [];
  if (tram > 0 || hasHigher) parts.push(`${DIGITS[tram]} trăm`);
  if (chuc > 1) parts.push(`${DIGITS[chuc]} mươi`);
  else if (chuc === 1) parts.push("mười");
  else if (don > 0 && (tram > 0 || hasHigher)) parts.push("linh");
  if (don > 0) {
    if (chuc > 1 && don === 1) parts.push("mốt");
    else if (chuc >= 1 && don === 5) parts.push("lăm");
    else if (chuc > 1 && don === 4) parts.push("tư");
    else parts.push(DIGITS[don]!);
  }
  return parts.join(" ");
}

/** 36000000 → "ba mươi sáu triệu" (không kèm "đồng"). null nếu ngoài khoảng 0…999 tỷ hoặc không phải số nguyên. */
export function vndToWords(n: number): string | null {
  if (!Number.isInteger(n) || n < 0 || n > MAX_VND) return null;
  if (n === 0) return "không";
  const groups: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 1000)) groups.push(x % 1000);
  const out: string[] = [];
  for (let g = groups.length - 1; g >= 0; g--) {
    const v = groups[g]!;
    if (v === 0) continue;
    const hasHigher = groups.slice(g + 1).some((x) => x > 0);
    const unit = GROUP_UNITS[g]!;
    out.push(`${readTriple(v, hasHigher)}${unit ? ` ${unit}` : ""}`);
  }
  return out.join(" ");
}

export type MoneyStyle = "dot" | "comma" | "plain";

export function formatVnd(n: number, style: MoneyStyle = "dot"): string {
  const s = String(Math.trunc(n));
  if (style === "plain") return s;
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, style === "dot" ? "." : ",");
}

/** Kiểu dấu phân cách của một đoạn mẫu: "12.000.000" ⇒ dot, "12,000,000" ⇒ comma, còn lại ⇒ plain */
export function moneyStyleOf(sample: string): MoneyStyle {
  if (/\d{1,3}(\.\d{3})+/.test(sample)) return "dot";
  if (/\d{1,3}(,\d{3})+/.test(sample)) return "comma";
  return "plain";
}

/**
 * "1.200.000", "1,200,000", "1200000", "1.200.000 đồng", "1.200.000đ", "VND 1200000" → số nguyên; mọi thứ khác (thập phân, chữ lạ, rỗng, âm) → null.
 * Nhóm phân cách phải đủ 3 chữ số: "1.5" và "12.34.567" bị từ chối (mơ hồ), để cell hỏi lại thay vì tự đoán.
 */
export function parseVnd(input: string | number): number | null {
  if (typeof input === "number") return Number.isInteger(input) && input >= 0 && input <= MAX_VND ? input : null;
  const s = input.trim().toLowerCase().replace(/\s+/g, "").replace(/(vnđ|vnd|đồng|đ)$/, "").replace(/^(vnđ|vnd)/, "");
  if (!/^\d+$/.test(s) && !/^\d{1,3}([.,]\d{3})+$/.test(s)) return null;
  const n = Number(s.replace(/[.,]/g, ""));
  return Number.isSafeInteger(n) && n <= MAX_VND ? n : null;
}

/** Bằng chữ theo kiểu của đoạn mẫu: giữ chữ HOA đầu câu nếu mẫu viết hoa, và đuôi "đồng chẵn" / "đồng" nếu mẫu có */
export function wordsLikeSample(n: number, sample: string): string | null {
  const w = vndToWords(n);
  if (w === null) return null;
  // dấu câu / khoảng trắng cuối đoạn mẫu (")." sau "đồng chẵn") thuộc về đoạn mẫu nên PHẢI được giữ lại, không được nuốt
  const trailing = /[\s.),;:]*$/.exec(sample)![0];
  const core = sample.slice(0, sample.length - trailing.length);
  const tail = /đồng\s+chẵn$/i.test(core) ? " đồng chẵn" : /đồng$/i.test(core) ? " đồng" : "";
  const text = `${w}${tail}`;
  return `${/^\p{Lu}/u.test(sample.trim()) ? text.charAt(0).toUpperCase() + text.slice(1) : text}${trailing}`;
}

/* ───────────────────────────── ngày ───────────────────────────── */

export type YMD = { y: number; m: number; d: number };

const daysIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const validYmd = (y: number, m: number, d: number): boolean => y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);

/** "16/10/2026", "5/11/2026", "2026-11-05", "ngày 5 tháng 11 năm 2026" → {y,m,d}; ngày không có thật (30/02) → null */
export function parseDate(input: string): YMD | null {
  const s = input.trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return validYmd(Number(m[3]), Number(m[2]), Number(m[1])) ? { y: Number(m[3]), m: Number(m[2]), d: Number(m[1]) } : null;
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3])) ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
  m = /(\d{1,2})\s*tháng\s*(\d{1,2})\s*năm\s*(\d{4})/i.exec(s);
  if (m) return validYmd(Number(m[3]), Number(m[2]), Number(m[1])) ? { y: Number(m[3]), m: Number(m[2]), d: Number(m[1]) } : null;
  return null;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * Viết ngày mới theo ĐÚNG kiểu của đoạn mẫu, giữ phần chữ xung quanh:
 *   "16/10/2026" → "05/11/2026" (giữ 2 chữ số nếu mẫu có số 0 đứng đầu: "05/11" hay "5/11")
 *   "ngày 16 tháng 10 năm 2026, tại Hà Nội" → "ngày 5 tháng 11 năm 2026, tại Hà Nội" (kiểu chữ chỉ đệm 0 khi mẫu có số 0 đứng đầu)
 * null nếu đoạn mẫu không chứa ngày theo hai kiểu trên.
 */
export function dateLikeSample(sample: string, to: YMD): string | null {
  const slash = /(\d{1,2})([/.-])(\d{1,2})\2(\d{4})/.exec(sample);
  if (slash) {
    const dd = slash[1]!.length === 2 ? pad2(to.d) : String(to.d);
    const mm = slash[3]!.length === 2 ? pad2(to.m) : String(to.m);
    return sample.replace(slash[0], `${dd}${slash[2]}${mm}${slash[2]}${to.y}`);
  }
  const words = /(\d{1,2})(\s*tháng\s*)(\d{1,2})(\s*năm\s*)(\d{4})/i.exec(sample);
  if (words) {
    // "ngày 16 tháng 10" là hai chữ số TỰ NHIÊN, không phải đệm 0: chỉ đệm khi mẫu có số 0 đứng đầu ("ngày 06 tháng 01")
    const dd = words[1]!.startsWith("0") ? pad2(to.d) : String(to.d);
    const mm = words[3]!.startsWith("0") ? pad2(to.m) : String(to.m);
    return sample.replace(words[0], `${dd}${words[2]}${mm}${words[4]}${to.y}`);
  }
  return null;
}
