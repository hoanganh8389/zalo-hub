/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-24 09:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-6 (owner "còn việc duy trì mạch hội thoại thì sao?", case 2026-10-23 22:31 account 100006) — new file.
//
// MẠCH HỘI THOẠI — câu hỏi đang mở của lượt chat. Ca thật: chủ nhờ một việc lớn (kế hoạch marketing + 20 đối thủ + Excel + 5 vòng phản biện); lượt chat HỎI LẠI một câu;
// chủ trả lời ("Học sinh, lớp học zoom, chi phí giáo viên 60k/h") rồi "Ok triển đi" — nhưng không gì nối câu trả lời với yêu cầu gốc: câu hỏi tự do của mô hình chat
// không được nhớ ở đâu (chỉ câu hỏi định dạng file và câu hỏi của việc nền có chỗ nhớ, cả hai trong RAM). Nay:
//   1. lượt chat của chủ / nhân viên KẾT THÚC BẰNG MỘT CÂU HỎI về một yêu cầu ⇒ `meta.open_ask` trên dòng agent_turns (DB, sống qua khởi động lại; chỉ loại + số, không chữ);
//   2. lượt kế tiếp của cùng số · cùng thread trong 15 phút, tin ngắn (≤ 40 từ) hoặc "ok / làm đi / triển đi" ⇒ ghép: yêu cầu gốc + câu đã hỏi + câu trả lời ⇒ MỘT yêu cầu
//      đi lớp ý định và cổng việc nền như một tin (lời gốc lấy từ `messages`, không lưu thêm).
// Mã quyết, không gọi model. Hết hạn / tin dài / "thôi" ⇒ không ghép (tin là tin mới).

import { getDb } from "../../db/index.js";
import { formatSaid, noFileAsked, type JobRequest } from "./job-request.js";

export const OPEN_ASK_TTL_MS = 15 * 60_000;
export const OPEN_ASK_MAX_WORDS = 40;
export type OpenAsk = { at: string; kind: string; groups: string[]; q_chars: number };

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** PURE — the question a reply ends with (its LAST paragraph holds a "?" near its end), or null. A cell line marked "(không cần trả lời)" is never a question. */
export function endingQuestion(reply: string): string | null {
  const t = (reply ?? "").trim();
  if (!t || /không cần trả lời/i.test(t.slice(-80))) return null;
  const paras = t.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const last = paras[paras.length - 1] ?? "";
  // [2026-10-24 09:56 AM Johnny Chu - Chu Hoàng Anh] W6-6b (owner 09:50): the cell also asks WITHOUT a "?" — "anh gửi giúp em trong một tin: …", "anh cho em biết …", "anh ghi «tự giả định»"
  const asks = /[?？]/.test(last.slice(-300)) || /(?<![\p{L}])(?:anh|chị|bạn|sếp)\s+(?:gửi giúp|gửi cho em|cho em (?:biết|xin|hỏi)|xác nhận giúp|chọn giúp|bổ sung giúp|nhắn giúp|ghi giúp|trả lời giúp|vui lòng (?:gửi|cho|xác nhận|chọn|bổ sung))/iu.test(last);
  if (!asks) return null;
  return paras.slice(-2).join("\n\n").slice(-600);
}

/**
 * PURE — should this turn leave an open question? Only an owner / staff request that took the CHAT road (chat · single_tool) and whose reply ends with a question.
 * A greeting or a two-word message is not a request: kind chat needs ≥ 40 characters.
 */
export function openAskOf(req: JobRequest | undefined, reply: string, at: string): OpenAsk | null {
  if (!req || (req.role !== "owner" && req.role !== "staff")) return null;
  if (req.decision !== "chat" && req.decision !== "single_tool") return null;
  if (req.kind === "chat" && req.text_chars < 40) return null;
  const q = endingQuestion(reply);
  return q ? { at, kind: req.kind, groups: req.intent.groups.slice(0, 6), q_chars: q.length } : null;
}

const GO = new Set(["ok", "oke", "okay", "okie", "oki", "u", "uh", "uk", "duoc", "dc", "dong y", "chot", "ok chot", "trien di", "ok trien di", "trien khai di", "ok trien khai di", "lam di", "ok lam di", "lam luon", "ok lam luon", "lam theo de xuat", "theo de xuat", "ok em", "yes", "go", "1"]);
const STOP = /^(?:0|thoi|thoi khoi|huy|khong can|khong lam nua|dung lai|bo qua)$/;

