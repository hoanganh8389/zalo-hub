/**
 * Việc ghi của website đang CHỜ người dùng nói "đồng ý" (needs_confirmation, Q88-1) — nhớ qua lượt.
 *
 * Vì sao cần: lần gọi đầu của tool ghi (confirm: always) chỉ trả bản xem trước + `confirm_token`, rồi lượt kết thúc bằng câu hỏi
 * cho người dùng. Lượt kế ("đồng ý") model KHÔNG còn thấy token (lịch sử chỉ có chữ), nên nó gọi lại KHÔNG kèm token ⇒ site lại
 * trả một bản xem trước mới ⇒ bot hỏi lần hai, lặp mãi (thấy thật 2026-10-06 với `automation_run_scenario`).
 *
 * Cách làm vẫn là hội thoại, không phải máy trạng thái xác nhận: cell chỉ GHI NHỚ (tool, tham số cũ, token) và đưa lại cho model
 * ở lượt sau như một đoạn ngữ cảnh. Model tự đọc tin của người dùng; không có chuỗi "đồng ý" nào được so khớp ở đây, và token
 * vẫn một lần dùng, gắn với (tool, người, băm tham số) ở phía site — cell không tự xác nhận thay ai.
 *
 * Bộ nhớ trong tiến trình (một cell = một tiến trình), hạn 10 phút hoặc hạn của token. Mất khi khởi động lại ⇒ lùi về hành vi
 * cũ (xem trước lại), không bao giờ ghi nhầm.
 *
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh).
 * // [2026-10-06 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.6 — new file.
 */

export interface PendingConfirmation {
  /** khoá tool của cell (tên model gọi), vd `automation_run_scenario` */
  toolKey: string;
  args: Record<string, unknown>;
  token: string;
  expiresAtMs: number;
}

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;
const ARGS_MAX_CHARS = 800;

const store = new Map<string, PendingConfirmation>();

/** (số, cuộc trò chuyện) — một việc chờ mỗi cuộc, việc mới thay việc cũ */
export const pendingKey = (accountId: string, threadId: string): string => `${accountId}|${threadId}`;

const safeToken = (t: string): string => t.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 200);

function prune(now: number): void {
  for (const [k, v] of store) if (v.expiresAtMs <= now) store.delete(k);
  while (store.size > MAX_ENTRIES) {
    const first = store.keys().next().value;
    if (first === undefined) break;
    store.delete(first);
  }
}

export function rememberPending(
  key: string,
  p: { toolKey: string; args: Record<string, unknown>; token: string; expiresAt?: string },
  now: number = Date.now(),
): void {
  const token = safeToken(p.token);
  if (!key || !token) return;
  const fromSite = p.expiresAt ? Date.parse(p.expiresAt) : NaN;
  const expiresAtMs = Math.min(now + TTL_MS, Number.isFinite(fromSite) ? fromSite : now + TTL_MS);
  if (expiresAtMs <= now) return;
  const { confirm_token: _drop, ...args } = p.args;
  prune(now);
  store.delete(key); // đưa xuống cuối hàng (Map giữ thứ tự chèn)
  store.set(key, { toolKey: p.toolKey, args, token, expiresAtMs });
}

export function pendingOf(key: string, now: number = Date.now()): PendingConfirmation | null {
  const p = store.get(key);
  if (!p) return null;
  if (p.expiresAtMs <= now) {
    store.delete(key);
    return null;
  }
  return p;
}

export function clearPending(key: string): void {
  store.delete(key);
}

/**
 * [2026-10-08 11:20 PM Johnny Chu - Chu Hoàng Anh] Lần xác nhận gửi site NGUYÊN VĂN tham số của bản xem trước. Model chỉ thấy
 * ARGS_MAX_CHARS ký tự đầu (bài web dài hàng nghìn ký tự) nên không chép lại đúng được ⇒ site băm khác ⇒ "tham số không khớp bản
 * xem trước" (thấy thật 2026-10-08 23:10, tranghana.vn). Chỉ thay khi token model gửi TRÙNG token đang chờ của CÙNG tool; site vẫn
 * tự kiểm token (một lần dùng, gắn người + băm tham số) — cell không tự xác nhận thay ai. null ⇒ giữ tham số model gửi.
 */
export function bizcityConfirmArgs(p: PendingConfirmation | null, toolKey: string, args: Record<string, unknown>): Record<string, unknown> | null {
  const token = typeof args.confirm_token === "string" ? args.confirm_token : "";
  if (!p || !token || p.toolKey !== toolKey || p.token !== token) return null;
  return { ...p.args, confirm_token: p.token };
}

/** Đoạn ngữ cảnh đưa vào system prompt của lượt kế. */
export function pendingConfirmationSection(p: PendingConfirmation): string {
  const json = JSON.stringify(p.args);
  const args = json.length > ARGS_MAX_CHARS ? `${json.slice(0, ARGS_MAX_CHARS)}…` : json;
  return [
    "Việc đang chờ người dùng xác nhận (từ lượt trước — bản xem trước đã đọc cho họ, website CHƯA ghi gì):",
    `- tool: ${p.toolKey}`,
    `- tham số cũ: ${args}`,
    `- confirm_token: ${p.token}`,
    `Nếu tin nhắn mới nhất của người dùng là đồng ý rõ ràng với bản xem trước đó, gọi NGAY lại ĐÚNG tool ${p.toolKey} kèm confirm_token ở trên — chỉ cần gửi confirm_token (và tên kịch bản nếu tool đòi), cell tự gửi lại đúng tham số cũ của bản xem trước, KHÔNG viết lại nội dung. KHÔNG gọi để xem trước lần nữa và KHÔNG hỏi lại. Nếu họ từ chối, im lặng, đổi tham số hoặc nói chuyện khác thì không dùng mã này (đổi tham số ⇒ gọi lại KHÔNG kèm confirm_token để xem trước mới). Không bao giờ tự xác nhận thay người dùng.`,
  ].join("\n");
}
