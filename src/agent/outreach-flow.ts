/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-18 01:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — luồng "gửi thay chủ" do CELL điều khiển (doc 80). Model qua provider này KHÔNG gọi được tool (toolChoice ⇒ 400, `toolCalls:[]` 12574–12599, bịa nháp và "đã gửi"),
 * nên cell tự quyết ý định và tự gọi tool; model chỉ làm hai việc nhỏ không tool: trích ý định (JSON) và viết lại lời, cả hai qua hàng rào bằng mã.
 *   1. duyệt/huỷ  "ok / gửi / đồng ý / 👍 / huỷ"  → approve_outbound THẬT (chỉ khi có nháp chờ; không có ⇒ câu đó đi đường thường)
 *   2. chờ chọn   "1", "1 và 3", "cả hai", tên    → tiếp ý định đang dở (trùng tên / nhiều file)
 *   3. sửa        "sửa: …" / "nguyên văn"          → soạn lại nháp cuối
 *   4. lệnh mới   "nhắn <ai> là …" (đường nhanh) · "gửi tài liệu này cho <ai>" (đường nhanh) · mọi câu khác có vẻ là lệnh ⇒ extract JSON
 *      ⇒ tra người (find_recipient) ⇒ MỘT người khớp đúng thì dùng, trùng thì LIỆT KÊ hỏi chủ (không tự chọn) ⇒ viết lại lời ⇒ send_to_contact (nháp THẬT, có hẹn giờ/file nếu có) ⇒ câu trả lời tự nhiên
 *      ⇒ nhắc CHÍNH chủ ⇒ schedule_task (không phải gửi thay, không cần duyệt hai bước)
 * Không đọc được / không phải lệnh ⇒ `undefined` (đường cũ: model + lưới chặn bịa). Pure + tiêm phụ thuộc: tool/LLM/đồng hồ/kho file đều do agent-loop truyền vào.
 */
import { lookupQueryOf } from "./forced-first-tool.js";
import { approveCopy, askFileCopy, askWhenCopy, cancelCopy, chooseCopy, draftCopy, notFoundCopy, pastWhenCopy, selfReminderCopy, whenLabel, type Who } from "./outreach-copy.js";
import { deadlineFromDocument, extractIntent, isSelfQuery, looksLikeRequest, type Intent, type Validated, type WhenResolved } from "./outreach-intent.js"; // [2026-10-24 02:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 + deadlineFromDocument
import { hasCreateIntent, isBarePronoun, newDocsSince, splitCreateThenSend, type Handoff } from "./outreach-handoff.js"; // [2026-10-18 03:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 80 - tạo rồi gửi
import { createStore, parseChoice, type Store } from "./outreach-pending.js";
import { findWhen, strongSchedule } from "./outreach-when.js"; // [2026-10-24 02:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 + findWhen
import { differsALot, polishMessage, type SmallLlm } from "./outreach-wording.js";
import type { PendingContext, PendingReply } from "./tool-router/pending-reply.js";

const strip = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();
const TITLES = /^(?:anh|chi|em|co|chu|bac|ban|nhom|cong ty|khach|so)\s+/;
const cap = (s: string): string => (s ? s.charAt(0).toLocaleUpperCase("vi") + s.slice(1) : s);

/* ───────── parse: lệnh nhắn đường nhanh ───────── */

export type SendCommand = { who: string; body: string };

const SEND_SEP = /^[^\p{L}\p{N}]*(?:em\s+)?(nhắn|gửi|báo|nhắc)\s+(?:riêng\s+)?(?:tin\s+)?(?:cho\s+|tới\s+|đến\s+|vào\s+)?([^:：]{2,70}?)\s+(là|rằng|nói rằng|nói|nhắc|báo)\s+(.{2,}?)[^\p{L}\p{N}]*$/isu;
const SEND_COLON = /^[^\p{L}\p{N}]*(?:em\s+)?(?:nhắn|gửi|báo|nhắc)\s+(?:riêng\s+)?(?:tin\s+)?(?:cho\s+|tới\s+|đến\s+|vào\s+)?([^:：]{2,70}?)\s*[:：]\s*(.{2,}?)[^\p{L}\p{N}]*$/isu;
const SEND_FILE = /^[^\p{L}\p{N}]*(?:em\s+)?(?:gửi|chuyển|đưa)\s+(?:cho\s+\S+\s+)?(?:tài liệu|file|tệp|hợp đồng)\s+(?:này|vừa rồi|vừa gửi|đó|trên)\s+(?:cho|tới|đến)\s+(.{2,70}?)[^\p{L}\p{N}]*$/isu;

/** "nhắn cho chị X là mai họp" → { who: "chị X", body: "Mai họp" }; undefined = không đọc được (nhường cho extract) */
export function parseSendCommand(text: string): SendCommand | undefined {
  const t = text.normalize("NFC").trim();
  if (t === "" || t.length > 600) return undefined;
  const m = SEND_SEP.exec(t);
  if (m) {
    const verb = m[3]!.toLowerCase();
    const body = m[4]!.trim();
    // "nhắc/báo" là một phần lời nhắn ("nhắc mai họp"), "là/rằng/nói" chỉ là chữ nối
    return { who: m[2]!.trim(), body: verb === "nhắc" || verb === "báo" ? `${cap(verb)} ${body}` : cap(body) };
  }
  const c = SEND_COLON.exec(t);
  if (c) return { who: c[1]!.trim(), body: cap(c[2]!.trim()) };
  return undefined;
}

