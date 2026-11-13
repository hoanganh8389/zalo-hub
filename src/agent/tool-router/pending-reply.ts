/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (W3.5, R-PENDING-REPLY) — khi cell ĐANG CHỜ một câu trả lời, model `fast` cho biết tin kế tiếp là
// trả lời / huỷ / việc mới / đổi chủ đề / trò chuyện. Thay cho các regex hiểu ý (ca 17:06–17:17: "gửi anh", "bổ sung thực đơn mẫu nhé", "nói chuyện khác nhé" bị đem đi tra danh bạ).

/**
 * Nguyên tắc:
 *  - MÃ quyết, model chỉ PHÂN LOẠI: JSON có kiểm (relation thuộc danh sách, số chọn nằm trong lựa chọn THẬT, tin cậy < 0.6 ⇒ `new_request`).
 *  - Số thuần ("1", "1 và 3", "1,3") ⇒ mã hiểu luôn, không gọi model (nhanh, chắc chắn).
 *  - Model lỗi / hết giờ (2.5 giây) / cầu chì mở / không có model ⇒ `null`: nơi gọi dùng lại regex cũ (đường lùi).
 *  - Duyệt gửi ra ngoài (R2) / tiền (R3) KHÔNG qua đây: vẫn cổng cứng như cũ.
 */
import type { SmallLlm } from "../outreach-wording.js";

export const PENDING_KINDS = ["clarify_card", "recipient_pick", "file_pick", "router_ask", "contract_stage", "handoff"] as const;
export type PendingKind = (typeof PENDING_KINDS)[number];
export const PENDING_RELATIONS = ["answer", "cancel", "new_request", "change_topic", "chat"] as const;
export type PendingRelation = (typeof PENDING_RELATIONS)[number];

export type PendingContext = {
  kind: PendingKind;
  /** câu cell vừa hỏi */
  question: string;
  /** các lựa chọn đánh số 1..n (rỗng nếu câu hỏi mở) */
  options: readonly string[];
};

export type PendingReply = {
  relation: PendingRelation;
  /** 1-based, đã kiểm nằm trong lựa chọn */
  picks: number[];
  /** một giá trị mới người dùng nói thay cho lựa chọn (vd một tên khác) */
  value: string | null;
  /** "gửi anh / gửi em" = chính người nói */
  selfReference: boolean;
  confidence: number;
  source: "numeric" | "model";
};

export const PENDING_MIN_CONFIDENCE = 0.6;
export const PENDING_MARKER = "BỘ ĐỌC CÂU TRẢ LỜI";

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Số thuần: "1", "2.", "số 2", "1 và 3", "1,3", "1 + 2", "1 với 2 nhé" — không chữ nào khác */
export function numericPicks(text: string, n: number): number[] | null {
  const t = text.normalize("NFC").trim().toLowerCase();
  if (!/^(?:số\s*)?\d{1,2}(?:\s*(?:,|và|với|\+|&)\s*(?:số\s*)?\d{1,2})*\s*[.!]?\s*(?:nhé|nha|ạ|đi)?\s*[.!]?$/u.test(t)) return null;
  const nums = [...new Set([...t.matchAll(/\d{1,2}/g)].map((m) => Number(m[0])))];
  return nums.length > 0 && nums.every((x) => x >= 1 && x <= n) ? nums : null;
}

const SYSTEM =
  `Bạn là ${PENDING_MARKER} của trợ lý trên Zalo. Trợ lý VỪA HỎI người dùng một câu (có thể kèm các lựa chọn đánh số). Đọc tin MỚI của người dùng và cho biết tin đó là gì. ` +
  "Chỉ trả về DUY NHẤT một JSON, không giải thích:\n" +
  '{"relation":"answer|cancel|new_request|change_topic|chat","picks":[số thứ tự chọn],"value":"<giá trị mới>"|null,"self_reference":true|false,"confidence":0.0-1.0}\n' +
  "relation: answer = trả lời ĐÚNG câu vừa hỏi (chọn số, nói tên một lựa chọn, đồng ý, hoặc đưa một giá trị khác cho đúng câu hỏi đó); " +
  "cancel = không muốn nữa / huỷ / thôi; new_request = nhờ một VIỆC KHÁC không liên quan câu vừa hỏi; change_topic = muốn bỏ qua, nói chuyện khác; chat = chỉ trò chuyện, cảm ơn, hỏi han.\n" +
  "picks: các số lựa chọn người dùng chọn (nói tên / mô tả của lựa chọn thì quy ra số); không chọn thì []. " +
  "value: chỉ khi người dùng đưa MỘT giá trị khác cho đúng câu hỏi (vd một tên người khác khi đang hỏi gửi cho ai); không thì null. " +
  'self_reference: true khi "anh / em / mình / tôi" chỉ CHÍNH người đang nói (vd "gửi anh" = gửi cho chính người nói). ' +
  "Đừng đoán: không chắc thì confidence thấp.";

