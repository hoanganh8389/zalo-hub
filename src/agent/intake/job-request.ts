/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B10 / B23 (AC-4, D127-4, D127-14, doc 53 §2 §4 §9) — new file.
//
// job-request@1 — MỌI tin của chủ / nhân viên thành MỘT yêu cầu có loại (kind) + đường mã đã chọn (decision) + các ô (slots), lưu ở
// `agent_turns.meta.request` để ĐẾM (không lưu nguyên văn câu — câu đã có trong `messages`). Khối XML `<yeu_cau>` chỉ dựng khi đưa cho planner.
// Điền ô (D127-14), đợt 1 MỘT ô: việc nhiều bước có bước tài liệu mà lời không nói định dạng và không kèm tệp ⇒ hỏi một câu, lựa chọn 1 = đề xuất
// (R-ASK-SUGGEST), "ok" / "1" = đề xuất, 0 = thôi; tối đa 2 vòng rồi dùng đề xuất. Mã quyết, không gọi model.

import { memoOnly } from "./remember-ask.js";
import { heuristicIntent } from "../tool-router/intent.js";
import type { ToolEntry } from "../tool-router/tool-index.js";

export const JOB_REQUEST_CONTRACT = "job-request@1.0.0";
export type RequestKind = "chat" | "single" | "multi" | "status" | "answer" | "note";
// [2026-10-23 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB4 (D127-18, doc 59 RF-4) — 1.1.0: + `continue_single` = this turn does the broken step of a background job as a normal turn
export const JOB_REQUEST_CONTRACT_V11 = "job-request@1.1.0";
export type RequestDecision = "open_quest" | "chat" | "single_tool" | "status" | "answer_gate" | "note_running" | "ask_slots" | "cell_flow" | "continue_single";
export type SlotName = "deliverable";
export type SlotValue = { value: string; source: "said" | "inferred" | "default" | "asked" };

export type JobRequest = {
  contract: typeof JOB_REQUEST_CONTRACT | typeof JOB_REQUEST_CONTRACT_V11;
  at: string;
  kind: RequestKind;
  role: "owner" | "staff" | "customer" | "other";
  text_chars: number;
  intent: { source: "model" | "heuristic" | "skill" | "card" | "slots" | "none"; conf: number | null; groups: string[] };
  slots: Partial<Record<SlotName, SlotValue>>;
  slots_missing: SlotName[];
  asked: boolean;
  session: { signal: "idle" | "command" | null; compact: boolean };
  decision: RequestDecision;
  /**
   * [2026-10-22 04:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK6 (G-SK-10) — which client skills this request matched, which one was loaded, why none was.
   * Names and reason codes only. `candidates` = the matcher's best today (one); SK1 makes it the top-3 the router chooses from.
   */
  skill?: { candidates: string[]; loaded: string | null; reason: string | null };
  /** 1.1.0 (S127-FB4): the job + step this turn continues (`continue_single`), or the job a new job continues (`open_quest` after a break) */
  continues?: { job_id: string; step_id: string | null };
};

/** pure: the request's skill slot from the turn's skill-probe@1 (null when the skill block did not run) */
export function skillSlotOf(p: { matched: { name: string } | null; loaded: { name: string } | null; dropped: { reason: string } | null } | null): JobRequest["skill"] | undefined {
  if (!p) return undefined;
  const loaded = p.loaded?.name ?? null;
  return { candidates: p.matched ? [p.matched.name] : [], loaded, reason: loaded ? null : (p.dropped?.reason ?? (p.matched ? "not_loaded" : "no_match")) };
}

/** pure: the request record of a turn (no words, no ids — counts and kinds only) */
export function buildJobRequest(i: {
  at: string;
  text: string;
  role: JobRequest["role"];
  intentKind: string | null;
  intentSource: JobRequest["intent"]["source"];
  conf: number | null;
  groups: readonly string[];
  decision: RequestDecision;
  slots?: JobRequest["slots"];
  missing?: SlotName[];
  asked?: boolean;
  session?: JobRequest["session"];
  skill?: JobRequest["skill"];
  continues?: JobRequest["continues"];
}): JobRequest {
  const kind: RequestKind =
    i.decision === "answer_gate" ? "answer" : i.decision === "note_running" ? "note" : i.decision === "continue_single" ? "single" : i.intentKind === "multi" || i.decision === "open_quest" || i.decision === "ask_slots" ? "multi" : i.intentKind === "status" ? "status" : i.intentKind === "do" ? "single" : "chat";
  return {
    contract: i.continues ? JOB_REQUEST_CONTRACT_V11 : JOB_REQUEST_CONTRACT,
    at: i.at,
    kind,
    role: i.role,
    text_chars: i.text.length,
    intent: { source: i.intentSource, conf: i.conf, groups: [...new Set(i.groups)].slice(0, 6) },
    slots: i.slots ?? {},
    slots_missing: i.missing ?? [],
    asked: i.asked === true,
    session: i.session ?? { signal: null, compact: false },
    decision: i.decision,
    ...(i.skill ? { skill: { candidates: i.skill.candidates.slice(0, 3), loaded: i.skill.loaded, reason: i.skill.reason } } : {}),
    ...(i.continues ? { continues: { job_id: i.continues.job_id, step_id: i.continues.step_id } } : {}),
  };
}