/** "gửi cho chị Trang tài liệu này" (người nhận đứng trước) */
const SEND_FILE_2 = /^[^\p{L}\p{N}]*(?:em\s+)?(?:gửi|chuyển|đưa)\s+(?:cho|tới|đến)\s+(.{2,60}?)\s+(?:cái\s+)?(?:tài liệu|file|tệp|hợp đồng)\s+(?:này|vừa rồi|vừa gửi|đó|trên)[^\p{L}\p{N}]*$/isu;

export function parseSendFile(text: string): { who: string } | undefined {
  const t = text.normalize("NFC").trim();
  const m = SEND_FILE.exec(t) ?? SEND_FILE_2.exec(t);
  return m ? { who: m[1]!.trim() } : undefined;
}

/* ───────── parse: duyệt / huỷ / sửa ───────── */

export type Approval = "send" | "cancel";

const FILLER = new Set(["vang", "da", "em", "nhe", "nha", "di", "luon", "roi", "a", "ah", "nhi", "chu", "oi"]);
const SEND_CORE = ["ok", "oke", "okie", "oki", "okay", "okla", "gui", "duyet", "dong y", "duoc", "dung", "chuan", "dc", "ok gui", "ok duyet", "dong y gui", "duoc gui", "dung gui"];
const CANCEL_CORE = ["huy", "khong gui", "thoi", "bo", "thoi khong gui", "dung gui", "huy nhe", "thoi huy"];
const THUMB = /^[\s\u{1F44D}\u{1F44C}✅\u{1F3FB}-\u{1F3FF}\u{1F64F}]+$/u;

/** Lời trả lời ngắn cho một nháp đang hiện. Chỉ có tác dụng khi có nháp chờ (approve_outbound từ chối ⇒ câu đi đường thường). */
export function parseApproval(text: string): Approval | undefined {
  const raw = text.trim();
  if (raw !== "" && THUMB.test(raw)) return "send";
  const t = strip(text).replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (t === "" || t.length > 30) return undefined;
  const core = t.split(" ").filter((w) => !FILLER.has(w)).join(" ");
  if (core === "dung gui") return "cancel"; // "đừng gửi"
  if (SEND_CORE.includes(core)) return "send";
  if (CANCEL_CORE.includes(core)) return "cancel";
  if (core.startsWith("ok ") && CANCEL_CORE.includes(core.slice(3))) return "cancel"; // "ok huỷ"
  return undefined;
}

export function parseDraftCode(text: string): string | undefined {
  const m = /^(?:ok\s+|gửi\s+|duyệt\s+)?([A-Z0-9]{4})$/.exec(text.trim());
  return m && /\d/.test(m[1]!) ? m[1] : undefined;
}

export type Edit = { kind: "raw" } | { kind: "edit"; body: string };

export function parseEdit(text: string): Edit | undefined {
  const t = text.normalize("NFC").trim();
  if (/^(?:giữ nguyên|nguyên văn|gửi nguyên văn|giữ đúng câu(?: của)? anh)(?:\s+nhé)?[.!]?$/i.test(t)) return { kind: "raw" };
  const a = /^(?:sửa|đổi|thay)(?:\s+(?:thành|lại|là))?\s*[:：]\s*(.{2,})$/is.exec(t) ?? /^(?:đổi|sửa|thay)\s+(?:thành|lại thành)\s+(.{2,})$/is.exec(t);
  return a ? { kind: "edit", body: a[1]!.trim() } : undefined;
}

export function parseCancelReminder(text: string): boolean {
  return /^(?:huỷ|hủy|bỏ)\s+(?:lời\s+)?nhắc(?:\s+(?:đi|nhé|nha))?[.!]?$/i.test(text.normalize("NFC").trim());
}

/* ───────── người nhận ───────── */

export type Candidate = { ref?: string; name?: string; kind?: string; reachable?: boolean; last_message?: string; members?: number; match?: string };

/** người MỘT khớp đúng tên chủ nói; nhiều/không/chỉ gần giống ⇒ undefined (cell hỏi, không tự chọn) */
export function pickRecipient(who: string, candidates: readonly Candidate[]): Candidate | undefined {
  let name = strip(who).replace(/\d[\d\s.+-]{4,}/g, " ").replace(/\s+/g, " ").trim();
  name = name.replace(/^vao\s+/, "");
  const wantsGroup = /^nhom\b/.test(name);
  name = name.replace(TITLES, "").trim();
  const usable = candidates.filter((c) => c.ref && c.name && !c.match);
  const exact = usable.filter((c) => strip(c.name!) === name);
  const pool = exact.length > 0 ? exact : usable.length === 1 && candidates.length === 1 ? usable : [];
  const kindOk = pool.filter((c) => (wantsGroup ? c.kind === "nhóm" : c.kind !== "nhóm"));
  const final = kindOk.length > 0 ? kindOk : pool;
  return final.length === 1 ? final[0] : undefined;
}

