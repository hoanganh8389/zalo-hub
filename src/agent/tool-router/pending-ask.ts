/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 11:29 PM Johnny Chu - Chu Hoàng Anh] TOOL-ROUTER v1.3 — câu bộ chọn VỪA HỎI LẠI, để lượt sau ("có", "ok", "soạn đi", hoặc chủ trả lời bằng dữ liệu)
// đi tiếp ĐÚNG tool đó với tham số đã có (ca 23:1x: hỏi "có muốn gửi danh sách…" ⇒ chủ "có" ⇒ không ai nhớ việc dở ⇒ đính chính).
// Bộ nhớ trong tiến trình, theo cuộc trò chuyện (`<account>:<thread>`), sống 15 phút, đọc một lần. Cell khởi động lại ⇒ mất: lượt sau chạy như cũ (không hại).

export type PendingAsk = { tool: string; args: Record<string, unknown>; question: string; at: number };

const TTL_MS = 15 * 60_000;
const store = new Map<string, PendingAsk>();

export function rememberAsk(key: string, p: Omit<PendingAsk, "at">, now = Date.now()): void {
  store.set(key, { ...p, at: now });
  if (store.size > 2000) store.delete(store.keys().next().value!);
}

/** lấy và XOÁ (một lần) — hết hạn coi như không có */
export function takeAsk(key: string, now = Date.now()): PendingAsk | undefined {
  const p = store.get(key);
  store.delete(key);
  return p && now - p.at <= TTL_MS ? p : undefined;
}

/** xem câu đang chờ mà KHÔNG xoá (lớp ý định cần biết "có / 1" đang trả lời câu nào) */
export function peekAsk(key: string, now = Date.now()): PendingAsk | undefined {
  const p = store.get(key);
  return p && now - p.at <= TTL_MS ? p : undefined;
}

/**
 * [2026-10-22 10:37 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-QUEST-PENDING-ASK (case turn 13682: "tìm 5 nghiên cứu … rồi làm file Word" = ý định multi 0.96, nhưng cổng việc nền đóng
 * vì `pending_ask` của một câu bộ chọn hỏi từ trước, còn nhớ 15 phút). Một câu hỏi cũ chỉ chặn việc nền khi tin MỚI trông như một CÂU TRẢ LỜI
 * (ngắn, hoặc "ok / có / số"); một yêu cầu mới dài, rõ ý thì không bị câu cũ giữ lại. THUẦN.
 */
export function looksLikeAnswer(text: string): boolean {
  const t = (text ?? "").trim();
  if (t === "") return true; // file / ảnh không chữ: coi như đang trả lời việc dở (như trước)
  if (/^(ok|oke|ừ|ừm|uh|có|không|khong|được|duoc|đồng ý|dong y|ừ thì|vâng|dạ|đúng|sai|\d{1,2})\b/i.test(t)) return true;
  return t.length <= 40;
}

/** Câu đang chờ VÀ tin mới là câu trả lời của nó (cổng việc nền dùng cái này, không dùng peekAsk trần). */
export function askBlocksNewRequest(key: string, text: string, now = Date.now()): boolean {
  return peekAsk(key, now) !== undefined && looksLikeAnswer(text);
}

export function clearAsks(): void {
  store.clear();
}