const esc = (s: string): string => s.replace(/</g, "‹").replace(/>/g, "›");

/** the `<yeu_cau>` block handed to the planner: the owner's words as DATA, the slots, the previous session (PC-3) */
export function jobRequestXml(r: Pick<JobRequest, "kind" | "slots">, text: string, compactXml: string | null): string {
  const slots = Object.entries(r.slots).map(([k, v]) => `<o ten="${k}" nguon="${v!.source}">${esc(v!.value)}</o>`);
  return [
    `<yeu_cau kind="${r.kind}">`,
    `<loi_goc>${esc(text.slice(0, 1200))}</loi_goc>`,
    slots.length ? `<o_da_biet>\n${slots.join("\n")}\n</o_da_biet>` : "",
    compactXml ? `<ngu_canh_phien>\n${compactXml}\n</ngu_canh_phien>` : "",
    "</yeu_cau>",
  ]
    .filter(Boolean)
    .join("\n");
}

// ── B23: the one slot of batch 1 — the format of a document step ─────────────────────────────────────────────────────────
// [2026-10-24 09:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-11 (owner 09:47, account 100006: "kết quả trả về là 1 file excell duy nhất" ⇒ cell ASKED the format and suggested Word) — typos and
// Google Sheets count; Unicode word edges (\b is ASCII-only: it failed next to Vietnamese letters). "excellent" still does not match (a letter follows).
const W0 = String.raw`(?<![\p{L}\p{N}])`;
const W1 = String.raw`(?![\p{L}\p{N}])`;
export const FORMATS = [
  { n: 1, value: "Word", re: new RegExp(`${W0}(?:word|docx?|văn bản)${W1}`, "iu") },
  { n: 2, value: "Excel", re: new RegExp(`${W0}(?:exc?e?l{1,2}|ecxel|xlsx?|bảng tính|trang tính|(?:google |gg )?sheets?)${W1}`, "iu") },
  { n: 3, value: "PDF", re: new RegExp(`${W0}pdf${W1}`, "iu") },
  { n: 4, value: "PowerPoint", re: new RegExp(`${W0}(?:powerpoint|pptx?|slides?|trình chiếu)${W1}`, "iu") },
] as const;

// [2026-10-26 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B2 (ca 26/10 19:23/19:34 "Chỉ trả lời trong chat, không tạo file" vẫn ra Excel/Word) — phủ định "không tạo file" là DỮ LIỆU của lượt, không phải động từ tạo.
const NO_FILE_VERB = String.raw`(?:tạo|làm|xuất|gửi|dựng|soạn|lập|cần|muốn|đưa)`;
const NO_FILE_OBJ = String.raw`(?:file|tệp|tập tin|excel|exc?e?l{1,2}|xlsx?|word|docx?|pdf|csv|powerpoint|pptx?|slides?|tài liệu|văn bản|bảng tính)`;
export const NO_FILE_RE = new RegExp(
  String.raw`${W0}(?:không|ko|đừng|khỏi)${W1}\s+(?:cần\s+|phải\s+|nên\s+)?(?:${NO_FILE_VERB}\s+)?(?:ra\s+|thêm\s+)?(?:một\s+|1\s+)?${NO_FILE_OBJ}${W1}|${W0}chỉ${W1}\s+(?:cần\s+)?(?:trả lời|nói|viết|trình bày)\s+(?:ngay\s+)?(?:trong|ở|qua|bằng)\s+(?:chat|tin nhắn|cuộc trò chuyện)`,
  "iu",
);
/** PURE — the person said "no file" ("không tạo file", "đừng làm Excel", "chỉ trả lời trong chat"): this turn answers in chat and makes no file */
export function noFileAsked(text: string): boolean {
  return NO_FILE_RE.test((text ?? "").normalize("NFC"));
}