function parse(out: unknown): Record<string, unknown> | undefined {
  let o = out;
  if (o && typeof o === "object" && "value" in o) o = (o as { value: unknown }).value;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      return undefined;
    }
  }
  return o && typeof o === "object" ? (o as Record<string, unknown>) : undefined;
}

export function candidatesOf(out: unknown): Candidate[] {
  const o = parse(out);
  return o && o.ok === true && Array.isArray(o.candidates) ? (o.candidates as Candidate[]) : [];
}

const loiOf = (out: unknown): string | undefined => {
  const o = parse(out);
  if (o && typeof o.loi === "string") return o.loi;
  return typeof out === "string" && /^(?:Không|Chưa|Chỉ|Hẹn|Giờ|ref |Có \d+ nháp)/.test(out) ? out : undefined;
};

/* ───────── luồng ───────── */

export const MAX_PLAIN = 5;
export const MAX_PATTERN = 10;
const RECENT_DOC_MS = 60 * 60_000;

type SendAt = { in_minutes: number } | { date: string; time: string };
type State = {
  intent: Intent;
  /** giờ đã đọc (serialisable): at = ISO UTC */
  when?: { atIso: string; send_at: SendAt; schedule: WhenResolved["schedule"] };
  resolved: (Candidate[] | undefined)[];
  attachmentName?: string | null;
  raw?: boolean;
  /** bàn giao sau khi tạo: chỉ những file MỚI này là ứng viên đính kèm (không bao giờ file cũ) */
  onlyDocs?: string[];
  /** chủ đã xác nhận gửi hợp đồng dù tên bên B không khớp người nhận */
  confirmMismatch?: boolean;
};
type Pending = { state: State; awaiting: { type: "recipient"; index: number; query: string; options: Candidate[] } | { type: "file"; options: string[] } | { type: "mismatch" } };
type Last = { state: State };

export type FlowStores = { pending: Store<Pending>; last: Store<Last>; handoff: Store<Handoff> };
export const defaultStores = (): FlowStores => ({ pending: createStore<Pending>(10 * 60_000), last: createStore<Last>(30 * 60_000), handoff: createStore<Handoff>(20 * 60_000) });
const GLOBAL = defaultStores();
// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — "phiên mới": bỏ mọi việc đang dở (nháp chờ ok, mốc bàn giao…) của cuộc trò chuyện này
export function resetOutreachState(ownerKey: string): void {
  GLOBAL.pending.clear(ownerKey);
  GLOBAL.last.clear(ownerKey);
  GLOBAL.handoff.clear(ownerKey);
}

export type FlowDeps = {
  now: Date;
  tz: string;
  ownerKey: string;
  ownerNames: string[];
  has(tool: string): boolean;
  call(tool: string, input: unknown): Promise<unknown>;
  signature(): Promise<string>;
  /** `generated`: file do CELL tạo và vừa giao cho chủ (kho chat, mã `gen…`) - §12 C1 */
  recentDocs(): { fileName: string; savedAt: number; generated?: boolean }[];
  llm?: SmallLlm;
  /** [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 — đọc câu trả lời khi đang chờ chọn (model `fast`); null ⇒ regex */
  classifyReply?: (ctx: PendingContext, text: string) => Promise<PendingReply | null>;
  stores?: FlowStores;
  log?: (msg: string, data?: Record<string, unknown>) => void;
};
export type FlowResult = { reply: string } | undefined;

const toOptions = (c: readonly Candidate[]) => c.map((x) => ({ name: x.name ?? "?", kind: (x.kind === "nhóm" ? "nhóm" : "người") as "người" | "nhóm", ...(x.last_message ? { lastMessage: x.last_message } : {}), ...(x.members ? { members: x.members } : {}), ...(x.reachable === false ? { reachable: false } : {}) }));
const who = (c: readonly Candidate[]): Who[] => c.map((x) => ({ name: x.name ?? "?", kind: x.kind === "nhóm" ? "nhóm" : "người" }));

function stateFromWhen(w?: WhenResolved): State["when"] {
  return w ? { atIso: w.at.toISOString(), send_at: w.send_at, schedule: w.schedule } : undefined;
}

