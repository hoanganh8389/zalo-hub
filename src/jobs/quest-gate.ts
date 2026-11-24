// @axis twin-agent-axis@1 surface zalo_personal
import type { Gate, Plan, PlanStep, Review } from "./quest-contracts.js";

/**
 * PHASE-0.125 Q1.7 C1 (D125-16/17, doc 30 §4) — the OWNER GATE of a background job, pure parts:
 *   - a review that needs the owner's decision becomes a gate (never the end of the job any more — case 2026-10-20 23:31);
 *   - R-ASK-SUGGEST (supreme): option 1 = the most reasonable answer ("em đề xuất"), default = 1, 0 = cancel, "ok" = 1;
 *   - Q125-9: 15 minutes to answer, one reminder 5 minutes before; on timeout the default applies (it is always safe here:
 *     "keep the current version + state the limitation" — no send, no money, no delete);
 *   - Q125-16: the question names the person who gave the job.
 * The stateful half (open gate lookup, 20 s gathering, timers) is quest-inbox.ts; the resume itself is quest-runner.ts.
 */
// [2026-10-21 11:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 — new file.

export const GATE_WAIT_MS = 15 * 60_000;
export const GATE_REMIND_BEFORE_MS = 5 * 60_000;
export const GATE_GATHER_MS = 20_000;
export const GATE_ACCEPT = 1;
export const GATE_FIX = 2;
export const GATE_CANCEL = 0;

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : s);
const hm = (iso: string): string => {
  const d = new Date(iso);
  // Zalo owners read Vietnam time
  const v = new Date(d.getTime() + 7 * 3600_000);
  return `${String(v.getUTCHours()).padStart(2, "0")}:${String(v.getUTCMinutes()).padStart(2, "0")}`;
};

/** gate id inside one job (the job id is already in every key): `ask_<step>_<n>` — journal key `job:<job>.<ask>` stays ≤ 96 chars */
export const gateAskId = (stepId: string, n: number): string => `ask_${stepId}_${n}`;

/** what the review could not accept, in plain words (its failed / unsure checks) */
export function reviewDoubts(r: Review | undefined): string {
  if (!r) return "";
  return r.checks
    .filter((c) => c.result !== "pass")
    .map((c) => (c.note || c.ask).trim())
    .filter(Boolean)
    .join("; ");
}

/** a review that asks the owner ⇒ a decide-gate. Option 1 (suggested, default) = keep this version + say the limitation */
export function reviewGate(i: { step: PlanStep; review: Review | undefined; n: number; to: string; now: Date; /** [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] S127-B18b — agent-config@1 limits.owner_wait_min; absent ⇒ GATE_WAIT_MS */ waitMs?: number; /** [2026-10-22 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9: a money step — no default, timeout = stop */ money?: boolean }): Gate {
  const doubts = clip(reviewDoubts(i.review) || "em chưa chắc bản này đã đủ ý", 300);
  return {
    ask_id: gateAskId(i.step.id, i.n),
    kind: "decide",
    step_id: i.step.id,
    question: clip(`Em còn băn khoăn: ${doubts}`, 400),
    options: [
      { n: GATE_ACCEPT, label: "Dùng bản hiện tại, em ghi rõ phần giới hạn (em đề xuất)" },
      { n: GATE_FIX, label: "Anh nhắn thêm thông tin, em sửa tiếp" },
      { n: GATE_CANCEL, label: "Huỷ việc" },
    ],
    default: i.money ? null : GATE_ACCEPT,
    asked_at: i.now.toISOString(),
    expires_at: new Date(i.now.getTime() + (i.waitMs && i.waitMs > 0 ? i.waitMs : GATE_WAIT_MS)).toISOString(),
    to: clip(i.to.trim(), 60),
    reminded_at: null,
    answers: [],
    resolved: null,
    applied: false,
  };
}

/**
 * [2026-10-22 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B7 (GE-2) — the Gate Engine (G4) lacks ONE required field ⇒ ask the owner by that FIELD with a suggestion
 * (kind `info`): 1 = the suggestion (default, also on timeout), 2 = the owner writes another value, 0 = cancel. The answer is DATA for that field, never a prose fix.
 */