/** the format the owner SAID, or null (null too when the owner said NO file — S141-B2) */
export function formatSaid(text: string): string | null {
  if (noFileAsked(text)) return null;
  // [2026-11-14 10:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 (ca thật 22:15 "hãy ghi nhớ việc phải xây dựng slide, tài liệu triển khai kế toán" ⇒ the note was saved AND the
  // SW-5 wrap-up built a .pptx) — a memo's words are what to KEEP, not a file to make; "… rồi làm slide luôn" still asks for the file
  if (memoOnly(text)) return null;
  // [2026-11-14 07:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-15 (ca thật 19:50 "soạn hợp đồng thuê văn phòng cho công ty A" ⇒ dự thảo dài trong chat, không có tệp — the contract
  // flow that built the Word by code is gone) — a formal PAPER that is MADE is a Word file by default, so the SW-5 wrap-up asks the model for create_word_document after the answer
  return FORMATS.find((f) => f.re.test(text))?.value ?? (PAPER_MADE_RE.test(text.normalize("NFC")) ? "Word" : null);
}
/** soạn / làm / viết / lập / tạo / dựng / thảo (+ lại, giúp, cho anh, một, bản …) + a formal paper. "báo cáo" / "kế hoạch" are left out (often a table ⇒ Excel). */
export const PAPER_MADE_RE = new RegExp(
  String.raw`${W0}(?:soạn|làm|viết|lập|tạo|dựng|thảo)(?:\s+(?:lại|giúp|giùm|hộ|cho|anh|chị|em|mình|tôi|một|1|bản|cái|mẫu))*\s+(?:hợp đồng|phụ lục(?:\s+hợp đồng)?|công văn|biên bản|tờ trình|quyết định|thông báo|giấy mời|thư mời|đơn|đề xuất|thỏa thuận|thoả thuận|cam kết|giấy ủy quyền|giấy uỷ quyền)${W1}`,
  "iu",
);

/** the suggested format (option 1): numbers / money / list ⇒ Excel, else Word */
export function suggestFormat(text: string): "Word" | "Excel" {
  return /\b(?:doanh (?:thu|số)|thu chi|công nợ|số liệu|bảng|thống kê|tồn kho|lương|chi phí|báo giá)\b/i.test(text) ? "Excel" : "Word";
}

/** pure: does a multi-step request with a document step miss its format? (no format said, no file attached in the turn) */
export function deliverableMissing(i: { text: string; groups: readonly string[]; hasFile: boolean }): boolean {
  // [2026-10-26 09:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B2 — "không tạo file" ⇒ không có gì để hỏi; việc lịch / liên hệ / gửi tin không phải việc làm tài liệu (câu hỏi "file dạng gì" không bao giờ bắn cho "Tạo nhắc hẹn")
  if (noFileAsked(i.text) || i.groups.some((g) => g === "schedule" || g === "contacts" || g === "zalo_chat")) return false;
  // a document is MADE (làm / tạo / soạn / viết / tổng hợp / lập / xuất) — "gửi file hợp đồng cho chị Lan" sends an existing file, nothing to ask
  const makes = /(?:^|\s)(?:làm|tạo|soạn|viết|tổng hợp|lập|xuất|dựng)(?:\s|$)/i.test(i.text);
  return makes && i.groups.includes("document") && !i.hasFile && formatSaid(i.text) === null;
}

// [2026-10-22 01:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W0 S128-B3 (D128-2, K1): groups whose whole job is ONE direct tool call (book a row) — never a background job
const SINGLE_TOOL_GROUPS = new Set(["ledger"]);
/**
 * [2026-10-23 11:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-1 (R-DISPATCH D-1, doc 70 §6): the one-tool groups of the CHAT door can be widened per deployment —
 * `DISPATCH_DIRECT_GROUPS` (env, comma list) ADDS groups to the fixed `ledger` (OR8 stays: a ledger sentence never opens a job). Default = ledger only, so q46 behaviour
 * holds until the owner widens it (schedule, zalo_chat … are one-call groups by nature; `document` is not — a document usually needs content that must be made).
 */
export function directGroups(): ReadonlySet<string> {
  const extra = (process.env.DISPATCH_DIRECT_GROUPS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z_]{2,30}$/.test(s));
  return new Set([...SINGLE_TOOL_GROUPS, ...extra]);
}
/** a `multi` intent whose every task is a one-tool group ⇒ the normal turn does it (`single_tool`): "tạo khoản thu 2 triệu…" = one `book_record` row, not split + Excel */
export function singleToolOnly(groups: readonly string[]): boolean {
  const direct = directGroups();
  return groups.length > 0 && groups.every((g) => direct.has(g));
}

