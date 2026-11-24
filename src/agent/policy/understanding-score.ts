/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-12 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B1 — độ hiểu tất định (doc 20 §3 U3, brain-policy@1): hàm THUẦN, fixture chung contracts/fixtures/policy/understanding.json

/**
 * "Độ hiểu" (0–100) = tổng trọng số của các trường ĐÃ BIẾT của một gói (`policy.packs[<id>].need`), làm tròn nửa lên như
 * D95-16 (`consult-score.ts`). Cell chấm TRƯỚC khi tool chạy, không gọi model (R-BCB-1: một vòng suy nghĩ).
 *
 * Luật (doc 20 §2 quy tắc 1–3, LANE-BC S100-B1):
 *   1. Trọng số phải cộng đúng 100 — lệch ⇒ throw (validator site đã chặn; đây là lưới cuối).
 *   2. Trường "đã biết" khi `need` có giá trị (nguồn `need`) — hoặc `known` báo nguồn khác (`contact` · `memory` · `schedule`).
 *      Giá trị rỗng / null / mảng rỗng / object rỗng / "không rõ" · "chưa biết" · "unknown" · "?" = CHƯA biết.
 *      `need` khớp trường theo tên, hoặc tên + hậu tố quen thuộc của schema tool (`goal` ⇐ `goals`, `budget` ⇐ `budget_max`,
 *      `product` ⇐ `product_id`, `facet` ⇐ `facets`…) — xem FIELD_SUFFIXES.
 *   3. Trường trong `avoidKeys` (chống chỉ định) KHÔNG cộng điểm: có giá trị ⇒ basis `avoid`, không hỏi lại; chưa có ⇒ vẫn là
 *      trường thiếu (hỏi theo trọng số như mọi trường).
 *   4. `missing` = trường chưa biết theo trọng số GIẢM (bằng nhau ⇒ thứ tự khai trong `weights`); `ask_points` = ≤ maxPoints
 *      (mặc định 3, kẹp 1–3) trường đầu của `missing`.
 * Không đọc/ghi gì ngoài tham số; không trả giá trị nhu cầu (R-CID-11) — chỉ tên trường và nguồn.
 */

export type UnderstandingSource = "need" | "contact" | "memory" | "schedule";
export type UnderstandingBasis = UnderstandingSource | "avoid";

export type UnderstandingInput = {
  /** nhu cầu model nói lại (args của tool hành động, hoặc `args.need` của tool tìm) */
  need: Record<string, unknown>;
  /** trường biết từ nguồn khác của lượt (chỉ có/không, không nội dung) */
  known?: Record<string, UnderstandingSource>;
  /** trọng số của gói — cộng đúng 100 */
  weights: Record<string, number>;
  /** trường chống chỉ định — không bao giờ nâng điểm */
  avoidKeys?: readonly string[];
  /** ≤ 3 ý mỗi tin hỏi (R-BCB-9 v1.4.1) */
  maxPoints?: number;
};

export type UnderstandingResult = {
  score: number;
  missing: string[];
  ask_points: string[];
  basis: Record<string, UnderstandingBasis>;
};

export const UNDERSTANDING_MAX_POINTS = 3;

/** Hậu tố tên tham số mà schema tool hay dùng cho cùng một trường của `need` */
export const FIELD_SUFFIXES: readonly string[] = ["", "s", "_max", "_min", "_id", "_ids", "_name", "_ref"];

const UNKNOWN_WORDS: ReadonlySet<string> = new Set(["khong ro", "chua ro", "chua biet", "khong biet", "unknown", "n/a", "na", "?", "-", "none", "null"]);

function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

/** Giá trị có nghĩa "đã biết" không (THUẦN) */
export function bizcityHasValue(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "boolean") return true;
  if (typeof v === "string") {
    const f = fold(v);
    return f !== "" && !UNKNOWN_WORDS.has(f);
  }
  if (Array.isArray(v)) return v.some(bizcityHasValue);
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).some(bizcityHasValue);
  return false;
}

/** `need` có giá trị cho trường `field` (tên đúng hoặc tên + hậu tố quen thuộc) */
export function bizcityNeedHas(need: Record<string, unknown>, field: string): boolean {
  for (const suf of FIELD_SUFFIXES) {
    const k = `${field}${suf}`;
    if (Object.prototype.hasOwnProperty.call(need, k) && bizcityHasValue(need[k])) return true;
  }
  return false;
}

/** Làm tròn nửa lên, khử sai số dấu phẩy động trước (cùng `consult-score.ts`) */
function roundHalfUp(x: number): number {
  return Math.floor(Math.round(x * 1e6) / 1e6 + 0.5);
}

export function bizcityUnderstandingScore(input: UnderstandingInput): UnderstandingResult {
  const entries = Object.entries(input.weights ?? {});
  let sum = 0;
  for (const [k, w] of entries) {
    if (typeof w !== "number" || !Number.isFinite(w) || w < 0) throw new Error(`understanding_weights_invalid: trọng số "${k}" không hợp lệ`);
    sum += w;
  }
  if (Math.abs(sum - 100) > 1e-6) throw new Error(`understanding_weights_sum: tổng trọng số = ${sum}, phải đúng 100`);

  const need = input.need && typeof input.need === "object" && !Array.isArray(input.need) ? input.need : {};
  const known = input.known ?? {};
  const avoid = new Set(input.avoidKeys ?? []);
  const maxPoints = Math.max(1, Math.min(UNDERSTANDING_MAX_POINTS, Math.floor(input.maxPoints ?? UNDERSTANDING_MAX_POINTS)));

  let score = 0;
  const basis: Record<string, UnderstandingBasis> = {};
  const missing: { k: string; w: number; i: number }[] = [];
  entries.forEach(([k, w], i) => {
    const src: UnderstandingSource | null = bizcityNeedHas(need, k) ? "need" : known[k] ?? null;
    if (src === null) {
      missing.push({ k, w, i });
      return;
    }
    if (avoid.has(k)) {
      basis[k] = "avoid";
      return;
    }
    basis[k] = src;
    score += w;
  });
  const ordered = missing.sort((a, b) => b.w - a.w || a.i - b.i).map((m) => m.k);
  return { score: Math.max(0, Math.min(100, roundHalfUp(score))), missing: ordered, ask_points: ordered.slice(0, maxPoints), basis };
}
