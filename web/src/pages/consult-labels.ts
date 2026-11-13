/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7/CU2 — nhãn + đích cho trang Tư vấn và thẻ "Tư vấn" ở Trace (THUẦN, có test).

export type ConsultKpiKey = "questions_before_first_suggestion" | "chosen_rate" | "no_match_rate";

/** Lệch đích ⇒ ô đổi màu (doc 70 §0): câu hỏi ≤ 2 · được chọn ≥ 50 % · không khớp ≤ 5 %. Chưa có phiên ⇒ trung tính. */
export function consultKpiState(key: ConsultKpiKey, value: number, target: number, sessions: number): "good" | "bad" | "none" {
  if (sessions <= 0) return "none";
  if (key === "chosen_rate") return value >= target ? "good" : "bad";
  return value <= target ? "good" : "bad";
}

export const pct = (rate: number) => `${Math.round(rate * 100)}%`;

export const PROPOSAL_KIND_LABEL: Record<string, string> = { product_advice: "meta món", category_ask: "câu hỏi nhóm", scenario_from_template: "kịch bản" };

export const PROPOSAL_STATUS: Record<string, { label: string; tone: "green" | "amber" | "gray" | "red" }> = {
  pending: { label: "chờ duyệt", tone: "amber" },
  approved: { label: "đã duyệt", tone: "green" },
  rejected: { label: "bị bỏ", tone: "gray" },
  blocked: { label: "site chặn (đã bỏ trong 30 ngày)", tone: "gray" },
};

export function proposalStatus(s: string): { label: string; tone: "green" | "amber" | "gray" | "red" } {
  return PROPOSAL_STATUS[s] ?? { label: s, tone: "gray" };
}

/** Tên khoá nhu cầu ⇒ chữ người đọc (không bao giờ có giá trị) */
export const NEED_KEY_LABEL: Record<string, string> = { age: "độ tuổi", for_whom: "dùng cho ai", goals: "nhu cầu", constraints: "điều cần tránh", budget_max: "ngân sách", form: "dạng", age_unit: "đơn vị tuổi" };
export const needKeys = (keys: readonly string[]) => (keys.length ? keys.map((k) => NEED_KEY_LABEL[k] ?? k).join(", ") : "(chưa nêu)");

/** 5 bước luật bác sĩ (mockup ④) */
export const CONSULT_STEPS = ["Hỏi", "Hiểu", "Tìm", "Khớp", "Gợi ý"] as const;

/** Kết quả của một ứng viên trên thẻ Trace: gợi ý · dưới ngưỡng · loại (chống chỉ định) · ngoài top */
export function candidateVerdict(c: { ref: string; score: number; excluded: boolean }, threshold: number, picked: readonly string[]): { label: string; tone: "green" | "amber" | "red" | "gray" } {
  if (c.excluded) return { label: "loại · chống chỉ định", tone: "red" };
  if (picked.includes(c.ref)) return { label: "gợi ý", tone: "green" };
  if (c.score < threshold) return { label: "dưới ngưỡng", tone: "amber" };
  return { label: "ngoài top", tone: "gray" };
}
