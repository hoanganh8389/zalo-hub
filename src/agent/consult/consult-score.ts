/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2 — bản TS của công thức điểm D95-16 (site `BizCity_Commerce_Consult_Score`), cùng fixture consult/search.score.json

/**
 * Cell KHÔNG chấm điểm trong lượt thật (R-BCB-1/2: client chấm điểm xác định trên dữ liệu của nó). Bản này chỉ để test/eval
 * dựng `consult-result@1` giả và để fixture dùng chung giữ hai phía trung thực: mọi `expect` của `search.score.json` phải ra
 * đúng từng số, từng mã lý do. Hàm THUẦN, không I/O.
 *
 *   score = 35·aud + 25·goal + 15·facet + 10·budget + 5·stock + 5·pop + 5·tier   (cộng ĐÚNG thứ tự này, làm tròn nửa lên)
 *   excluded_by ≠ ∅ ⇒ score 0 (lý do vẫn tính như thường)
 */

export type BizCityScoreProduct = {
  ref: string;
  name: string;
  short?: string;
  categories?: string[];
  attrs?: Record<string, string>;
  price?: number | null;
  stock?: "instock" | "low" | "out" | string;
  /** đã chuẩn hoá 0..1 trong nhóm (site tính từ total_sales + rating) */
  pop?: number;
  /** [min, max] theo THÁNG, suy từ thuộc tính khi thiếu meta */
  age_range_months?: [number, number] | number[];
};

export type BizCityScoreAdvice = {
  tier?: string;
  audience?: string[];
  age_min?: number | null;
  age_max?: number | null;
  age_unit?: "year" | "month" | string;
  goals?: string[];
  avoid_for?: string[];
} | null;

export type BizCityScoreNeed = {
  for_whom?: string;
  age?: number | null;
  age_unit?: "year" | "month" | string;
  goals?: string[];
  constraints?: string[];
  budget_max?: number | null;
  facets?: Record<string, string>;
};

export type BizCityScoreInput = { product: BizCityScoreProduct; advice: BizCityScoreAdvice; need: BizCityScoreNeed; synonyms?: string[] };

export type BizCityScoreMatch = { score: number; basis: "advice" | "attrs"; reasons: string[]; gaps: string[]; excluded_by: string[] };

/** lowercase → NFD → bỏ dấu (U+0300–U+036F) → đ→d → gộp khoảng trắng → trim (PHP: remove_accents + mb_strtolower) */
export function bizcityConsultNorm(s: unknown): string {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();
}

/** `text` chứa `term` (đã chuẩn hoá), hoặc có cặp đồng nghĩa `a=b` mà term bằng một vế và text chứa vế kia */
export function bizcityConsultHasTerm(text: string, term: string, synonyms: readonly string[] = []): boolean {
  const t = bizcityConsultNorm(term);
  if (!t) return false;
  const hay = bizcityConsultNorm(text);
  if (hay.includes(t)) return true;
  for (const pair of synonyms) {
    const [a, b] = String(pair).split("=").map(bizcityConsultNorm);
    if (!a || !b) continue;
    if (t === a && hay.includes(b)) return true;
    if (t === b && hay.includes(a)) return true;
  }
  return false;
}

/** [2026-10-11 Johnny Chu - Chu Hoàng Anh] D95-16 v1.1 — ≥ 2 từ nội dung (≥ 3 chữ) và ít nhất một nửa có trong chữ của món ⇒ khớp một phần */
/** v1.1b — điều kiện phủ định ("không sỏi thận") là điều khách KHÔNG có: không bao giờ dùng để loại món */
export function bizcityConsultIsNegated(norm: string): boolean {
  return /^(khong|ko|k|chua tung|chua|no|not|without)/.test(norm);
}

export function bizcityConsultPartialTerm(text: string, term: string): boolean {
  const words = [...new Set(bizcityConsultNorm(term).split(" ").filter((w) => w.length >= 3))];
  if (words.length < 2) return false;
  const hay = ` ${bizcityConsultNorm(text).replace(/[^a-z0-9]+/g, " ")} `;
  return words.filter((w) => hay.includes(` ${w} `)).length * 2 >= words.length;
}

const months = (v: number, unit: string | undefined): number => (unit === "month" ? v : v * 12);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Khoảng tuổi (tháng) của món: meta advice thắng `age_range_months`; không có ⇒ null (chưa biết) */
function ageRange(product: BizCityScoreProduct, advice: BizCityScoreAdvice): [number, number] | null {
  const lo = num(advice?.age_min);
  const hi = num(advice?.age_max);
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] khớp PHP: một đầu cũng đủ (thiếu đầu dưới = 0, thiếu đầu trên = vô hạn)
  if (advice && (lo !== null || hi !== null)) return [lo === null ? 0 : months(lo, advice.age_unit), hi === null ? Infinity : months(hi, advice.age_unit)];
  const r = product.age_range_months;
  if (Array.isArray(r) && r.length === 2 && num(r[0]) !== null && num(r[1]) !== null) return [r[0]!, r[1]!];
  return null;
}

/** Làm tròn nửa lên, khử sai số dấu phẩy động trước (91.4999999 ⇒ 91.5 ⇒ 92) */
function roundHalfUp(x: number): number {
  return Math.floor(Math.round(x * 1e6) / 1e6 + 0.5);
}

