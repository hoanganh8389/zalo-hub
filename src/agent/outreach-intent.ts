/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-N4 (doc 80 D120-30/31) — trích Ý ĐỊNH từ lời chủ thành JSON bằng một lời gọi nhỏ KHÔNG tool, rồi KIỂM bằng mã.
 * Model không gọi tool được qua provider này nhưng trả JSON thì được; cell không tin JSON: mọi người nhận phải xuất hiện trong lời chủ, giờ phải đọc được, ở tương lai, ≤ 30 ngày;
 * hỏng ⇒ `ask` (hỏi lại chủ) hoặc `none` (để đường cũ), KHÔNG đoán. Pure module (LLM tiêm vào).
 */
import { z } from "zod";
import { zonedWallClockToUtc } from "../shared/zone-time.js";
import type { SmallLlm } from "./outreach-wording.js";

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

const whenSchema = z.union([
  z.object({ in_minutes: z.number().int().min(1).max(43200) }),
  z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^\d{2}:\d{2}$/) }),
]);

export const intentSchema = z.object({
  action: z.enum(["send", "schedule_self", "send_file", "none"]),
  recipients: z
    .array(z.object({ query: z.string().min(1).max(80), kind: z.enum(["person", "group", "group_pattern"]).nullish() }))
    .max(5)
    .default([]),
  body: z.string().max(600).default(""),
  when: whenSchema.nullish(),
  attachment: z.string().max(120).nullish(),
});
export type Intent = z.infer<typeof intentSchema>;
export type When = z.infer<typeof whenSchema>;

/** Câu có vẻ là một lời NHỜ nhắn/gửi/nhắc/hẹn (cổng rẻ trước khi tốn một lời gọi LLM) */
export function looksLikeRequest(text: string): boolean {
  const t = strip(text);
  if (t.length < 6 || t.length > 500) return false;
  return /(?:^|\s)(nhan|gui|bao|nhac|thong bao|len lich|tao lich|hen gio|dat lich|nhan tin)(?:\s|$)/.test(t);
}

/**
 * [2026-10-24 02:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 (ca Zalo 01:57: "Em lưu hợp đồng này, theo dõi hạn thanh toán, đến hạn nhắc anh. Sau này cần thì tìm
 * lại đúng bản nhé" ⇒ cell hỏi máy móc "Em cần biết giờ cụ thể…" kèm nguyên câu) — a reminder pinned to a DEADLINE THAT LIVES IN A DOCUMENT ("đến hạn", "hạn thanh
 * toán", "theo dõi hạn", "đáo hạn"…) is not an outreach command: only the agent turn can read the file, take its due date and propose the reminder day (R-ASK-SUGGEST).
 * THUẦN. The flow also requires that the person gave no clock / relative time of their own.
 */
export function deadlineFromDocument(text: string): boolean {
  const t = strip(text);
  return /(?:^|[\s,.])(den han|toi han|het han|dao han|han thanh toan|han tra|han nop|han hop dong|han hoa don|theo doi han|truoc han)(?=[\s,.]|$)/.test(t);
}

/** Câu có cụm chỉ giờ/lịch ⇒ đường nhanh regex (không đọc được giờ) phải nhường cho `extract` */
export function hasSchedulePhrase(text: string): boolean {
  const t = strip(text);
  return /(\d+\s*(phut|tieng|gio)\s*nua)|(nua\s*(tieng|gio))|(luc\s*\d)|(\d\s*h\b.*(toi nay|sang mai|chieu nay|ngay mai))|(toi nay|sang mai|chieu nay)\s.*\d\s*h|len lich|hen gio|tao lich|dat lich/.test(t);
}

