/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G8b — chọn khoảng trống đáng đề xuất + câu lệnh soạn nháp + đọc nháp (THUẦN, có test).
// Lưới an toàn doc 70 §4.4: chỉ mục lặp ≥ 3; nháp chỉ là DỮ LIỆU cho chủ duyệt (product-advice@1 / term meta), cell không tự ghi gì vào site.
import type { BizCityConsultGaps } from "./consult-gaps.js";
import { CONSULT_REPEAT_MIN } from "./consult-gaps.js";

export type BizCityProposalKind = "product_advice" | "category_ask" | "scenario_from_template";

export type BizCityProposalCandidate = {
  kind: BizCityProposalKind;
  /** site: `product:<id>` hoặc `product_cat:<id>` */
  target_ref: string;
  target_label: string;
  count: number;
  /** tên khoá nhu cầu (không giá trị) làm ngữ cảnh cho nháp */
  keys: string[];
  reason: "missing_ask" | "no_match" | "declined";
};

const catId = (groupRef: string) => /^cat:(\d+)$/.exec(groupRef)?.[1] ?? null;

/** Khoảng trống ⇒ đề xuất (≥ 3 lần lặp). Nhóm chưa quy về `cat:<id>` thì site không tìm được đích ⇒ bỏ. Gộp cùng đích. */
export function bizcityProposalCandidates(gaps: BizCityConsultGaps, labelOf: (groupRef: string) => string): BizCityProposalCandidate[] {
  const out: BizCityProposalCandidate[] = [];
  const add = (c: BizCityProposalCandidate) => {
    const same = out.find((x) => x.kind === c.kind && x.target_ref === c.target_ref);
    if (same) {
      same.count += c.count;
      same.keys = [...new Set([...same.keys, ...c.keys])];
    } else out.push(c);
  };
  for (const g of gaps.missing_ask) {
    const id = catId(g.group_ref);
    if (id && g.count >= CONSULT_REPEAT_MIN) add({ kind: "category_ask", target_ref: `product_cat:${id}`, target_label: labelOf(g.group_ref), count: g.count, keys: [g.ask], reason: "missing_ask" });
  }
  for (const g of gaps.no_match) {
    const id = catId(g.group_ref);
    if (id && g.count >= CONSULT_REPEAT_MIN) add({ kind: "category_ask", target_ref: `product_cat:${id}`, target_label: labelOf(g.group_ref), count: g.count, keys: g.need_keys, reason: "no_match" });
  }
  for (const d of gaps.declined) {
    if (d.suggested >= CONSULT_REPEAT_MIN && /^product:\d+$/.test(d.ref)) add({ kind: "product_advice", target_ref: d.ref, target_label: d.ref, count: d.suggested, keys: [], reason: "declined" });
  }
  return out.sort((a, b) => b.count - a.count);
}

const KEY_VI: Record<string, string> = { age: "độ tuổi", for_whom: "dùng cho ai", goals: "nhu cầu/mục tiêu", constraints: "điều cần tránh (dị ứng, kiêng)", budget_max: "ngân sách", form: "dạng sản phẩm" };
const vi = (k: string) => KEY_VI[k] ?? k;

/** Câu lệnh cho model rẻ của cell (mục đích `summary`). Chỉ tên nhóm/món + tên khoá + số lần - không câu chữ của khách. */
export function bizcityProposalPrompt(c: BizCityProposalCandidate, product?: { name: string; short: string } | null): string {
  const head = "Bạn soạn BẢN NHÁP để chủ cửa hàng duyệt (không tự áp dụng). Chỉ trả về MỘT object JSON, không giải thích, tiếng Việt có dấu.";
  if (c.kind === "category_ask") {
    const why =
      c.reason === "missing_ask"
        ? `Trong 7 ngày, khách phải tự nói về: ${c.keys.map(vi).join(", ")} (${c.count} lần) mà nhóm chưa hỏi trước.`
        : `Trong 7 ngày, ${c.count} lượt khách tìm theo (${c.keys.map(vi).join(", ") || "nhu cầu chung"}) nhưng không có món nào khớp đủ.`;
    return `${head}\nNhóm hàng: «${c.target_label}».\n${why}\nSoạn câu hỏi đầu cho nhóm này để tư vấn viên hỏi gộp trong MỘT tin.\nDạng: {"ask_first": ["câu hỏi ≤ 120 ký tự", "..."], "synonyms": ["từ=từ đồng nghĩa"]} - ask_first ≤ 3 câu, synonyms ≤ 5 (có thể rỗng).`;
  }
  const info = product ? `Món: «${product.name}». Mô tả ngắn: ${product.short.slice(0, 300)}` : `Món: ${c.target_ref} (cell không có mô tả).`;
  return `${head}\n${info}\nMón này được gợi ý ${c.count} lần trong 7 ngày nhưng phần lớn khách không chọn - có thể meta đối tượng/nhu cầu chưa đúng.\nĐề xuất meta tư vấn thận trọng, chỉ điều suy ra được từ tên/mô tả; không bịa công dụng y tế.\nDạng: {"audience": ["≤ 40 ký tự"], "goals": ["≤ 40 ký tự"], "key_questions": ["câu hỏi ≤ 120 ký tự"]} - audience ≤ 5, goals ≤ 6, key_questions ≤ 3.`;
}

const strs = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim().slice(0, max)).slice(0, n) : []);

/** Chữ model ⇒ nháp hợp lệ theo trần product-advice@1 (doc 25 §1.3); rỗng / hỏng ⇒ null (không gửi). */
export function bizcityParseProposalDraft(kind: BizCityProposalKind, text: string): Record<string, unknown> | null {
  const m = /\{[\s\S]*\}/.exec(text ?? "");
  if (!m) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(m[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  if (kind === "category_ask") {
    const ask = strs(o.ask_first, 3, 120);
    return ask.length ? { v: 1, ask_first: ask, synonyms: strs(o.synonyms, 5, 60) } : null;
  }
  const d = { v: 1, audience: strs(o.audience, 5, 40), goals: strs(o.goals, 6, 40), key_questions: strs(o.key_questions, 3, 120) };
  return d.audience.length + d.goals.length + d.key_questions.length > 0 ? d : null;
}