// [2026-10-26 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B1 (ca 26/10 19:25: "TẠO NHẮC HẸN THẬT … 19:30" ngay sau lượt có câu hỏi mở bị ghép vào yêu cầu cũ, thừa hưởng nhóm [research, document] ⇒ hỏi "file dạng gì")
// — một tin là YÊU CẦU MỚI khi nó có động từ yêu cầu + từ đủ dài; chỉ tin ngắn / số / định dạng / "ok" mới là câu TRẢ LỜI câu hỏi mở.
const REQUEST_VERB = /(?:^| )(?:tao|lam|soan|viet|lap|xuat|dung|gui|nhac|dat|len|hen|tim|tra|doc|dich|tom tat|tong hop|phan tich|so sanh|huy|xoa|sua|cap nhat|ghi so|luu|them)(?: |$)/;
export const OPEN_ASK_ANSWER_MAX_WORDS = 6;
/** PURE — a message that starts a NEW task (not an answer to the cell's question) */
export function looksLikeNewRequest(text: string): boolean {
  const raw = text ?? "";
  const f = fold(raw);
  if (!f) return false;
  const words = f.split(" ").length;
  if (words <= OPEN_ASK_ANSWER_MAX_WORDS) return false;
  if (noFileAsked(raw)) return true; // "chỉ trả lời trong chat, không tạo file" is an instruction for THIS turn
  // a short message that only names a format is the answer to "file dạng gì?" ("làm file Excel đi")
  if (words <= 8 && formatSaid(raw)) return false;
  return REQUEST_VERB.test(f);
}

/** PURE — the next message against an open question: `go` (agree with what the cell proposed) · `answer` (short information) · null (a new message: long, "thôi", or a new request — S141-B1) */
export function replyToOpenAsk(text: string): "go" | "answer" | null {
  const f = fold(text ?? "");
  if (!f || STOP.test(f)) return null;
  if (GO.has(f)) return "go";
  if (looksLikeNewRequest(text)) return null;
  return f.split(" ").length <= OPEN_ASK_MAX_WORDS ? "answer" : null;
}

// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B4 (Turn Context `<OpenAsk kind>`) — the four-way class of a message against an open question: go · answer · stop · request (everything else: a new message)
export function openAskKindOf(text: string): "go" | "answer" | "stop" | "request" {
  const f = fold(text ?? "");
  if (!f || STOP.test(f)) return "stop";
  const r = replyToOpenAsk(text);
  return r ?? "request";
}

/** PURE — the request, the question and the answer as ONE request for the intent layer and the planner (the owner's words stay data; the reply is cut) */
export function joinedRequest(request: string, question: string, answer: string, rep: "go" | "answer"): string {
  const q = question.length > 500 ? `…${question.slice(-500)}` : question;
  const a = rep === "go" ? `${answer.trim()} (= đồng ý làm theo đề xuất của em, phần còn thiếu em tự giả định hợp lý)` : answer.trim();
  return `${request.trim().slice(0, 1200)}\n(Em đã hỏi lại: ${q.replace(/\s+/g, " ").trim()})\n(Anh trả lời: ${a.slice(0, 600)})`;
}

/** PURE — from the stored messages (oldest first, the current message NOT in it yet): the owner's request = the user lines after the previous assistant line, the question = the last assistant line */
export function askThreadOf(history: readonly { role: string; content: string }[]): { request: string; question: string } | null {
  const h = history.filter((m) => m.role === "user" || m.role === "assistant");
  let i = h.length - 1;
  if (i < 0 || h[i]!.role !== "assistant") return null;
  const question = h[i]!.content;
  const asked: string[] = [];
  for (i -= 1; i >= 0 && h[i]!.role === "user"; i -= 1) asked.unshift(h[i]!.content);
  const request = asked.join("\n").trim();
  return request ? { request, question } : null;
}

/** the open question left by the PREVIOUS turn of this number · thread (DB), still within 15 minutes; null otherwise */
export async function findOpenAsk(accountId: string, threadId: string, beforeTurnId: number | undefined, nowMs = Date.now()): Promise<OpenAsk | null> {
  try {
    const row = beforeTurnId
      ? await getDb().get<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id < ? ORDER BY id DESC LIMIT 1", [accountId, threadId, beforeTurnId])
      : await getDb().get<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE account_id = ? AND thread_id = ? ORDER BY id DESC LIMIT 1", [accountId, threadId]);
    if (!row?.meta) return null;
    const oa = (JSON.parse(row.meta) as { open_ask?: OpenAsk }).open_ask;
    if (!oa || typeof oa.at !== "string") return null;
    const age = nowMs - Date.parse(oa.at);
    return Number.isFinite(age) && age >= 0 && age <= OPEN_ASK_TTL_MS ? oa : null;
  } catch {
    return null;
  }
}