/**
 * [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST (supreme, owner 2026-10-24 18:0x; docs/rules/PHASE-0-RULE-DIRECT-FIRST.md) — the groups whose work the LLM provider
 * makes in ONE turn: look up (research / the register), write the result in Markdown in the chat (small win), make the file with the document tool. A request whose every task
 * is one of these never opens the planner (no DAG, no confirm card); a task that sends, posts, pays, books or schedules keeps the planner (R-ONE-ASK).
 */
export const DIRECT_FIRST_GROUPS: ReadonlySet<string> = new Set(["research", "document", "contract", "notebook"]);
export const DIRECT_FIRST_MAX_TASKS = 4;
export function directFirstOnly(groups: readonly string[]): boolean {
  return groups.length > 0 && groups.length <= DIRECT_FIRST_MAX_TASKS && groups.every((g) => DIRECT_FIRST_GROUPS.has(g));
}

/**
 * [2026-10-22 10:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B3 (skill path, owner "Đường skill cũng cần cho một tool đó") — a skill whose steps only name one-tool groups
 * (ledger: "ghi sổ thu chi" has 6 written steps but ONE `book_record` call) is NOT a background job. Steps with no tool are prose and do not count; ≥ 1 tool step is required.
 */
export function skillSingleTool(steps: readonly { tool: string }[], groupOf: (tool: string) => string | undefined): boolean {
  const tools = steps.map((s) => s.tool).filter((t) => t !== "");
  return tools.length > 0 && singleToolOnly(tools.map((t) => groupOf(t) ?? "?"));
}

/**
 * [2026-10-23 07:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR8 (owner test 19:38, D128-2 / K1 through the SKILL door) — is THIS sentence only a ledger entry
 * ("ghi khoản thu 2 triệu của khách …")? Read by CODE from the tool ranking (no model): every group the sentence reaches is a one-tool group. A multi-step skill whose own
 * tools are not ledger tools (the old template drafts a Google Sheet) must not turn such a sentence into a background job — that cost 131 000 tokens for ONE row on 2026-10-23.
 */
export function ledgerOnlySentence(text: string, index: readonly ToolEntry[], satisfied?: ReadonlySet<string>): boolean {
  const it = heuristicIntent(text, index, satisfied);
  if (it && singleToolOnly(it.tasks.map((t) => String(t.group)))) return true;
  return moneyEntryText(text);
}

/**
 * the plain shape of a ledger entry: a thu / chi word + an amount, and no word of another job (a file, a report, a search). The ranking above misses short entries
 * ("chi 850k mua văn phòng phẩm" also reaches the shop tools), but a sentence like this one is ONE book_record call whatever the ranking says.
 */
export function moneyEntryText(text: string): boolean {
  const t = text.toLowerCase();
  const verb = /(?<![\p{L}\p{N}])(?:thu|chi)(?![\p{L}\p{N}])/u.test(t);
  const amount = /\d[\d.,]*\s*(?:k|tr|triệu|nghìn|ngàn|đồng|đ|vnd|vnđ)(?![\p{L}\p{N}])|\d{5,}/u.test(t);
  const other = /(?<![\p{L}\p{N}])(?:file|excel|word|pdf|slide|powerpoint|báo cáo|nghiên cứu|tìm|tổng hợp|bảng|danh sách|gửi)(?![\p{L}\p{N}])/u.test(t);
  return verb && amount && !other;
}

/** the question (R-ASK-SUGGEST: option 1 = suggestion, 0 = stop, ≤ 4 options) — written by code */
export function formatQuestion(text: string): { text: string; options: string[] } {
  const s = suggestFormat(text);
  const rest = FORMATS.map((f) => f.value).filter((v) => v !== s).slice(0, 2);
  const options = [s, ...rest];
  return {
    options,
    text: `Để làm đúng, anh cho em biết file ra dạng gì ạ? 1. em đề xuất: ${s}${s === "Excel" ? " (bảng số liệu)" : " (văn bản)"} · ${rest.map((v, k) => `${k + 2}. ${v}`).join(" · ")} · 0. thôi`,
  };
}