/** Cổng vào duy nhất. `undefined` = cell không nhận lượt này (đường cũ). */
export async function runOutreachFlow(text: string, d: FlowDeps): Promise<FlowResult> {
  const t = text.normalize("NFC").trim();
  if (!t) return undefined;
  const stores = d.stores ?? GLOBAL;
  const nowMs = d.now.getTime();
  const pending = stores.pending.get(d.ownerKey, nowMs);
  const last = stores.last.get(d.ownerKey, nowMs);

  // 0) chủ xác nhận gửi hợp đồng dù tên bên B khác người nhận (send_to_contact đã hỏi): chạy lại với confirm_recipient_mismatch
  if (pending && pending.awaiting.type === "mismatch" && (parseApproval(t) === "send" || /^vẫn\s+gửi/i.test(t))) {
    stores.pending.clear(d.ownerKey);
    return proceed({ ...pending.state, resolved: [], confirmMismatch: true }, d, stores);
  }

  // 1) duyệt / huỷ
  const ap = parseApproval(t);
  const code = ap ? undefined : parseDraftCode(t);
  if ((ap || code) && d.has("approve_outbound")) {
    if (ap === "cancel" && pending) {
      stores.pending.clear(d.ownerKey);
      return { reply: "Dạ em bỏ yêu cầu đó rồi ạ." };
    }
    const decision: Approval = ap ?? "send";
    const out = await d.call("approve_outbound", { decision, ...(code ? { code } : {}) });
    const o = parse(out);
    if (o && !loiOf(out)) {
      if (decision === "cancel" && o.ok === true && o.cancelled) {
        stores.last.clear(d.ownerKey);
        return { reply: cancelCopy() };
      }
      const results = Array.isArray(o.results) ? (o.results as { name?: unknown; status?: unknown; reason?: unknown }[]) : [];
      if (decision === "send" && results.length > 0) {
        stores.last.clear(d.ownerKey);
        return { reply: approveCopy(String(o.code ?? "x"), o.ok === true, results.map((r) => ({ name: String(r.name ?? "?"), status: String(r.status ?? "?"), ...(typeof r.reason === "string" ? { reason: r.reason } : {}) }))) };
      }
    }
    const loi = loiOf(out);
    if (loi && /^Có \d+ nháp đang chờ/.test(loi)) return { reply: `${loi.replace(/\s*Hỏi chủ muốn duyệt nháp nào\.?$/, "")}\nAnh duyệt nháp nào ạ? (nhắn mã nháp, ví dụ “gửi H8EL”)` };
    if (pending && decision === "send") return { reply: "Anh chọn giúp em số mấy trước đã nhé." };
    // không có nháp chờ ⇒ câu này không phải lời duyệt: đi tiếp
  }

  // 2) chờ chọn
  // [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (R-PENDING-REPLY) — model `fast` đọc tin này là trả lời / huỷ / việc mới (thay regex hiểu ý); mã vẫn quyết. Không có model / model lỗi ⇒ regex cũ bên dưới.
  let daDocBangModel = false;
  if (pending && pending.awaiting.type !== "mismatch" && d.classifyReply) {
    const aw = pending.awaiting;
    const names = aw.options.map((o) => (typeof o === "string" ? o : o.name ?? ""));
    const pr = await d.classifyReply(
      { kind: aw.type === "recipient" ? "recipient_pick" : "file_pick", question: aw.type === "recipient" ? `Anh muốn gửi cho ai (em tìm theo «${aw.query}»)?` : "Anh muốn gửi file nào?", options: names },
      t,
    );
    if (pr) {
      daDocBangModel = true;
      if (pr.relation === "answer" && pr.picks.length > 0) {
        stores.pending.clear(d.ownerKey);
        const state = pending.state;
        if (aw.type === "recipient") state.resolved[aw.index] = pr.picks.map((n) => aw.options[n - 1]!);
        else state.attachmentName = aw.options[pr.picks[0]! - 1]!;
        return proceed(state, d, stores);
      }
      if (pr.relation === "answer" && pr.value && aw.type === "recipient" && !pr.selfReference) {
        stores.pending.clear(d.ownerKey);
        const state = pending.state;
        const recips = state.intent.recipients.map((r, i) => (i === aw.index ? { ...r, query: pr.value! } : r));
        return proceed({ ...state, intent: { ...state.intent, recipients: recips }, resolved: state.resolved.map((x, i) => (i === aw.index ? undefined : x)) }, d, stores);
      }
      if (pr.relation === "cancel") {
        stores.pending.clear(d.ownerKey);
        return { reply: "Dạ em bỏ yêu cầu đó rồi ạ." };
      }
      // việc mới / đổi chủ đề / trò chuyện / "gửi anh" (chính người nói) ⇒ bỏ chờ chọn, tin đi tiếp như lượt thường
      stores.pending.clear(d.ownerKey);
      d.log?.("outreach.pending_dropped", { reason: pr.relation, via: "model" });
    }
  }
  if (pending && !daDocBangModel) {
    const names = pending.awaiting.type === "mismatch" ? [] : pending.awaiting.options.map((o) => (typeof o === "string" ? o : o.name ?? ""));
    const pick = parseChoice(t, names);
    if (pick && pick.length > 0) {
      stores.pending.clear(d.ownerKey);
      const state = pending.state;
      if (pending.awaiting.type === "recipient") {
        const aw = pending.awaiting;
        state.resolved[aw.index] = pick.map((i) => aw.options[i]!);
      } else if (pending.awaiting.type === "file") {
        state.attachmentName = pending.awaiting.options[pick[0]!]!;
      }
      return proceed(state, d, stores);
    }
    // [2026-10-18 07:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — ca thật 19:12: em liệt kê "Thu Trang", chủ trả "Tranghana nutrion ý" (một TÊN khác, không phải số) ⇒
    // trước đây rơi về model ⇒ model bịa đã gửi. Câu ngắn kiểu tên khi đang chờ chọn người nhận = tra lại với tên mới cho đúng chỗ đó.
    if (pending.awaiting.type === "recipient" && !pick) {
      const ten = t.replace(/(?:\s+(?:ý|ấy|đó|này|nhé|nha|ạ|chứ|mà|em|đi))+[^\p{L}\p{N}]*$/iu, "").replace(/^(?:không phải[,\s]+|là\s+|gửi\s+(?:cho\s+)?)/iu, "").trim();
      const khongPhaiTen = /^(?:huỷ|hủy|thôi|bỏ|không|ko|dừng|ok|oke|okie|vâng|dạ|đúng|sai|được|cả hai|tất cả)(?![\p{L}])/iu.test(ten);
      // [2026-10-19 05:40 PM Johnny Chu - Chu Hoàng Anh] ca 17:15–17:17: đang chờ chọn người nhận, chủ nhắn "bổ sung thực đơn mẫu nhé", "nói chuyện khác nhé" ⇒ cả hai bị đem đi
      // tra danh bạ như TÊN ("Em thấy 1 kết quả cho 'bổ sung thực đơn mẫu'…"), vòng lặp không thoát được. Câu có chữ VIỆC / chuyển chủ đề không phải tên: bỏ chờ chọn, xử lý như tin mới.
      const laViec = /(?<![\p{L}])(?:bổ sung|nói|chuyện|làm|tạo|soạn|viết|tìm|thêm|sửa|xoá|xóa|đổi|hỏi|giúp|xem|kiểm tra|thực đơn|file|tài liệu|nội dung|khác|tiếp tục|mẫu|nhắc|lịch|ghi chú|lưu|được gì|là gì)(?![\p{L}])/iu.test(ten);
      if (laViec) {
        stores.pending.clear(d.ownerKey);
        d.log?.("outreach.pending_dropped", { reason: "not_a_name" });
      } else if (!khongPhaiTen && ten.length >= 2 && ten.length <= 60 && ten.split(/\s+/).length <= 6 && !/[?]/.test(ten) && !looksLikeRequest(ten)) {
        const aw = pending.awaiting;
        stores.pending.clear(d.ownerKey);
        const state = pending.state;
        const recips = state.intent.recipients.map((r, i) => (i === aw.index ? { ...r, query: ten } : r));
        return proceed({ ...state, intent: { ...state.intent, recipients: recips }, resolved: state.resolved.map((x, i) => (i === aw.index ? undefined : x)) }, d, stores);
      }
    }
  }

  // 3) sửa nháp cuối
  const edit = last ? parseEdit(t) : undefined;
  if (last && edit) {
    stores.pending.clear(d.ownerKey);
    if (d.has("approve_outbound")) await d.call("approve_outbound", { decision: "cancel" }).catch(() => undefined);
    const prev = last.state;
    const state: State = { ...prev, resolved: [], attachmentName: prev.attachmentName, raw: edit.kind === "raw" ? true : prev.raw, intent: edit.kind === "edit" ? { ...prev.intent, body: edit.body } : prev.intent };
    return proceed(state, d, stores);
  }

  // 3b) huỷ nhắc — bằng mã (model không gọi được tool ⇒ để nó xử lý là để nó bịa "đã huỷ"): lấy lời nhắc "Nhắc: …" MỚI NHẤT của thread chủ rồi huỷ đúng id
  if (parseCancelReminder(t) && d.has("schedule_task")) {
    const list = await d.call("schedule_task", { action: "list" });
    const rows = typeof list === "string" ? [...list.matchAll(/- id: (\S+) \| "(Nhắc:[^"]*)"/g)] : [];
    const lastRow = rows.at(-1);
    if (!lastRow) return { reply: "Em không thấy lời nhắc nào đang chờ ạ." };
    // [2026-10-27 09:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B9 — the owner said "huỷ nhắc" in so many words: system path, no confirm card (owner check + read-back still run)
    const out = await d.call("schedule_task", { action: "cancel", id: lastRow[1], system_confirmed: true });
    const loi = loiOf(out);
    return { reply: loi ? `Em chưa huỷ được lời nhắc ạ: ${loi}` : `Dạ em huỷ lời nhắc “${lastRow[2]!.replace(/^Nhắc:\s*/, "")}” rồi ạ.` };
  }

  // 4) lệnh mới
  if (!d.has("send_to_contact") || !d.has("find_recipient")) return undefined;
  if (!looksLikeRequest(t)) return undefined;
  // câu GỘP "soạn hợp đồng … rồi gửi cho chị Trang": việc tạo do lượt agent thường làm; cell ghi nhớ việc GỬI và KHÔNG chạy luồng gửi ở lượt này (tránh đính kèm nhầm file CŨ)
  if (noteHandoff(t, d)) return undefined;
  // [2026-10-24 02:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 T131-02 — "đến hạn nhắc anh" about a document, no time given ⇒ not a schedule command: the agent turn
  // reads the file, takes its due date and proposes the reminder (never "Em cần biết giờ cụ thể…" quoting the whole sentence)
  if (deadlineFromDocument(t) && !strongSchedule(t) && !findWhen(t, d.now, d.tz)) {
    d.log?.("outreach.deadline_from_document", {});
    return undefined;
  }
  // [2026-10-25 03:25 PM Johnny Chu - Chu Hoàng Anh] chủ 15:2x (ca 15:14 lượt 14161 "gửi file này cho anh, tóm tắt cho anh file này nói gì" ⇒ tra danh bạ cả câu): "Hạ outreach
  // xuống … second brain quan trọng hơn việc bảo trợ lý gửi cho người khác". A NEW command is read ONLY by the fast model (extractIntent: JSON + code checks — self / bare
  // pronoun ⇒ no recipient ⇒ none), never by the regex fast paths (parseSendCommand / parseSendFile / parseScheduleCommand stay as helpers, they no longer decide).
  // No fast model ⇒ the agent turn (it has find_recipient / send_to_contact itself). The model is told that a message asking the assistant to do its own work
  // (tìm, tóm tắt, soạn, nghiên cứu, gửi lại cho chính người nhắn) is not an outreach command, even when it says "gửi".
  if (!d.llm) {
    d.log?.("outreach.no_fast_model", {});
    return undefined;
  }
  const validated: Validated = await extractIntent(t, { llm: d.llm, now: d.now, tz: d.tz, ownerNames: d.ownerNames });
  d.log?.("outreach.intent", { via: "llm", kind: validated.kind });
  if (validated.kind === "none") return undefined;
  if (validated.kind === "ask") {
    if (validated.why === "when") return { reply: askWhenCopy(t) };
    if (validated.why === "past") return { reply: pastWhenCopy("giờ anh nói") };
    if (validated.why === "far") return { reply: "Em chỉ hẹn được trong vòng 30 ngày thôi ạ. Anh cho em ngày gần hơn nhé." };
    if (validated.why === "bad_when") return { reply: askWhenCopy(t) };
    return { reply: "Anh muốn em nhắn nội dung gì ạ? Anh nói giúp em ý chính nhé." };
  }
  // model trích "gửi file cho X" từ câu có động từ TẠO mà regex chưa nhận ra là câu gộp ⇒ cũng là bàn giao (không đính kèm file cũ)
  if (validated.intent.action === "send_file" && (!validated.intent.attachment || validated.intent.attachment === "last") && hasCreateIntent(t) && validated.intent.recipients[0]) {
    const r0 = validated.intent.recipients[0];
    // [2026-10-19 10:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 ca 22:06 "làm lại file word này … rồi gửi anh nhé": regex đã bỏ "anh" trơn nhưng MODEL vẫn trích người nhận "anh" ⇒ bàn giao ⇒ sau khi dựng file cell tra danh bạ ra 8 người.
    // Danh xưng trơn / chính chủ = gửi ngay trong chat này (file đã nằm ở đây) ⇒ không bàn giao, không tra danh bạ.
    if (isBarePronoun(r0.query) || isSelfQuery(r0.query, d.ownerNames)) {
      stores.handoff.clear(d.ownerKey);
      d.log?.("outreach.handoff_skip_self", { via: "llm" });
      return undefined;
    }
    stores.handoff.set(d.ownerKey, { who: r0.query, kind: r0.kind === "group" || r0.kind === "group_pattern" ? "group" : "person", sinceMs: nowMs, text: t }, nowMs);
    stores.pending.clear(d.ownerKey);
    d.log?.("outreach.handoff_set", { via: "llm" });
    return undefined;
  }
  stores.handoff.clear(d.ownerKey);
  stores.pending.clear(d.ownerKey);
  const state: State = { intent: validated.intent, ...(validated.when ? { when: stateFromWhen(validated.when) } : {}), resolved: [], attachmentName: null };
  return proceed(state, d, stores);
}