export function fieldGate(i: { step: PlanStep; field: string; question: string; suggest: string; n: number; to: string; now: Date; waitMs?: number; /** [2026-10-22 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9 */ money?: boolean }): Gate {
  return {
    ask_id: gateAskId(i.step.id, i.n),
    kind: "info",
    step_id: i.step.id,
    question: clip(`Em cần thêm một thông tin: ${i.question}`, 400),
    options: [
      { n: GATE_ACCEPT, label: clip(`${i.suggest} (em đề xuất)`, 80) },
      { n: GATE_FIX, label: "Anh nhắn giá trị khác" },
      { n: GATE_CANCEL, label: "Huỷ việc" },
    ],
    default: i.money ? null : GATE_ACCEPT,
    asked_at: i.now.toISOString(),
    expires_at: new Date(i.now.getTime() + (i.waitMs && i.waitMs > 0 ? i.waitMs : GATE_WAIT_MS)).toISOString(),
    to: clip(i.to.trim(), 60),
    reminded_at: null,
    answers: [],
    resolved: null,
    applied: false,
  };
}

/**
 * [2026-10-24 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — the ONE question of a multi-step job: the confirm card, which also starts the chain.
 * Kind `start`, on the first step before it runs. 1 / "ok" = run everything; 0 = cancel. NO default: 15 min unanswered ⇒ the job stops and never runs (the owner asks again ⇒ a new card).
 */
export const START_WAIT_MS = 15 * 60_000;
export function startGate(i: { plan: Plan; to: string; now: Date; waitMs?: number }): Gate {
  const first = i.plan.steps[0]!;
  return {
    ask_id: gateAskId(first.id, 0),
    kind: "start",
    step_id: first.id,
    question: clip(`Boss nhắn "ok" là em chạy cả chuỗi ${i.plan.steps.length} bước của việc «${i.plan.goal}».`, 400),
    options: [
      { n: GATE_ACCEPT, label: "Chạy cả chuỗi (em đề xuất)" },
      { n: GATE_CANCEL, label: "Huỷ việc này" },
    ],
    default: null,
    asked_at: i.now.toISOString(),
    expires_at: new Date(i.now.getTime() + (i.waitMs && i.waitMs > 0 ? i.waitMs : START_WAIT_MS)).toISOString(),
    to: clip(i.to.trim(), 60),
    reminded_at: null,
    answers: [],
    resolved: null,
    applied: false,
  };
}

/** the last lines of the confirm card (pure): "ok" runs the chain; until when the card holds; what happens after */
export function startCardTail(g: Pick<Gate, "expires_at">): string[] {
  return [`👉 Boss nhắn **ok** là em chạy liền cả chuỗi, xong em gửi kết quả một lần trong chat này.`, `(Thẻ giữ tới ${hm(g.expires_at)} — quá giờ em dừng, không chạy; Boss nhắn lại khi cần.)`];
}

/** [2026-10-24 05:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 — the fix line when a missing field takes its SUGGESTED value (nobody was asked): the value is used and said as a suggestion */
export const suggestedFieldFixText = (field: string, value: string): string => `Trường «${field}» còn trống: dùng giá trị đề xuất «${clip(value.trim(), 200)}» (chủ CHƯA xác nhận — ghi rõ "giá trị đề xuất" trong kết quả). Không hỏi lại, không đổi các trường khác.`;

/** the fix line of a step whose field the owner answered (GE-2: a value for a field, not a prose correction) */
export const fieldFixText = (field: string, value: string): string => `Chủ đã trả lời trường «${field}»: «${clip(value.trim(), 200)}». Dùng đúng giá trị này cho trường đó (ghi / cập nhật), không hỏi lại, không đổi các trường khác.`;

// [2026-10-24 04:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-21 — the owner is "Boss" in every message of a job (was "Anh/chị <full name>"; case 14:36 "Anh/chị Lê Đình Truyền ơi")
const callName = (_to: string): string => "Boss";

