/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U5 — pure labels/score bands for the "Lượt & công cụ" view.
export const WHY_LABEL: Record<string, string> = {
  expected_tool_missing: "Không gọi công cụ cần gọi",
  expected_tool_failed: "Công cụ gọi bị lỗi",
  wrong_domain_tool: "Gọi công cụ sai loại việc",
  file_against_no_file: "Tạo file dù dặn không tạo",
  asked_instead: "Hỏi lại khi đã đủ dữ kiện",
  expected_dropped: "Công cụ cần bị lọc mất",
  followup_correction: "Người dùng sửa lại",
  followup_redo: "Người dùng bảo làm lại",
  followup_thumbs_down: "Người dùng chê",
  followup_more_info: "Cần thêm chi tiết",
};
export const whyLabel = (w: string): string => WHY_LABEL[w] ?? w;

export type ScoreBand = "good" | "review" | "bad" | "none";
export function scoreBand(score: number | null | undefined): ScoreBand {
  if (score === null || score === undefined) return "none";
  return score >= 80 ? "good" : score >= 50 ? "review" : "bad";
}
export const BAND_TONE: Record<ScoreBand, "green" | "amber" | "red" | "gray"> = { good: "green", review: "amber", bad: "red", none: "gray" };

export const FLOW_LABEL: Record<string, string> = { owner_chat: "Chủ/nhân sự", care: "Khách", group: "Nhóm", background: "Việc nền", scheduled: "Hẹn giờ" };
export const CALL_KIND_LABEL: Record<string, string> = { chat: "Trò chuyện", single: "Một lệnh", multi: "Nhiều bước", status: "Hỏi tiến độ", answer: "Trả lời cổng", note: "Ghi chú", none: "Chưa phân loại" };

/** The expected tools that were not called (paints the "mong đợi" cell amber). */
export function missingExpected(expected: string[], called: { tool: string; ok: boolean }[]): string[] {
  const got = new Set(called.map((c) => c.tool));
  return expected.filter((t) => !got.has(t));
}

export type CallFilters = { days: number; flow: string; kind: string; low: boolean; why: string };
export function parseCallFilters(get: (k: string) => string): CallFilters {
  const d = Number(get("days"));
  return { days: [1, 7, 30].includes(d) ? d : 7, flow: get("flow"), kind: get("kind"), low: get("low") === "1", why: get("why") };
}
/** Query for GET /api/calls (undefined values are dropped by the client). */
export function callsQuery(f: CallFilters, before?: number | null): Record<string, string | number | undefined> {
  return { days: f.days, flow: f.flow || undefined, kind: f.kind || undefined, max_score: f.low ? 49 : undefined, why: f.why || undefined, limit: 50, before: before ?? undefined };
}