export function parsePendingReply(raw: string, n: number): Omit<PendingReply, "source"> | null {
  const m = /\{[\s\S]*\}/.exec(raw.replace(/```(?:json)?/g, ""));
  if (!m) return null;
  let j: { relation?: unknown; picks?: unknown; value?: unknown; self_reference?: unknown; confidence?: unknown };
  try {
    j = JSON.parse(m[0]) as typeof j;
  } catch {
    return null;
  }
  if (typeof j.relation !== "string" || !(PENDING_RELATIONS as readonly string[]).includes(j.relation)) return null;
  const confidence = typeof j.confidence === "number" && Number.isFinite(j.confidence) ? Math.min(1, Math.max(0, j.confidence)) : 0;
  const picks = Array.isArray(j.picks) ? [...new Set((j.picks as unknown[]).filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= n))] : [];
  const value = typeof j.value === "string" && j.value.trim() ? clip(j.value.trim(), 80) : null;
  let relation = j.relation as PendingRelation;
  // "trả lời" mà không chọn được lựa chọn THẬT nào và không đưa giá trị ⇒ không dùng được
  if (relation === "answer" && picks.length === 0 && !value && n > 0) relation = "new_request";
  if (confidence < PENDING_MIN_CONFIDENCE) relation = "new_request";
  return { relation, picks: relation === "answer" ? picks : [], value: relation === "answer" ? value : null, selfReference: j.self_reference === true, confidence };
}

/** Cầu chì: 3 lỗi liên tiếp ⇒ nghỉ 10 phút (về regex), giống lớp ý định */
let fails = 0;
let openUntil = 0;
export function resetPendingReplyBreaker(): void {
  fails = 0;
  openUntil = 0;
}

export type PendingReplyDeps = {
  ctx: PendingContext;
  text: string;
  recent?: readonly string[];
  llm?: SmallLlm;
  log?: (msg: string, data?: Record<string, unknown>) => void;
  now?: () => number;
};

/** Không ném. `null` ⇒ nơi gọi dùng regex cũ. */
export async function classifyPendingReply(d: PendingReplyDeps): Promise<PendingReply | null> {
  const n = d.ctx.options.length;
  const num = n > 0 ? numericPicks(d.text, n) : null;
  if (num) return { relation: "answer", picks: num, value: null, selfReference: false, confidence: 1, source: "numeric" };
  const now = (d.now ?? Date.now)();
  if (!d.llm || now < openUntil || !d.text.trim()) return null;
  const opts = d.ctx.options.map((o, i) => `${i + 1}. ${clip(o, 120)}`).join("\n");
  const recent = (d.recent ?? []).slice(-2).map((r) => `- ${clip(r, 200)}`).join("\n");
  const user =
    `${recent ? `TIN TRƯỚC ĐÓ:\n${recent}\n\n` : ""}TRỢ LÝ VỪA HỎI (${d.ctx.kind}): «${clip(d.ctx.question, 400)}»\n${opts ? `CÁC LỰA CHỌN:\n${opts}\n` : ""}\nTIN MỚI CỦA NGƯỜI DÙNG:\n${clip(d.text.trim(), 600)}`;
  const t0 = now;
  let raw: string;
  try {
    raw = await d.llm(SYSTEM, user, { maxTokens: 800, timeoutMs: 4000 }); // 800: model có suy nghĩ ngầm vẫn còn chỗ viết JSON (ca 13067 trả chuỗi rỗng ở 200)
  } catch (err) {
    if (++fails >= 3) ((openUntil = now + 10 * 60_000), (fails = 0));
    d.log?.("pending_reply.error", { kind: d.ctx.kind, err: err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160) });
    return null;
  }
  const r = parsePendingReply(raw, n);
  if (!r) {
    if (++fails >= 3) ((openUntil = now + 10 * 60_000), (fails = 0));
    d.log?.("pending_reply.unparsable", { kind: d.ctx.kind, raw: clip(raw.replace(/\s+/g, " "), 240) });
    return null;
  }
  fails = 0;
  d.log?.("pending_reply", { kind: d.ctx.kind, relation: r.relation, picks: r.picks, value: r.value, self: r.selfReference, confidence: r.confidence, ms: (d.now ?? Date.now)() - t0 });
  return { ...r, source: "model" };
}