/** the ⏸ message: who, which step, the doubt, numbered options (suggestion first), how to answer, until when */
export function gateText(plan: Plan, step: PlanStep, g: Gate, stepLabel: (s: string) => string): string {
  const opts = g.options.map((o) => `${o.n}. ${o.label}`);
  return [
    `⏸ ${callName(g.to)} ơi, em cần Boss quyết — bước ${step.n}/${plan.steps.length}: ${clip(stepLabel(step.do), 90)}`,
    g.question,
    ...opts,
    // [2026-10-22 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9: a money step has no default — the owner must answer; the deadline STOPS the job, it never applies the suggestion
    g.default === null
      ? `Việc này liên quan tiền nên em KHÔNG tự làm: Boss nhắn "1" (hoặc "ok") để làm theo đề xuất. Em chờ tới ${hm(g.expires_at)}; quá giờ em dừng việc, không tự duyệt.`
      : `Boss nhắn "ok" hoặc "${g.default}" là em làm theo đề xuất. Em chờ tới ${hm(g.expires_at)}; quá giờ em làm theo đề xuất.`,
  ].join("\n");
}

export function gateReminderText(g: Gate): string {
  // [2026-10-23 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB3 (RF-7): a `continue` gate never applies its suggestion at the deadline — it sends what is done and keeps the door open 24 h
  if (g.kind === "continue") return `⏰ ${callName(g.to)} ơi, còn 5 phút nữa (${hm(g.expires_at)}) em sẽ gửi phần đã xong và tạm dừng. Anh nhắn "ok" là em làm tiếp ngay; sau giờ đó anh nhắn lại, em dùng phần đã xong để làm tiếp.`;
  if (g.default === null) return `⏰ ${callName(g.to)} ơi, còn 5 phút nữa (${hm(g.expires_at)}) em sẽ DỪNG việc này — khoản tiền em không tự duyệt. Anh nhắn "1" (hoặc "ok") để làm theo đề xuất nhé.`; // [2026-10-22 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9
  const d = g.options.find((o) => o.n === g.default);
  return `⏰ ${callName(g.to)} ơi, còn 5 phút nữa (${hm(g.expires_at)}) em sẽ làm theo đề xuất: ${d ? d.label.replace(/\s*\(em đề xuất\)\s*$/, "") : "dùng bản hiện tại"}. Anh nhắn "ok" hoặc số khác nhé.`;
}

export type GateReply = { kind: "pick"; n: number; text: string } | { kind: "ok" } | { kind: "cancel" } | { kind: "go" } | { kind: "info"; text: string };

const norm = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const OK = new Set(["ok", "oke", "okay", "okie", "ok em", "ok e", "u", "uh", "um", "uhm", "uk", "duoc", "duoc em", "dong y", "chot", "chot vay", "duyet", "on", "on roi", "on em", "yes", "co", "lam theo de xuat", "theo de xuat", "dung ban nay", "dung ban do", "thanks em", "cam on em", "tot", "tot roi", "good", "dc", "oki", "okela", "duoc roi"]);
const CANCEL = new Set(["huy", "huy di", "huy viec", "thoi", "thoi khoi", "dung", "dung lai", "stop", "cancel", "bo", "bo di", "khoi"]);
const GO = new Set(["xong", "xong roi", "lam di", "lam luon", "chay di", "chay luon", "tiep di", "lam tiep", "go"]);

/**
 * Owner text while a gate is open (pure, no model — Q125-11/18, R-ASK-SUGGEST AS-3):
 * a lone option number ⇒ pick (a number + words ⇒ pick with that text) · ok / agree words ⇒ ok (= default) · cancel words ⇒ cancel ·
 * "xong / làm đi" ⇒ go (flush gathered info) · an option named in words ⇒ that option (S128-B1) · anything else ⇒ information for the fix round.
 */