async function proceed(state: State, d: FlowDeps, stores: FlowStores): Promise<FlowResult> {
  const intent = state.intent;
  const whenAt = state.when ? new Date(state.when.atIso) : undefined;
  const label = whenAt ? whenLabel(whenAt, d.now, d.tz) : null;

  // nhắc CHÍNH chủ: schedule_task, không phải gửi thay
  if (intent.action === "schedule_self") {
    if (!state.when || !d.has("schedule_task")) return undefined;
    const p = await polishMessage({ original: intent.body, recipients: d.ownerNames, ...(d.llm ? { llm: d.llm } : {}), audience: "owner" });
    const out = await d.call("schedule_task", { action: "create", name: `Nhắc: ${intent.body}`.slice(0, 100), kind: "message", payload: p.text, schedule: state.when.schedule });
    const loi = loiOf(out);
    d.log?.("outreach.self_reminder", { ok: !loi, via: p.via });
    if (loi) return { reply: `Em chưa đặt được lịch nhắc ạ: ${loi}` };
    return { reply: selfReminderCopy(label ?? "", p.text) };
  }

  // 1) người nhận
  for (let i = 0; i < intent.recipients.length; i++) {
    if (state.resolved[i]) continue;
    const r = intent.recipients[i]!;
    const q = lookupQueryOf(r.query) ?? r.query.replace(/^(?:anh|chị|em|cô|chú|bác|bạn|nhóm|các nhóm)\s+/i, "");
    // tool mặc định chỉ trả 5 ứng viên: lô nhóm xin tối đa 30 (để biết có VƯỢT trần 10 không thay vì bỏ sót im lặng), danh sách chọn xin 8 (đủ cho câu hỏi lại)
    const out = await d.call("find_recipient", { query: q.slice(0, 80), limit: r.kind === "group_pattern" ? 30 : 8, ...(r.kind === "group" || r.kind === "group_pattern" ? { kind: "group" } : {}) });
    const cands = candidatesOf(out);
    if (r.kind === "group_pattern") {
      const sel = cands.filter((c) => c.kind === "nhóm" && !c.match);
      if (sel.length === 0) return { reply: notFoundCopy(r.query) };
      state.resolved[i] = sel;
      continue;
    }
    const pick = pickRecipient(r.query, cands);
    if (pick) {
      state.resolved[i] = [pick];
      continue;
    }
    if (cands.length === 0) return { reply: notFoundCopy(r.query) };
    stores.pending.set(d.ownerKey, { state, awaiting: { type: "recipient", index: i, query: r.query, options: cands } }, d.now.getTime());
    return { reply: chooseCopy(r.query.replace(/^(?:anh|chị|em)\s+/i, ""), toOptions(cands)) };
  }

  const patternMode = intent.recipients.some((r) => r.kind === "group_pattern");
  const flat: Candidate[] = [];
  for (const g of state.resolved) for (const c of g ?? []) if (c.ref && !flat.some((x) => x.ref === c.ref)) flat.push(c);
  if (flat.length === 0) return undefined;
  if (flat.length > (patternMode ? MAX_PATTERN : MAX_PLAIN)) return { reply: `Em tìm được ${flat.length} nơi, nhiều hơn mức em gửi một lần (${patternMode ? MAX_PATTERN : MAX_PLAIN}). Anh nói rõ hơn tên giúp em nhé.` };
  const skipped = patternMode ? flat.filter((c) => c.reachable === false) : [];
  const targets = patternMode ? flat.filter((c) => c.reachable !== false) : flat;
  if (targets.length === 0) return { reply: `Các nhóm này chưa từng nhắn tới số này nên em chưa gửi được (Zalo dễ coi là tin rác): ${skipped.map((c) => c.name).join(", ")}. Khi nhóm có tin tới số, em gửi được ngay ạ.` };

  // 2) tài liệu
  let attachmentName = state.attachmentName ?? null;
  const wantsFile = intent.action === "send_file" || !!intent.attachment;
  if (wantsFile && !attachmentName) {
    if (intent.attachment && intent.attachment !== "last") attachmentName = intent.attachment;
    else {
      const all = (state.onlyDocs ? d.recentDocs().filter((x) => state.onlyDocs!.includes(x.fileName)) : d.recentDocs().filter((x) => x.savedAt >= d.now.getTime() - RECENT_DOC_MS)).sort((a, b) => b.savedAt - a.savedAt);
      // [2026-10-18 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — cùng một tên gửi nhiều lần (gen-… + deliverFile, gửi lại) chỉ hiện MỘT dòng (bản mới nhất); ca thật: 8 tài liệu, 6 dòng trùng tên
      const seenName = new Set<string>();
      const docs = all.filter((x) => (seenName.has(x.fileName) ? false : (seenName.add(x.fileName), true)));
      if (docs.length === 0) return { reply: askFileCopy([]) };
      // [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 C1 — "gửi file đó / bản đó / file vừa soạn cho anh Truyền" ngay sau khi CELL giao file:
      // file mới nhất là file cell vừa soạn ⇒ đính kèm luôn, không hỏi "gửi file nào". Nhiều file CHỦ tự gửi ⇒ vẫn hỏi chọn (T120-47).
      if (docs.length === 1 || (intent.attachment === "last" && !state.onlyDocs && docs[0]!.generated === true)) attachmentName = docs[0]!.fileName;
      else {
        state.attachmentName = null;
        stores.pending.set(d.ownerKey, { state, awaiting: { type: "file", options: docs.map((x) => x.fileName) } }, d.now.getTime());
        return { reply: askFileCopy(docs.map((x) => x.fileName)) };
      }
    }
  }
  state.attachmentName = attachmentName;

  // 3) lời
  const original = intent.body || (wantsFile ? "Gửi tài liệu" : "");
  const polished = await polishMessage({ original, recipients: targets.map((c) => c.name ?? ""), ...(d.llm ? { llm: d.llm } : {}), ...(state.raw ? { raw: true } : {}) });
  d.log?.("outreach.polish", { via: polished.via, why: polished.why });

  // 4) nháp THẬT
  const out = await d.call("send_to_contact", {
    refs: targets.map((c) => c.ref),
    text: polished.text,
    ...(attachmentName ? { attachment: attachmentName } : {}),
    ...(state.when ? { send_at: state.when.send_at } : {}),
    ...(state.confirmMismatch ? { confirm_recipient_mismatch: true } : {}),
  });
  const o = parse(out);
  const loi = loiOf(out);
  if (loi && /^Hợp đồng này lập cho/.test(loi)) {
    // hợp đồng do cell soạn cho bên B khác người nhận: hỏi chủ, KHÔNG tạo nháp; "vẫn gửi" ⇒ chạy lại có xác nhận
    stores.pending.set(d.ownerKey, { state: { ...state, resolved: [] }, awaiting: { type: "mismatch" } }, d.now.getTime());
    const head = /^(Hợp đồng này lập cho.+?nhưng người nhận là.+?\.)/.exec(loi)?.[1] ?? loi.replace(/\s*Hỏi chủ.*$/s, "");
    return { reply: `${head}\nNếu đúng là gửi cho người này, anh nhắn “vẫn gửi” nhé; không thì anh nói lại người nhận giúp em.` };
  }
  if (loi || !o) return { reply: `Em chưa soạn được nháp ạ: ${loi ?? "tool không trả kết quả"}` };
  const draft = o.draft as { code?: string } | undefined;
  const cold = o.not_sent_never_messaged as { tell_owner?: string } | undefined;
  if (!draft && cold?.tell_owner) return { reply: cold.tell_owner };
  if (!draft) return undefined;
  stores.last.set(d.ownerKey, { state: { ...state, resolved: [] } }, d.now.getTime());
  const signature = await d.signature();
  const reply = draftCopy({
    seed: String(draft.code ?? "x"),
    to: who(targets),
    text: polished.text,
    signature,
    when: label,
    attachmentName,
    originalIfRewritten: polished.via === "llm" && differsALot(original, polished.text) ? original : null,
    ...(draft.code ? { code: String(draft.code) } : {}),
    showCode: false,
    ...(skipped.length > 0 ? { skipped: skipped.map((c) => ({ name: c.name ?? "?", why: "chưa từng nhắn" })) } : {}),
    listRecipients: patternMode,
  });
  return { reply: cold?.tell_owner ? `${reply}\n\n${cold.tell_owner}` : reply };
}

