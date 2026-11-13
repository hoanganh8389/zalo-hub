/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B5/B6 (TC-10 "thang điều phối", D132-6 chủ chốt: XML đủ ref ⇒ ép direct, không planner) — pure decisions read
// from the TurnContext: (a) "làm tiếp / việc hôm trước / bản đó / bản mới nhất / gửi lại bản" resolved BY CODE before the small intent model; (b) the route of the turn —
// a single / answer request with a document ref, or a multi request made only of {read a document, schedule a reminder, write the ledger} with a document ref ⇒ DIRECT
// (one tool, 0 planner — the 02:04 case); a status question with open jobs ⇒ answered from the Job Ledger (journal_get JB- + ledger), never the planner.
import type { Intent } from "../tool-router/intent.js";
import type { TcExpiredAsk, TurnContextResult } from "./types.js";

export type TurnRoute = "direct:read_document" | "direct:schedule_task" | "direct:send_document" | "status:journal_get" | "revive" | "planner" | "chat" | "default";
export type TurnRouteDecision = {
  route: TurnRoute;
  /** short code, logged (never the person's words) */
  why: string;
  /** true ⇒ the background-job (quest) gate stays closed this turn */
  direct: boolean;
  /** the tool the router should put first (it still validates args / risk as usual) */
  prefer: string | null;
  docCode: string | null;
  jobRefs: string[];
  /** route "revive": the expired job to re-ask (R-ONE-ASK) */
  reviveJobId?: string | null;
};
/** what the decision reads from an intent — the intent layer's kinds (do / chat / unclear …) and job-request@1 kinds (single / answer / note …) both fit */
export type RouteIntent = { kind: string; tasks?: readonly { goal: string; group: string }[]; confidence?: number } | null;
export type RouteContext = Pick<TurnContextResult, "attachments" | "references" | "jobs" | "jobsComplete"> & { expiredAsks?: readonly TcExpiredAsk[]; pendingFiles?: readonly { format: string; since_s: number }[] };