export function bizcityConsultScore(input: BizCityScoreInput): BizCityScoreMatch {
  const { product, advice, need } = input;
  const syn = input.synonyms ?? [];
  const reasons: string[] = [];
  const gaps: string[] = [];
  const productText = [product.name, product.short ?? "", ...(product.categories ?? [])].join(" ");
  const attrsText = Object.values(product.attrs ?? {}).join(" ");

  // aud = 0.5·tuổi + 0.5·đối tượng (1 khớp · 0 không · 0.5 chưa biết)
  let ageV = 0.5;
  if (num(need.age) === null) gaps.push("age");
  else {
    const range = ageRange(product, advice);
    if (range) ageV = months(need.age!, need.age_unit) >= range[0] && months(need.age!, need.age_unit) <= range[1] ? 1 : 0;
  }
  let forV = 0.5;
  const forWhom = String(need.for_whom ?? "").trim();
  if (!forWhom) gaps.push("for_whom");
  else if (advice && (advice.audience ?? []).length > 0) forV = bizcityConsultHasTerm((advice.audience ?? []).join(" | "), forWhom, syn) ? 1 : ageV === 1 ? 0.5 : 0; // v1.1b: tuổi đã khớp ⇒ lệch chữ là chưa rõ
  else forV = bizcityConsultHasTerm(productText, forWhom, syn) ? 1 : 0.5; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] D95-16 v1.1 — không có audience khai ⇒ chữ món không nhắc người ≠ không hợp
  const aud = 0.5 * ageV + 0.5 * forV;
  if (ageV === 1) reasons.push("age_fit");
  if (forV === 1) reasons.push("audience_fit");

  // goal = số nhu cầu trúng / số nhu cầu (meta goals nếu có, không thì chữ của món)
  const goals = (need.goals ?? []).filter((g) => String(g).trim() !== "");
  let goal = 0.5;
  if (goals.length === 0) gaps.push("goals");
  else {
    const hay = advice && (advice.goals ?? []).length > 0 ? `${(advice.goals ?? []).join(" | ")} | ${productText} ${attrsText}` : `${productText} ${attrsText}`; // v1.1b: meta + chữ của món
    const hits = goals.filter((g) => bizcityConsultHasTerm(hay, g, syn));
    const partial = goals.filter((g) => !hits.includes(g) && bizcityConsultPartialTerm(hay, g)).length; // D95-16 v1.1: nửa điểm
    goal = (hits.length + 0.5 * partial) / goals.length;
    for (const g of hits) reasons.push(`goal:${bizcityConsultNorm(g)}`);
  }

  // facet = số thuộc tính khách chọn khớp / số thuộc tính chọn; không chọn ⇒ 0.5 (không phải khoảng trống)
  const facets = Object.entries(need.facets ?? {}).filter(([k, v]) => k.trim() !== "" && String(v).trim() !== "");
  let facet = 0.5;
  if (facets.length > 0) {
    const attrs = Object.entries(product.attrs ?? {});
    const hits = facets.filter(([k, v]) => {
      const a = attrs.find(([ak]) => bizcityConsultNorm(ak) === bizcityConsultNorm(k));
      return a ? bizcityConsultNorm(a[1]).includes(bizcityConsultNorm(v)) : false;
    });
    facet = hits.length / facets.length;
    for (const [k] of hits) reasons.push(`facet:${bizcityConsultNorm(k)}`);
  }

  // budget: ≤ max ⇒ 1 · ≤ 115 % ⇒ 0.5 · còn lại 0 · không có ngân sách ⇒ 0.5 + khoảng trống · món không giá ⇒ 0.5
  const max = num(need.budget_max);
  const price = num(product.price);
  let budget = 0.5;
  if (max === null || max <= 0) gaps.push("budget_max");
  else if (price !== null) budget = price <= max ? 1 : price * 100 <= max * 115 ? 0.5 : 0; // số nguyên: tránh 1.15·max lệch dấu phẩy động
  if (budget === 1) reasons.push("budget_fit");

  const stock = product.stock === "instock" ? 1 : product.stock === "low" ? 0.5 : 0;
  if (stock === 1) reasons.push("in_stock");
  const pop = Math.min(1, Math.max(0, num(product.pop) ?? 0));
  const tierName = advice?.tier ?? "";
  const tier = tierName === "strategic" ? 1 : tierName === "core" ? 0.6 : tierName === "clearance" ? 0.4 : 0;
  if (tierName === "strategic") reasons.push("strategic");

  // chống chỉ định: ràng buộc của khách trùng avoid_for (hai chiều chứa nhau)
  const excluded_by = (need.constraints ?? []).filter((c) => {
    const nc = bizcityConsultNorm(c);
    return nc !== "" && !bizcityConsultIsNegated(nc) && (advice?.avoid_for ?? []).some((a) => {
      const na = bizcityConsultNorm(a);
      return na !== "" && (nc.includes(na) || na.includes(nc));
    });
  });

  let sum = 0;
  sum += 35 * aud;
  sum += 25 * goal;
  sum += 15 * facet;
  sum += 10 * budget;
  sum += 5 * stock;
  sum += 5 * pop;
  sum += 5 * tier;
  return { score: excluded_by.length > 0 ? 0 : roundHalfUp(sum), basis: advice ? "advice" : "attrs", reasons, gaps, excluded_by };
}