/**
 * Bàn giao sau khi TẠO: gọi sau mỗi lượt agent thường. Có "bàn giao" đang chờ và kho chat có file MỚI (lưu sau mốc) ⇒ tạo nháp gửi đúng file đó cho người đã nói (vẫn cần chủ duyệt).
 * Chưa có file mới ⇒ `undefined` (giữ bàn giao tới hết 20 phút: lượt tạo có thể đang hỏi thêm thông tin); nhiều file mới ⇒ liệt kê hỏi chọn; không bao giờ đính kèm file cũ.
 */
export async function runHandoff(d: FlowDeps): Promise<FlowResult> {
  const stores = d.stores ?? GLOBAL;
  const h = stores.handoff.get(d.ownerKey, d.now.getTime());
  if (!h || !d.has("send_to_contact") || !d.has("find_recipient")) return undefined;
  const fresh = newDocsSince(d.recentDocs(), h.sinceMs);
  if (fresh.length === 0) return undefined;
  stores.handoff.clear(d.ownerKey);
  stores.pending.clear(d.ownerKey);
  d.log?.("outreach.handoff_run", { files: fresh.length });
  const state: State = {
    intent: { action: "send_file", recipients: [{ query: h.who, kind: h.kind === "group" ? "group" : null }], body: "", attachment: "last" },
    resolved: [],
    attachmentName: null,
    onlyDocs: fresh.map((x) => x.fileName),
  };
  return proceed(state, d, stores);
}

