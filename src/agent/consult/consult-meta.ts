/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-CU2/G5 — dựng `meta.consult` của lượt (thẻ "Tư vấn" ở Trace agent) và nhóm của lượt cho vết.
// THUẦN: không DB, không mạng. Không câu hỏi/đáp, không giá trị nhu cầu, không UID - chỉ ref, điểm, basis, ngưỡng, bước.
import type { ConsultMetaTrace } from "../../brain-core/trace/turn-meta.js";
import type { BizCityConsultPick } from "./consult-pick.js";
import type { BizCityConsultItem, BizCityConsultResult } from "./consult-result.js";

/**
 * Bước đạt tới (luật bác sĩ ① Hỏi ② Hiểu ③ Tìm ④ Khớp ⑤ Gợi ý): đã gọi tool tìm ⇒ ≥ 3; còn món qua ngưỡng ⇒ 4; thẻ đã gửi
 * (send_product_card) ⇒ 5 (tool đó nâng). `questions_asked` = số câu hỏi site gợi để hỏi tiếp khi chưa qua ngưỡng (gộp một tin);
 * `restated` = model đã gửi nhu cầu có cấu trúc (`need` có khoá) - dấu hiệu bước "Hiểu" đã làm.
 */
export function bizcityConsultMetaOf(p: {
  toolName: string;
  parsed: Pick<BizCityConsultResult, "domain" | "items">;
  pick: BizCityConsultPick<BizCityConsultItem>;
  minScore: number;
  needKeys: readonly string[];
  ms: number;
}): ConsultMetaTrace {
  const picked = p.pick.picks.map((x) => x.ref);
  return {
    domain: p.parsed.domain,
    step_reached: picked.length > 0 ? 4 : 3,
    questions_asked: p.pick.belowThreshold ? p.pick.askNext.length : 0,
    restated: p.needKeys.length > 0,
    tool: p.toolName,
    ms: Math.max(0, Math.round(p.ms)),
    candidates: p.parsed.items.slice(0, 5).map((it) => ({ ref: it.ref, score: it.match.score, basis: it.match.basis, excluded: (it.match.excluded_by ?? []).length > 0 })),
    threshold: p.minScore,
    picked,
    ...(p.pick.named.length > 0 ? { named: p.pick.named } : {}), // [2026-10-11 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G2b (R-BCB-9 ngoại lệ gọi đúng tên)
    next_tool: p.pick.picks[0]?.next_tool ?? "none",
  };
}

/** Nhóm của lượt: `group_id` model đã gửi ⇒ `cat:<id>`; không thì tên nhóm (`facts.group`) của món đầu; không có ⇒ "" */
export function bizcityConsultGroupRefOf(args: Record<string, unknown>, items: readonly Pick<BizCityConsultItem, "facts">[]): string {
  const g = args.group_id;
  const id = typeof g === "number" ? g : typeof g === "string" && /^\d+$/.test(g.trim()) ? Number(g) : NaN;
  if (Number.isInteger(id) && id > 0) return `cat:${id}`;
  return (items[0]?.facts?.group ?? "").trim().slice(0, 120);
}

/** send_product_card đã gửi thẻ ⇒ bước 5 */
export function bizcityConsultMetaCardSent(meta: ConsultMetaTrace | undefined): void {
  if (meta) meta.step_reached = 5;
}