export function buildIntentSystem(now: Date, tz: string, ownerNames: readonly string[]): string {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const wd = new Intl.DateTimeFormat("vi-VN", { timeZone: tz, weekday: "long" }).format(now);
  return (
    "Bạn là bộ phân tích lệnh của trợ lý Zalo. Đọc lời CHỦ và trả về DUY NHẤT một JSON (không giải thích, không markdown) theo dạng:\n" +
    '{"action":"send|schedule_self|send_file|none","recipients":[{"query":"tên như chủ nói","kind":"person|group|group_pattern"}],"body":"việc/lời cần báo, giữ lời chủ","when":null|{"in_minutes":N}|{"date":"YYYY-MM-DD","time":"HH:mm"},"attachment":null|"last"|"tên file"}\n' +
    `Bây giờ là ${fmt.format(now).replace(",", "")} (${wd}, múi giờ ${tz}). "tối nay"=hôm nay; "mai"=ngày mai; "nửa tiếng nữa"=30 phút; "sáng" không nêu giờ=08:00; không nêu giờ cụ thể thì when=null.\n` +
    `Chủ tên: ${ownerNames.filter(Boolean).join(", ") || "(không rõ)"}.\n` +
    "Quy tắc: action=send khi chủ nhờ nhắn/báo/thông báo cho người hoặc nhóm KHÁC; recipients.query chép đúng tên chủ nói (không bịa, bỏ chức danh anh/chị nếu muốn nhưng giữ tên), kind=group khi chủ nói \"nhóm X\", kind=group_pattern khi chủ nói \"các nhóm X\" (query = phần chung X). " +
    "action=schedule_self khi chủ nhờ nhắc CHÍNH chủ (\"nhắc anh\", \"nhắc tôi\", hoặc người được nhắc là chủ). action=send_file khi chủ nhờ gửi tài liệu/file cho ai đó (attachment=\"last\" nếu \"tài liệu này\"/\"file này\"). " +
    "body = nội dung cần báo, giữ lời chủ (bỏ phần chỉ giờ và tên người nhận). Không phải lệnh nhắn/gửi/nhắc ⇒ action=none. " +
    // [2026-10-25 03:26 PM Johnny Chu - Chu Hoàng Anh] chủ: second brain (tìm, tóm tắt, soạn, nghiên cứu cho chính chủ) quan trọng hơn gửi cho người khác — ca 15:14 lượt 14161
    'ƯU TIÊN: câu nhờ TRỢ LÝ tự làm việc cho chủ (tìm, tóm tắt, đọc, soạn, nghiên cứu, phân tích, gửi lại file cho CHÍNH chủ trong chat này — "gửi anh", "gửi cho anh/chị/em", "gửi tôi") ⇒ action=none, ' +
    "kể cả khi câu có chữ gửi; câu vừa nhờ gửi cho người KHÁC vừa nhờ trợ lý làm thêm việc khác ⇒ cũng action=none (trợ lý chính làm trọn cả câu)."
  );
}

export function parseJsonObject(raw: string): unknown | undefined {
  const t = raw.replace(/```[a-z]*\n?|```/gi, "").trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a < 0 || b <= a) return undefined;
  try {
    return JSON.parse(t.slice(a, b + 1));
  } catch {
    return undefined;
  }
}

export type WhenResolved = { at: Date; label?: never; send_at: { in_minutes: number } | { date: string; time: string }; schedule: { kind: "once"; inMinutes: number } | { kind: "once"; date: string; time: string } };
export type WhenError = { error: "past" | "far" | "bad" };

const MAX_DAYS = 30;

export function resolveWhen(w: When, now: Date, tz: string): WhenResolved | WhenError {
  if ("in_minutes" in w) {
    if (w.in_minutes < 1) return { error: "bad" };
    if (w.in_minutes > MAX_DAYS * 1440) return { error: "far" };
    return { at: new Date(now.getTime() + w.in_minutes * 60_000), send_at: { in_minutes: w.in_minutes }, schedule: { kind: "once", inMinutes: w.in_minutes } };
  }
  const iso = zonedWallClockToUtc(w.date, w.time, tz);
  if (!iso) return { error: "bad" };
  const ms = Date.parse(iso) - now.getTime();
  if (ms < 60_000) return { error: "past" };
  if (ms > MAX_DAYS * 86_400_000) return { error: "far" };
  return { at: new Date(iso), send_at: { date: w.date, time: w.time }, schedule: { kind: "once", date: w.date, time: w.time } };
}