/**
 * Ghi nhớ "bàn giao" nếu câu là câu GỘP (tạo rồi gửi cho X); trả `true` khi đã ghi. Gọi TRƯỚC khi file được tạo (mốc `sinceMs` phải sớm hơn file),
 * nên agent-loop gọi nó trước cả luồng soạn hợp đồng; `runOutreachFlow` cũng gọi nó (không ghi hai lần: cùng khoá, cùng mốc gần nhau).
 */
export function noteHandoff(text: string, d: FlowDeps): boolean {
  const t = text.normalize("NFC").trim();
  if (!d.has("send_to_contact") || !d.has("find_recipient") || !looksLikeRequest(t)) return false;
  const compound = splitCreateThenSend(t);
  if (!compound) return false;
  const stores = d.stores ?? GLOBAL;
  const nowMs = d.now.getTime();
  const had = stores.handoff.get(d.ownerKey, nowMs);
  // đã ghi cho CHÍNH câu này (hai nơi cùng gọi) ⇒ giữ mốc sớm hơn
  if (!(had && had.text === t)) stores.handoff.set(d.ownerKey, { ...compound, sinceMs: nowMs, text: t }, nowMs);
  stores.pending.clear(d.ownerKey);
  d.log?.("outreach.handoff_set", { kind: compound.kind });
  return true;
}
