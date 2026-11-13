/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 02:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 80 ca A/C/D — đọc GIỜ HẸN và lệnh có hẹn giờ BẰNG MÃ cho các mẫu câu rõ ràng, để 3 ca có giờ không phụ thuộc
 * vào việc model trích JSON (model này đã nhiều lần không làm đúng). Chỉ chạy khi câu có tín hiệu hẹn giờ MẠNH ("30 phút nữa", "nửa tiếng nữa", "lên/tạo/đặt lịch", "hẹn giờ",
 * "nhắc … lúc 5h"): giờ nằm trong NỘI DUNG ("nhắn chị X là mai 20h tối họp") không bao giờ bị hiểu thành giờ gửi. Đọc không trọn ⇒ `undefined` (nhường cho extract của model).
 * Kết quả đi qua đúng `validateIntent` như đường model (người nhận phải có trong lời chủ, giờ ở tương lai ≤ 30 ngày). Pure module.
 */
import { validateIntent, type Intent, type Validated, type When } from "./outreach-intent.js";

/** bỏ dấu, GIỮ NGUYÊN độ dài (chuỗi NFC): vị trí trên chuỗi gập dùng được để cắt chuỗi gốc */
export function fold(text: string): string {
  return [...text.normalize("NFC")].map((ch) => (ch === "đ" ? "d" : ch === "Đ" ? "D" : ch.normalize("NFD").replace(/[̀-ͯ]/g, "") || ch)).join("").toLowerCase();
}

const TRIGGER = /(?:^|[\s,])(len lich|tao lich|dat lich|hen gio|hen lich)(?=[\s,]|$)/;
const REL_MIN = /(?:^|[\s,])(?:sau\s+)?(\d{1,4})\s*(?:phut|p)\s*(?:nua|sau)?(?=[\s,]|$)/;
const REL_HOUR = /(?:^|[\s,])(?:sau\s+)?(\d{1,2})\s*(?:tieng|gio)\s*(ruoi\s*)?nua(?=[\s,]|$)/;
const REL_HALF = /(?:^|[\s,])(?:sau\s+)?nua\s*(?:tieng|gio)\s*(?:nua)?(?=[\s,]|$)/;
const CLOCK = /(?:^|[\s,])(?:luc|vao luc|vao)?\s*(\d{1,2})\s*(?:h|gio|:)\s*(\d{2})?(?:\s*(sang|trua|chieu|toi|dem))?(?=[\s,:]|$)/;

/** câu có tín hiệu hẹn giờ MẠNH (khác `hasSchedulePhrase`: "20h tối nay" đứng một mình KHÔNG đủ, vì hay là nội dung) */
export function strongSchedule(text: string): boolean {
  const f = fold(text);
  if (TRIGGER.test(f) || REL_HALF.test(f) || REL_HOUR.test(f)) return true;
  const m = REL_MIN.exec(f);
  if (m && /nua|sau/.test(m[0])) return true;
  if (/(?:^|\s)nhac(?:\s|$)/.test(f) && /(?:^|\s)luc\s*\d/.test(f)) return true;
  // giờ đứng TRƯỚC chữ nối (là / rằng / :) là GIỜ GỬI ("gửi nhóm X lúc 20h: họp"); đứng SAU là nội dung ("nhắn chị Lan là 20h tối nay họp")
  const sep = /\s(?:la|rang|noi rang)\s|:(?!\d)/.exec(f);
  const head = f.slice(0, sep ? sep.index : f.length);
  if (/(?:^|\s)(?:luc|vao luc)\s*\d/.test(head)) return true;
  return /(?:^|\s)\d{1,2}\s*(?:h|gio)\s*\d{0,2}(?=\s|$)/.test(head) && /(?:toi|sang|chieu|trua) (?:nay|mai)|ngay mai|hom nay/.test(head);
}

type Span = { start: number; end: number };
export type FoundWhen = { when: When; span: Span };