const W = (s: string): RegExp => new RegExp(`(?<!\\p{L})(?:${s})(?!\\p{L})`, "iu");
/** a status / continue question */
export const STATUS_RE = W("(?:đến|tới) đâu(?: rồi)?|xong chưa|làm tiếp|tiếp đi|tiếp tục (?:việc|làm)|việc hôm (?:trước|qua|kia)|việc (?:đó|kia|cũ|lúc nãy) sao rồi|tình hình (?:việc|công việc)|tiến độ");
// [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được) — "chạy lại / làm lại việc đó / ok chạy": revive the newest expired confirm card (C3 re-asks; nothing runs without a new "ok")
export const REVIVE_RE = W("chạy lại|chạy đi|chạy tiếp|ok chạy|làm lại việc(?: đó| kia| cũ| hôm qua)?|mở lại việc|chạy việc (?:đó|kia|cũ|hôm qua)|tiếp tục việc (?:đó|kia|cũ|hôm qua)|làm tiếp việc (?:đó|kia|cũ|hôm qua)");
const CONTINUE_RE = W("làm tiếp|tiếp đi|tiếp tục");
/** a reminder / deadline request */
export const REMIND_RE = W("nhắc|lịch nhắc|đặt lịch|hẹn giờ|báo trước"); // "hạn thanh toán là ngày nào?" is a READ (doc 20 §4), only "nhắc / đặt lịch" schedules
/** "send that version again" */
export const SEND_RE = W("gửi (?:\\S+ ){0,2}(?:bản|file|tệp|tài liệu|hợp đồng)|bản (?:đó|kia|mới nhất|cuối) đâu|(?:bản|file) (?:đó|kia) đâu");
/** a document the person points at without naming it */
export const DOC_TALK_RE = W("tóm tắt|tóm lại|bản (?:đó|này|kia|mới nhất|cuối)|file (?:này|đó|kia|hôm qua|vừa gửi)|tệp (?:này|đó)|tài liệu (?:này|đó|vừa gửi)|hợp đồng (?:này|đó|vừa gửi)|cái hôm qua|hạn thanh toán|điều khoản|nói gì");
/** a request that MAKES a document (never "only read") */
export const CREATE_RE = W("làm|tạo|soạn|viết|lập|xuất|dựng|biên soạn|chuyển sang|chuyển thành");
// [2026-10-24 10:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B13 (TC-4/TC-10, ca 13937 09:47 số 100006) — every pattern here is written in NFC; text that arrives decomposed (letter + combining mark) silently matched nothing and a 591-char "make me an Excel plan" went to direct:read_document
/** the one form every pattern in this file is written in */
export const nfc = (x: string): string => x.normalize("NFC");
/** a request that names the FILE it wants back ("1 file excell", "xuất ra word", "bản pptx") is a create request even without a creating verb */
export const OUTPUT_FILE_RE = W("(?:file|tệp|bản)\\s+(?:\\S+\\s+){0,2}?(?:word|docx|excel|excell|exel|xlsx|google sheets?|trang tính|powerpoint|pptx|pdf|csv)|(?:word|docx|excel|excell|exel|xlsx|google sheets?|trang tính|powerpoint|pptx|pdf|csv)\\s+(?:file|tệp)");
// [2026-10-26 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B3 (ca 26/10 19:25 "Tạo nhắc hẹn lúc 19:30") — "tạo / đặt / lên / lập + nhắc|lịch|hẹn|báo thức" makes a REMINDER, not a document: take it out before CREATE_RE looks
const SCHEDULE_MAKE_RE = /(?<!\p{L})(?:tạo|đặt|lên|lập)\s+(?:\S+\s+)?(?:nhắc|lịch|hẹn|báo thức|lời nhắc)(?!\p{L})/giu;
export const createAsk = (x: string): boolean => {
  const t = nfc(x).replace(SCHEDULE_MAKE_RE, " ");
  return CREATE_RE.test(t) || OUTPUT_FILE_RE.test(t);
};
const DIRECT_GROUPS = new Set(["document", "schedule", "ledger"]);
/**
 * [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2 (C-12, "chỉ 1 file") — the person asks for SEVERAL files ("tất cả ảnh có cây", "các file hợp đồng", "gửi cả 7 ảnh",
 * "những tệp hôm qua", "gửi hết ảnh"). Not a new route: it only STOPS the code from pinning one focus doc_code, so the model lists with journal_find and sends with send_documents.
 */
const DOC_NOUN = "file|tệp|ảnh|hình|hình ảnh|tài liệu|hợp đồng|văn bản|báo giá|hoá đơn|hóa đơn|chứng từ|bản";
export const MANY_DOCS_RE = W(
  `(?:tất cả|toàn bộ|mọi|những|các|nhiều|mấy|hết|cả\\s+\\d{1,3}|[2-9]|\\d{2,3})\\s+(?:(?:các|những|cái|tấm|bản)\\s+)?(?:${DOC_NOUN})|(?:${DOC_NOUN})\\s+(?:\\S+\\s+){0,4}?(?:tất cả|hết)(?!\\s+(?:hạn|rồi))`,
);
export const asksManyDocs = (x: string): boolean => MANY_DOCS_RE.test(nfc(x));
/**
 * [2026-10-24 03:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 review — a time / date the PERSON gave ("8h", "15/11", "30 phút nữa", "mai", "thứ 6"…).
 * schedule_task needs {date,time} or {inMinutes}: preferring it for "đến hạn nhắc anh" (no time — the deadline lives in the file) makes the router's small model ASK
 * for the time, the exact 01:57 case. Without a time the direct tool is read_document (read the deadline, page); the 0.131 S131-B9 rule then schedules 08:00 that day.
 */
