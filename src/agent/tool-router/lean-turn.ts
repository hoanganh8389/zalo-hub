/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.4 — lượt GỌN khi provider báo tràn ngữ cảnh. Thuần hàm.

/**
 * Ca thật 23:35 (lượt 12811): OpenRouter đẩy `gpt-5.6-luna-pro` sang DeepInfra, trần 32.768 token, còn lượt gửi 136.143 token.
 * Riêng bộ tool đã khoảng 20–30 nghìn token, nên chỉ cắt lịch sử thì vẫn tràn.
 * Lượt chạy lại gọn gồm hai việc:
 *   ① lịch sử cắt theo ĐÚNG trần provider vừa báo (≈ 35% trần), không phải ước lượng 128k;
 *   ② model chính chỉ nhận các tool LIÊN QUAN câu đang hỏi: ứng viên của bộ chọn + xếp hạng thêm tối đa 10. Không ứng viên ⇒ không tool, model trả lời chữ.
 */
import { rankTools, type ToolEntry } from "./tool-index.js";

/** trần token provider nói trong câu lỗi (DeepInfra "max_num_tokens (32768)", OpenAI "maximum context length is 32768") */
export function contextLimitOf(err: unknown): number | undefined {
  const e = err as { message?: unknown; responseBody?: unknown } | null;
  const s = [typeof err === "string" ? err : "", typeof e?.message === "string" ? e.message : "", typeof e?.responseBody === "string" ? e.responseBody : ""].join(" ");
  const m = /max_num_tokens\s*\(?\s*(\d{4,7})|maximum context length is\s*(\d{4,7})|context (?:length|window) (?:of|is)\s*(\d{4,7})/i.exec(s);
  const n = m ? Number(m[1] ?? m[2] ?? m[3]) : NaN;
  return Number.isFinite(n) && n >= 2000 ? n : undefined;
}

/** ngân sách token cho LỊCH SỬ ở lượt gọn: biết trần ⇒ 35% trần (phần còn lại cho system + tool gọn + câu trả lời); không biết ⇒ nửa ngân sách cũ */
export function leanHistoryBudget(limit: number | undefined, normalBudget: number): number {
  return limit ? Math.max(2000, Math.min(Math.floor(limit * 0.35), Math.floor(normalBudget / 2))) : Math.floor(normalBudget / 2);
}

/** tool giữ lại ở lượt gọn: ứng viên bộ chọn đã xếp + xếp hạng câu hiện tại (≤ 10) */
export function leanToolKeys(text: string, index: readonly ToolEntry[], routerCandidates: readonly string[]): Set<string> {
  return new Set([...routerCandidates, ...rankTools(text, index, 10).map((r) => r.key)]);
}