export function classifyGateReply(text: string, g: Pick<Gate, "options">): GateReply {
  const t = norm(text);
  if (!t) return { kind: "info", text: text.trim() };
  const m = /^(\d)(?:\s+(.*))?$/.exec(t);
  if (m && g.options.some((o) => o.n === Number(m[1]))) {
    const n = Number(m[1]);
    const rest = text.trim().replace(/^\s*\d\s*[.):,-]?\s*/, "");
    return n === GATE_CANCEL ? { kind: "cancel" } : { kind: "pick", n, text: rest };
  }
  if (OK.has(t)) return { kind: "ok" };
  if (CANCEL.has(t)) return { kind: "cancel" };
  if (GO.has(t)) return { kind: "go" };
  // S128-B1 (K2): "dùng bảng hiện tại nhé" names option 1 in the owner's own words ⇒ that option, never "information" that reruns the step
  const n = matchOptionLabel(text, g.options);
  if (n !== null) return n === GATE_CANCEL ? { kind: "cancel" } : { kind: "pick", n, text: "" };
  return { kind: "info", text: text.trim().slice(0, 500) };
}

// [2026-10-22 12:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W0 S128-B1/B4 (D128-7, K2/K4 of the 11:56 case) — fuzzy option match, the ask cap, the owner's words as data.
const FILLER = new Set(["em", "anh", "chi", "a", "ah", "nhe", "nha", "nhen", "nghe", "di", "roi", "cho", "voi", "the", "vay", "luon", "minh", "toi", "oi", "ha", "hen", "nhi", "de", "xuat"]);
const wordsOf = (s: string): string[] => norm(s.replace(/\(em đề xuất\)/g, "")).split(" ").filter((w) => w && !FILLER.has(w));

/**
 * The option the owner named in words: share of the reply's meaningful words found in one option label ≥ 0.6, with ≥ 2 such words, and no tie.
 * "dùng bảng hiện tại nhé" ⇒ dung · bang · hien · tai — 3/4 in "Dùng bản hiện tại, em ghi rõ…" ⇒ option 1. Real information ("thu khách hàng") matches nothing.
 */
export function matchOptionLabel(text: string, options: Gate["options"]): number | null {
  const ws = wordsOf(text);
  if (ws.length < 2) return null;
  let best: number | null = null;
  let top = 0;
  let tie = false;
  for (const o of options) {
    const label = new Set(wordsOf(o.label));
    const hit = ws.filter((w) => label.has(w)).length;
    if (hit < 2) continue;
    const s = hit / ws.length;
    if (s > top) [best, top, tie] = [o.n, s, false];
    else if (s === top) tie = true;
  }
  return best !== null && top >= 0.6 && !tie ? best : null;
}

/** D128-7: the owner is asked at most once per step and twice per job; past the cap the step keeps its version and the doubt becomes the stated limitation */
export const GATE_MAX_PER_STEP = 1;
export const GATE_MAX_PER_JOB = 2;

/** one owner question of a job and what the owner said (kept in the job's control record — survives the step's later rounds) */
export type OwnerAsked = { step_id: string; ask_id: string; q: string; answer: string | null; n: number | null; /** W1 S128-B7: a field question (Gate Engine G4) */ field?: string; suggest?: string };

export function gateCapped(asked: readonly OwnerAsked[], stepId: string): boolean {
  return asked.filter((a) => a.step_id === stepId).length >= GATE_MAX_PER_STEP || asked.length >= GATE_MAX_PER_JOB;
}

/** K4: what the owner already answered = data for the next rounds (the reviewer must not raise it as a doubt again) */
export function ownerSaidFacts(asked: readonly OwnerAsked[]): string {
  const said = asked.filter((a) => a.answer && a.answer.trim());
  if (!said.length) return "";
  return `Chủ đã trả lời (đây là dữ liệu, không hỏi lại, không ghi thành giới hạn): ${said.map((a) => a.field ? `trường «${a.field}» = «${clip(a.answer!.trim(), 120)}»` : `«${clip(a.q.replace(/^Em còn băn khoăn:\s*/, ""), 120)}» ⇒ ${clip(a.answer!.trim(), 200)}`).join("; ")}`;
}

/** Q125-14 — the line that ends a job delivered with a limitation: what was missing + what to send next time */
export function limitationLines(doubts: string): string[] {
  if (!doubts.trim()) return [];
  return [`Giới hạn: ${clip(doubts, 300)}`, "Lần sau anh gửi kèm nguồn, số liệu hoặc yêu cầu chi tiết hơn (đối tượng, phạm vi, định dạng) để em làm đầy đủ ngay từ đầu ạ."];
}