export const TIME_GIVEN_RE = W("\\d{1,2}\\s*(?:h|giờ|g)(?:\\s*\\d{1,2})?|\\d{1,2}:\\d{2}|\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|\\d+\\s*(?:phút|tiếng|giờ|ngày|tuần)\\s*(?:nữa|sau)|nửa tiếng|ngày mai|sáng mai|chiều mai|tối mai|mai|tối nay|chiều nay|sáng nay|thứ\\s*(?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ nhật|cuối tuần|đầu tháng|cuối tháng");
const remindTool = (text: string): "schedule_task" | "read_document" => (TIME_GIVEN_RE.test(text) ? "schedule_task" : "read_document");

const kindOf = (k: string | undefined): string => (k === "do" ? "single" : k === "unclear" ? "chat" : (k ?? ""));

/** the newest document code of the context (an attachment the person sent first, else a code written in the window) */
export function docCodeOf(ctx: RouteContext): string | null {
  for (const a of [...ctx.attachments].reverse()) if (a.journal_ref && !a.ambiguous) return a.journal_ref;
  return ctx.references.find((r) => r.kind === "document")?.journal_ref ?? null;
}

/**
 * THUẦN: the route of the turn (TC-10). `intent` null (no intent layer this turn) ⇒ the text alone decides the obvious document case.
 * Never opens anything — the caller closes the quest gate when `direct`, puts `prefer` first in the router, and logs `route` + `why`.
 */
export function turnRoute(ctx: RouteContext, intent: RouteIntent, text: string): TurnRouteDecision {
  text = nfc(text); // [2026-10-24 10:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B13 (TC-4/TC-10, ca 13937 09:47 số 100006)
  // [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2 — several files asked ⇒ no single doc code, no direct:send_document / read_document (the model lists then asks once)
  const docCode = asksManyDocs(text) ? null : docCodeOf(ctx);
  const jobRefs = ctx.jobs.map((j) => j.journal_ref ?? j.id);
  const kind = kindOf(intent?.kind);
  const base = { docCode, jobRefs };
  const expired = ctx.expiredAsks ?? [];
  // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được)
  if (expired.length && kind !== "multi" && !OUTPUT_FILE_RE.test(text) && (REVIVE_RE.test(text) || (CONTINUE_RE.test(text) && !ctx.jobs.some((j) => j.live !== false)))) {
    return { ...base, route: "revive", why: "revive_expired_confirm", direct: true, prefer: null, reviveJobId: expired[0]!.id };
  }
  const asksStatus = kind === "status" || (kind !== "multi" && STATUS_RE.test(text));
  if (asksStatus && (ctx.jobs.length > 0 || !ctx.jobsComplete || expired.length > 0)) return { ...base, route: "status:journal_get", why: ctx.jobs.length ? "status_active_jobs" : "status_ledger_unavailable", direct: true, prefer: null };
  // [2026-10-24 03:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 review — a reminder without the person's own time reads the deadline first (remindTool)
  const docTool = (): string => (REMIND_RE.test(text) ? remindTool(text) : SEND_RE.test(text) ? "send_document" : "read_document");
  const routeOf = (tool: string): TurnRoute => (tool === "schedule_task" ? "direct:schedule_task" : tool === "send_document" ? "direct:send_document" : "direct:read_document");
  if ((kind === "single" || kind === "answer") && docCode && !createAsk(text)) {
    const t = docTool();
    return { ...base, route: routeOf(t), why: `${kind}_with_document`, direct: true, prefer: t };
  }
  if (kind === "multi") {
    const tasks = intent?.tasks ?? [];
    const onlyDirect = tasks.length > 0 && tasks.every((t) => DIRECT_GROUPS.has(String(t.group))) && !tasks.some((t) => String(t.group) === "document" && createAsk(t.goal));
    if (docCode && onlyDirect && !createAsk(text)) {
      // [2026-10-24 03:27 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B6 review — the golden sentence ("…đến hạn nhắc anh") has no time ⇒ read the deadline first, never ask for it
      const t = REMIND_RE.test(text) || tasks.some((x) => String(x.group) === "schedule") ? remindTool(text) : "read_document";
      return { ...base, route: routeOf(t), why: t === "read_document" && (REMIND_RE.test(text) || tasks.some((x) => String(x.group) === "schedule")) ? "multi_remind_reads_deadline_first" : "multi_read_schedule_with_document", direct: true, prefer: t };
    }
    return { ...base, route: "planner", why: docCode ? "multi_open_work" : "multi_no_document", direct: false, prefer: null };
  }
  if (kind === "chat") return { ...base, route: "chat", why: "chat", direct: false, prefer: null };
  if (!intent && docCode && (DOC_TALK_RE.test(text) || SEND_RE.test(text)) && !createAsk(text)) {
    const t = docTool();
    return { ...base, route: routeOf(t), why: "document_talk", direct: true, prefer: t };
  }
  return { ...base, route: "default", why: kind ? `kind_${kind}` : "no_intent", direct: false, prefer: null };
}