const ymd = (d: Date, tz: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** giờ hẹn trong câu: tương đối ("30 phút nữa", "2 tiếng nữa", "nửa tiếng nữa") hoặc giờ đồng hồ ("20h", "lúc 5h chiều", "8:30 sáng mai") */
export function findWhen(text: string, now: Date, tz: string): FoundWhen | undefined {
  const f = fold(text);
  const at = (m: RegExpExecArray): Span => {
    const lead = m[0].length - m[0].trimStart().length;
    return { start: m.index + lead, end: m.index + m[0].length };
  };
  let m = REL_HALF.exec(f);
  if (m) return { when: { in_minutes: 30 }, span: at(m) };
  m = REL_HOUR.exec(f);
  if (m) return { when: { in_minutes: Number(m[1]) * 60 + (m[2] ? 30 : 0) }, span: at(m) };
  m = REL_MIN.exec(f);
  if (m && /nua|sau/.test(m[0])) return { when: { in_minutes: Number(m[1]) }, span: at(m) };
  m = CLOCK.exec(f);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return undefined;
  const period = m[3] ?? /(?:^|\s)(sang|trua|chieu|toi|dem)\s+(nay|mai)(?:\s|$)/.exec(f)?.[1];
  if ((period === "chieu" || period === "toi") && h < 12) h += 12;
  if (period === "trua" && h < 11) h += 12;
  const days = /(?:^|\s)(ngay kia|mai kia)(?:\s|$)/.test(f) ? 2 : /(?:^|\s)(mai|ngay mai|sang mai|chieu mai|toi mai)(?:\s|$)/.test(f) ? 1 : 0;
  const date = ymd(new Date(now.getTime() + days * 86_400_000), tz);
  // "1h sáng nay", "sáng mai 8h": chữ chỉ ngày/buổi DÍNH LIỀN giờ là một phần của giờ ⇒ cắt cùng; đứng xa ("20h thông báo … tối nay có buổi") là nội dung ⇒ giữ
  const span = at(m);
  const after = /^\s*(?:(?:sang|trua|chieu|toi|dem)\s+)?(?:hom nay|ngay mai|nay|mai)(?=[\s,]|$)/.exec(f.slice(span.end));
  if (after) span.end += after[0].length;
  const before = /(?:^|\s)((?:sang|trua|chieu|toi|dem)\s+(?:nay|mai)|ngay mai|hom nay)\s*$/.exec(f.slice(0, span.start));
  if (before) span.start = before.index + before[0].indexOf(before[1]!);
  return { when: { date, time: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` }, span };
}

/** chữ không mang nội dung khi đã lấy giờ ra: "lên lịch", "hẹn giờ", dấu phẩy thừa */
function cleanRest(s: string): string {
  return s
    .replace(/(?:^|\s)(lên lịch|tạo lịch|đặt lịch|hẹn giờ|hẹn lịch)(?=\s|,|$)/giu, " ")
    .replace(/\s*,\s*,+/g, ",")
    .replace(/\s+/g, " ")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .trim();
}

const GROUP_STOP = /^(?:là|rằng|nói|tối|sáng|chiều|trưa|mai|hôm|ngày|có|sẽ|nhớ|về|để|nhắc|báo|vào|lúc|giúp|cho)$/iu;

/** "thông báo các nhóm Lớp học tối nay có buổi đào tạo" ⇒ { pattern: "Lớp học", body: "tối nay có buổi đào tạo" } */
export function splitGroupPattern(rest: string): { pattern: string; body: string } | undefined {
  const m = /^(?:gửi|nhắn|báo|thông báo|nhắc)(?:\s+tin)?\s+(?:cho\s+|tới\s+|đến\s+|vào\s+)?(?:tất cả\s+)?các\s+nhóm\s+(.+)$/isu.exec(rest);
  if (!m) return undefined;
  const words = m[1]!.replace(/^[:：]\s*/, "").split(/\s+/);
  let i = 0;
  while (i < words.length && !GROUP_STOP.test(words[i]!.replace(/[:：,]$/, "")) && !/[:：]$/.test(words[i - 1] ?? "")) i++;
  const name = words.slice(0, i).join(" ").replace(/[:：,]+$/, "").replace(/\s*(?:…|\.\.\.)\s*$/, "").trim();
  let body = words.slice(i).join(" ").replace(/^(?:là|rằng|nói)\s+/i, "").trim();
  body = body.replace(/^[:：]\s*/, "");
  if (!name || !body) return undefined;
  return { pattern: name, body };
}

/** "nhắc anh đi đón con", "nhắn tin nhắc anh Chu đi đón con", "nhắc chị Lan nộp báo cáo" (giờ đã cắt ra) */
function splitRemind(rest: string, ownerNames: readonly string[]): { self: boolean; who?: string; body: string } | undefined {
  const m = /^(?:nhắn(?:\s+tin)?\s+)?nhắc\s+(anh|chị|em|tôi|mình|cô|chú|bác|bạn)((?:\s+\p{Lu}[\p{L}]*)*)\s*,?\s+(.{2,})$/u.exec(rest);
  if (!m) return undefined;
  const pron = m[1]!.toLowerCase();
  const name = m[2]!.trim();
  const body = m[3]!.trim();
  if (!name) return pron === "anh" || pron === "chị" || pron === "tôi" || pron === "mình" ? { self: true, body } : undefined;
  const f = fold(name);
  const isOwner = ownerNames.some((o) => {
    const of = fold(o).trim();
    return of !== "" && (of === f || of.split(/\s+/).includes(f) || f.split(/\s+/).every((w) => of.split(/\s+/).includes(w)));
  });
  return isOwner ? { self: true, body } : { self: false, who: `${pron} ${name}`, body: `nhắc ${pron} ${name} ${body}` };
}

/**
 * Lệnh có hẹn giờ đọc bằng mã (ca A, C, D). Trả `Validated` giống đường model; `undefined` = không đọc trọn (nhường cho model).
 * Gọi khi `strongSchedule(text)` đúng.
 */
export function parseScheduleCommand(
  text: string,
  deps: { now: Date; tz: string; ownerNames: readonly string[]; parseSendCommand: (t: string) => { who: string; body: string } | undefined },
): Validated | undefined {
  const t = text.normalize("NFC").trim();
  const w = findWhen(t, deps.now, deps.tz);
  if (!w) return undefined;
  const rest = cleanRest(t.slice(0, w.span.start) + " " + t.slice(w.span.end));
  if (!rest) return undefined;
  let intent: Intent | undefined;
  const g = splitGroupPattern(rest);
  if (g) intent = { action: "send", recipients: [{ query: g.pattern, kind: "group_pattern" }], body: g.body, when: w.when, attachment: null };
  if (!intent) {
    const r = splitRemind(rest, deps.ownerNames);
    if (r?.self) intent = { action: "schedule_self", recipients: [], body: r.body, when: w.when, attachment: null };
    else if (r?.who) intent = { action: "send", recipients: [{ query: r.who, kind: "person" }], body: r.body, when: w.when, attachment: null };
  }
  if (!intent) {
    const c = deps.parseSendCommand(rest);
    if (c) {
      const who = c.who.replace(/[\s,;]+$/, "").replace(/^vào\s+/i, "");
      intent = { action: "send", recipients: [{ query: who, kind: /^nhóm\s/i.test(who) ? "group" : "person" }], body: c.body, when: w.when, attachment: null };
    }
  }
  if (!intent) return undefined;
  const v = validateIntent(intent, t, deps.now, deps.tz, deps.ownerNames);
  return v.kind === "none" ? undefined : v;
}