const TITLE = /^(?:anh|chi|em|co|chu|bac|ban|nhom|cac nhom|cong ty|khach|so)\s+/;
const queryName = (q: string): string => {
  let n = strip(q).replace(/\s+/g, " ").trim();
  for (let i = 0; i < 2; i++) n = n.replace(TITLE, "").trim();
  return n;
};

/** người nhận chính là chủ ("anh", "tôi", tên chủ) */
export function isSelfQuery(query: string, ownerNames: readonly string[]): boolean {
  const n = queryName(query);
  const raw = strip(query).trim();
  if (["toi", "minh", "anh", "chi", "ban than", "toi ne"].includes(raw) || n === "") return true;
  return ownerNames.some((o) => {
    const on = strip(o).replace(/\s+/g, " ").trim();
    return on !== "" && (n === on || on.split(" ").includes(n) || n.split(" ").every((w) => on.split(" ").includes(w)));
  });
}

/** mỗi `query` phải xuất hiện (không dấu) trong lời chủ: chặn model bịa tên người nhận */
function queryInText(query: string, text: string): boolean {
  const t = strip(text);
  const words = queryName(query).split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  return words.length > 0 && words.every((w) => t.includes(w));
}

export type Validated =
  | { kind: "ok"; intent: Intent; when?: WhenResolved }
  | { kind: "ask"; why: "when" | "past" | "far" | "bad_when" | "recipient_missing" | "body_missing"; whenLabel?: string }
  | { kind: "none" };

export function validateIntent(raw: Intent, text: string, now: Date, tz: string, ownerNames: readonly string[]): Validated {
  if (raw.action === "none") return { kind: "none" };
  const recipients = raw.recipients.filter((r) => r.query.trim() !== "");
  // người nhận là chính chủ ⇒ nhắc chính chủ, không phải gửi thay
  let action = raw.action;
  const others = recipients.filter((r) => !isSelfQuery(r.query, ownerNames));
  if (action === "send" && recipients.length > 0 && others.length === 0) action = "schedule_self";
  // "gửi cho anh file báo giá" (chủ nhờ gửi cho CHÍNH mình) không phải một lời nhắc: nhắc chính chủ chỉ nhận khi có giờ hoặc có chữ "nhắc"
  if (action === "schedule_self" && !raw.when && !/(?:^|\s)nhac(?:\s|$)/.test(strip(text))) return { kind: "none" };
  for (const r of others) if (!queryInText(r.query, text)) return { kind: "none" };
  const intent: Intent = { ...raw, action, recipients: action === "schedule_self" ? [] : others, body: raw.body.trim() };
  let when: WhenResolved | undefined;
  if (intent.when) {
    const w = resolveWhen(intent.when, now, tz);
    if ("error" in w) return { kind: "ask", why: w.error === "past" ? "past" : w.error === "far" ? "far" : "bad_when" };
    when = w;
  }
  if (action === "schedule_self") {
    if (!when) return { kind: "ask", why: "when" };
    if (!intent.body) return { kind: "ask", why: "body_missing" };
  } else {
    if (intent.recipients.length === 0) return { kind: "none" };
    if (!intent.body && !(action === "send_file" || intent.attachment)) return { kind: "ask", why: "body_missing" };
  }
  return { kind: "ok", intent, ...(when ? { when } : {}) };
}

/** Một lời gọi nhỏ: model → JSON → zod → kiểm bằng mã. Lỗi/timeout/JSON hỏng ⇒ `none` (để đường cũ), không bao giờ ném. */
export async function extractIntent(
  text: string,
  deps: { llm: SmallLlm; now: Date; tz: string; ownerNames: readonly string[]; timeoutMs?: number },
): Promise<Validated> {
  try {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), deps.timeoutMs ?? 8000).unref?.());
    const out = await Promise.race([deps.llm(buildIntentSystem(deps.now, deps.tz, deps.ownerNames), `Lời chủ: «${text.trim()}»`), timeout]);
    const obj = parseJsonObject(out);
    const parsed = intentSchema.safeParse(obj);
    if (!parsed.success) return { kind: "none" };
    return validateIntent(parsed.data, text, deps.now, deps.tz, deps.ownerNames);
  } catch {
    return { kind: "none" };
  }
}