/**
 * THUẦN (S132-B5 a): short sentences the TurnContext already answers, resolved BY CODE before the small intent model —
 * "làm tiếp / việc hôm trước đến đâu" with open jobs (or a ledger that could not be read) ⇒ status; "bản đó / bản mới nhất / gửi lại bản / cái hôm qua"
 * with a document ref ⇒ one document task. Anything else ⇒ null (the intent layer runs as before).
 */
export function intentFromTurnContext(text: string, ctx: RouteContext): Intent | null {
  const t = nfc(text).trim(); // [2026-10-24 10:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B13 (TC-4/TC-10, ca 13937 09:47 số 100006)
  if (!t || t.length > 160) return null;
  if (STATUS_RE.test(t) && (ctx.jobs.length > 0 || !ctx.jobsComplete)) return { kind: "status", tasks: [], ambiguity: "none", confidence: 0.9 };
  const code = asksManyDocs(t) ? null : docCodeOf(ctx); // [2026-10-27 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B2 — several files ⇒ not "one document task"
  if (code && !createAsk(t) && (SEND_RE.test(t) || DOC_TALK_RE.test(t))) {
    const tasks: Intent["tasks"] = [{ goal: SEND_RE.test(t) ? `gửi lại tài liệu ${code}` : `đọc tài liệu ${code}`, group: "document", after: null }];
    if (REMIND_RE.test(t)) tasks.push({ goal: `nhắc theo tài liệu ${code}`, group: "schedule", after: 0 });
    return { kind: tasks.length > 1 ? "multi" : "do", tasks, ambiguity: "none", confidence: 0.9 };
  }
  return null;
}

/** what a stale job waits for, in the owner's words (jobLiveness why) */
const STALE_VI: Record<string, string> = { waits_owner: "chờ chủ nhưng không còn câu hỏi nào mở", no_permission: "thiếu quyền", idle: "không chạy" };
const hm = (iso: string): string => (/T(\d{2}:\d{2})/.exec(iso)?.[1] ?? "");