/** the owner's answer to the format question: a format, "stop", or null (not an answer) */
export function resolveFormatReply(text: string, options: readonly string[]): string | "stop" | null {
  const t = text.trim().toLowerCase();
  if (/^(?:0|thôi|huỷ|hủy|không|ko)\b/.test(t)) return "stop";
  if (/^(?:ok|oke|okie|ừ|ừm|được|đồng ý|vâng|dạ|1)(?:\s|[.!,]|$)/.test(t)) return options[0] ?? null;
  const n = /^([1-4])\b/.exec(t);
  if (n) return options[Number(n[1]) - 1] ?? null;
  if (t.split(/\s+/).length <= 6) return formatSaid(t);
  return null;
}

// ── the open question of a chat (in memory, 15 min — R-ASK-SUGGEST AS-4) ──────────────────────────────────────────────────
export const SLOT_ASK_TTL_MS = 15 * 60_000;
/** [2026-10-23 09:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR2 (D127-19 ②, doc 61) — `kind` "switch": a NEW multi-step request arrived while a job runs ⇒ ask "tiếp tục việc cũ hay làm việc mới" first (was: replace at once, D125-12) */
export type SlotAsk = { text: string; recent: string[]; tasks: { goal: string; group: string }[]; options: string[]; round: number; at: number; kind?: "format" | "switch"; jobId?: string; goal?: string };
export const SWITCH_OPTIONS = ["Tiếp tục việc đang làm", "Dừng việc đang làm, làm việc mới"] as const;
/** the owner's answer to the switch question: keep · switch · stop · null (not an answer — the words are a new message) */
export function resolveSwitchReply(text: string): "keep" | "switch" | "stop" | null {
  const t = text.trim().toLowerCase();
  if (/^(?:0|thôi|huỷ|hủy|không|ko)\b/.test(t)) return "stop";
  if (/^(?:ok|oke|okie|ừ|ừm|được|đồng ý|vâng|dạ|1)(?:\s|[.!,]|$)/.test(t) || /tiếp tục|việc cũ|việc đang làm|làm tiếp/.test(t)) return "keep";
  if (/^2(?:\s|[.!,]|$)/.test(t) || /việc mới|dừng việc|bỏ việc|thay việc/.test(t)) return "switch";
  return null;
}
/** the question when a second multi-step request arrives (R-ASK-SUGGEST: 1 = keep the running job) */
export function switchQuestion(goal: string): string {
  return `Em đang làm việc «${goal.slice(0, 80)}» cho anh. Việc anh vừa nhắn là việc khác — anh muốn thế nào ạ? 1. ${SWITCH_OPTIONS[0]} (em đề xuất; việc mới anh nhắn lại khi xong) · 2. ${SWITCH_OPTIONS[1]} · 0. thôi, không làm việc mới`;
}
const asks = new Map<string, SlotAsk>();

export function rememberSlotAsk(key: string, a: Omit<SlotAsk, "at">, now = Date.now()): void {
  if (asks.size > 2000) asks.clear();
  asks.set(key, { ...a, at: now });
}
export function peekSlotAsk(key: string, now = Date.now()): SlotAsk | undefined {
  const a = asks.get(key);
  if (a && now - a.at > SLOT_ASK_TTL_MS) {
    asks.delete(key);
    return undefined;
  }
  return a;
}
export function takeSlotAsk(key: string): void {
  asks.delete(key);
}
export function clearSlotAsks(): void {
  asks.clear();
}

const KINDS: readonly string[] = ["chat", "single", "multi", "status", "answer", "note"];
const DECISIONS: readonly string[] = ["open_quest", "chat", "single_tool", "status", "answer_gate", "note_running", "ask_slots", "cell_flow", "continue_single"];
/** what is wrong with a stored record (fixture + trace checks): unknown kind / decision, the words stored, a phone-like run */
export function jobRequestProblems(r: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (r.contract !== JOB_REQUEST_CONTRACT && r.contract !== JOB_REQUEST_CONTRACT_V11) out.push("contract");
  if ((r.contract === JOB_REQUEST_CONTRACT_V11) !== ("continues" in r)) out.push("continues_contract_mismatch"); // 1.1 ⇔ continues
  if (r.decision === "continue_single" && !("continues" in r)) out.push("continue_without_job");
  if (!KINDS.includes(String(r.kind))) out.push("kind");
  if (!DECISIONS.includes(String(r.decision))) out.push("decision");
  if ("text" in r || "loi_goc" in r) out.push("no_words");
  if (/(?:\d[\s.-]?){9,}/.test(JSON.stringify(r))) out.push("phone_like");
  return out;
}