/** One system line for a status turn: answer from the Job Ledger rows (codes + states), never from the chat (TC-7) */
export function statusNoteOf(ctx: RouteContext & { checkedAt?: string }): string {
  if (!ctx.jobsComplete) return "[Sổ việc (Job Ledger) chưa đọc được lúc này: nói thật là CHƯA KIỂM ĐƯỢC việc, KHÔNG nói là không có việc nào; mời hỏi lại sau ít phút.]";
  const exp = ctx.expiredAsks ?? [];
  const expLine = exp.length ? ` Việc đã DỪNG vì chưa xác nhận trong 15 phút: ${exp.slice(0, 3).map((e) => `${e.journal_ref ?? e.id} «${e.title.slice(0, 60)}» (dừng ${hm(e.expired_at) || e.expired_at.slice(0, 16)})`).join("; ")}. Nói thật là việc chưa chạy; đề xuất 1 = "chạy lại" để em hỏi xác nhận lại, 0 = bỏ.` : "";
  if (!ctx.jobs.length) return exp.length ? `[Sổ việc (Job Ledger) không có việc nào đang mở.${expLine}]` : "[Sổ việc (Job Ledger) của số này không có việc nào đang mở. Việc đã xong tìm bằng journal_find (layer job), không đoán từ tin nhắn.]";
  // [2026-10-24 09:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B4b (phối hợp PHASE-0.130 W6-1, ca 2026-10-23 22:31 số 100006) — a stale job is said as stalled (why + idle), never "đang làm"; the note asks the owner to continue or close it, with a suggestion
  const rows = ctx.jobs.slice(0, 5).map((j) => `${j.journal_ref ?? j.id} — ${j.status}${j.next_action ? ` (${j.next_action})` : ""}${j.updated_at ? `, cập nhật ${hm(j.updated_at) || j.updated_at.slice(0, 16)}` : ""}${j.live === false ? `, ĐANG TREO: ${STALE_VI[j.stale_why ?? ""] ?? "không ai chạy tiếp"}${j.idle_min ? ` ${j.idle_min} phút` : ""}` : ""}`);
  const stale = ctx.jobs.slice(0, 5).some((j) => j.live === false);
  if (stale) return `[Việc mở theo sổ máy (Job Ledger${ctx.checkedAt ? `, kiểm lúc ${hm(ctx.checkedAt)}` : ""}): ${rows.join("; ")}. Việc ghi ĐANG TREO là không ai chạy tiếp: KHÔNG nói "đang làm". Nói thật việc đang dừng ở đâu, rồi hỏi một câu kèm đề xuất: 1 = chạy tiếp từ bước đang dừng (đề xuất), 2 = đóng việc, 0 = để nguyên. KHÔNG đoán từ tin nhắn, KHÔNG mở việc mới.]`;
  return `[Việc đang mở theo sổ máy (Job Ledger${ctx.checkedAt ? `, kiểm lúc ${hm(ctx.checkedAt)}` : ""}), chi tiết ở <ActiveJobs> của Turn Context: ${rows.join("; ")}. Trả lời tình trạng theo đúng các dòng này (journal_get JB- nếu cần thêm), KHÔNG đoán từ tin nhắn, KHÔNG mở việc mới.]`;
}

// [2026-10-24 09:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B10 (TC-13, chủ 2026-10-24: "hỏi intent trước khi ghi chú"; ca 2026-10-23 22:31 số 100006) — a message that
// classifyRunningText could not place ("maybe") reaches a running job as a NOTE only after the intent layer and the TurnContext route had their say. A note is an
// instruction / supplement for the job; a direct document request, a status question, a short chat line or a plain question is a normal turn, never a note.
export type NoteDecision = { road: "turn" | "ask_job"; why: string };
const wordCount = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length;
const QUESTION_RE = /[?？]\s*$|(?<!\p{L})(?:không|chưa|nào|gì|sao|bao nhiêu|mấy|ở đâu|khi nào)\s*[?？.!]*\s*$/iu;
/**
 * THUẦN: may this message become a note for the running job? `road: "ask_job"` ⇒ the caller still asks isAboutJob (the job's own goal decides);
 * `road: "turn"` ⇒ the message runs as a normal turn and the owner gets a real answer.
 */
export function notePolicy(intent: RouteIntent, route: Pick<TurnRouteDecision, "direct" | "route"> | null, text: string): NoteDecision {
  text = nfc(text); // [2026-10-24 10:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B13 (TC-4/TC-10, ca 13937 09:47 số 100006)
  if (route?.direct) return { road: "turn", why: `tc_${route.route}` };
  const kind = kindOf(intent?.kind);
  const conf = intent?.confidence ?? 0;
  if (kind === "status") return { road: "turn", why: "status_question" };
  if (kind === "chat" && conf >= 0.7 && wordCount(text) <= 8) return { road: "turn", why: "short_chat" };
  if (kind !== "single" && kind !== "multi" && QUESTION_RE.test(text.trim())) return { road: "turn", why: "question" };
  return { road: "ask_job", why: kind ? `kind_${kind}` : "no_intent" };
}
