/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB2 / FB3 / FB4 (D127-18, R-FALLBACK-CONTINUITY, doc 59) — new file. PURE: no DB, no model.
//
// A multi-step job broke at step N (tech error, budget, deadline…). Instead of ending the job, the cell builds ONE record — continuation@1 — and asks ONE
// question with a suggested option (R-ASK-SUGGEST): "1. em làm tiếp ngay bằng <tool>" / "2. làm thành việc mới" / "0. thôi". "ok" ⇒ the broken step runs as a
// NORMAL chat turn (continue_single) with the <viec_truoc> tag (what is done, what is next) and the tool pinned; its result settles the step and the DAG goes on.
// The money step (money_needs_owner) never comes here — RF-8.

import { CONTINUATION_CONTRACT, CONTINUATION_OPEN_MS, QUEST_HANDOFF_MAX, type Continuation, type Gate, type Plan, type PlanStep, type StepOutput } from "./quest-contracts.js";
import { GATE_ACCEPT, GATE_CANCEL, GATE_FIX, GATE_WAIT_MS, gateAskId, type GateReply } from "./quest-gate.js";
import { GROUP_DEFAULT } from "./quest-replan.js";
import { stepSayOf } from "./step-output-v2.js";

export const CONTINUE_NEW_JOB = GATE_FIX; // option 2
type Code = Continuation["code"];
type Reason = Continuation["reason"];

/** why a code is what it is, for the owner (short, no jargon) */
const CODE_SAY: Record<Code, string> = {
  budget_exceeded: "hết ngân sách token của việc",
  deadline: "việc chạy quá giờ",
  step_failed: "bước không ra kết quả",
  step_error: "bước gặp lỗi",
  rate_limited: "nhà cung cấp báo quá tải",
  runner_stuck: "việc bị kẹt",
  context_insufficient: "em thiếu dữ liệu đầu vào cho bước này",
  llm_error: "model lỗi",
  tenant_circuit_open: "model của số đang tạm ngắt",
  field_missing: "còn một ô chưa có",
  money_needs_owner: "liên quan tiền, cần Boss duyệt",
};

/**
 * [2026-10-24 05:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-17 (R-FAIL-FRIENDLY) — a broken step is NOT retried by itself; option 1 of the one question is a fix by
 * ANOTHER road: a step that used a tool ⇒ "em trả lời trực tiếp trong chat" (the model writes it from what is done); a tool-less step ⇒ the group's finder tool. Pure.
 */
export function otherRoadOf(step: Pick<PlanStep, "agent" | "n">): { label: string; tool_hint: string } {
  const tool = step.agent.executor ?? null;
  // [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] short labels: the option is ≤ 80 chars and must keep its "(em đề xuất)" (R-ASK-SUGGEST); the step number is in the card already
  if (tool) return { label: `Cách khác: em soạn thẳng trong chat, không qua ${tool}`, tool_hint: "chat" };
  const finder = GROUP_DEFAULT[step.agent.group] ?? null;
  return finder ? { label: `Cách khác: dùng công cụ ${finder}`, tool_hint: finder } : { label: "Cách khác: em soạn thẳng trong chat", tool_hint: "chat" };
}

export function reasonOfCode(code: Code): Reason {
  if (code === "money_needs_owner") return "permission";
  if (code === "field_missing" || code === "context_insufficient") return "ask_needed";
  return "tech";
}

/** the tool the broken step would use: its executor, else the group's default finder, else null (a pure "compose" step: no tool, the model writes) */
export function toolHintOf(step: Pick<PlanStep, "agent">): string | null {
  return step.agent.executor ?? GROUP_DEFAULT[step.agent.group] ?? null;
}

export type StepRowLite = { step_id: string; status: string; output: StepOutput | null };

const mask = (s: string) => s.replace(/(?:\+?84|0)(?:[\s.-]?\d){8,10}/g, "***").replace(/\s+/g, " ").trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** the step's text with internal result keys said in words (same rule as the runner's plainStepText; kept here so this file stays pure) */
export function plainDo(plan: Plan, text: string): string {
  let t = text;
  for (const k of plan.steps.flatMap((x) => (x.out && /[_0-9]/.test(x.out) ? [x.out] : []))) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${k.replace(/[^a-z0-9_]/g, "")}(?![\\p{L}\\p{N}_])`, "gu"), "kết quả bước trước");
  return t.replace(/\b[a-z]+(?:_[a-z0-9]+)+\b/g, "kết quả bước trước");
}

/**
 * pure: the continuation of a job broken at `step` with `code`. `rows` = the job's step rows with their latest output (checkpoint). `field` only for
 * ask_needed (the Gate Engine's G4 question). Options follow RF-3; a tech break names the tool.
 */
export function continuationOf(i: { plan: Plan; jobId: string; step: PlanStep; code: Code; rows: readonly StepRowLite[]; now: Date; field?: { name: string; suggest: string } | null }): Continuation {
  const { plan, step } = i;
  const reason = reasonOfCode(i.code);
  const byId = new Map(i.rows.map((r) => [r.step_id, r]));
  const done = plan.steps
    .filter((s) => byId.get(s.id)?.status === "completed_verified")
    .map((s) => {
      const o = byId.get(s.id)!.output;
      const say = o ? stepSayOf(o) : "";
      return { step_id: s.id, n: s.n, say: say || `Bước ${s.n} đã xong: ${clip(mask(plainDo(plan, s.do)), 200)}`, artifact_ref: o?.artifact_ref ?? null };
    });
  const rest = plan.steps.filter((s) => s.id !== step.id && !["completed_verified", "skipped"].includes(byId.get(s.id)?.status ?? "") && s.n > step.n);
  const pend = (s: PlanStep) => ({ step_id: s.id, n: s.n, goal: clip(mask(plainDo(plan, s.do)), 200), group: s.agent.group, executor: s.agent.executor ?? null, tool_hint: toolHintOf(s) });
  const pending = [pend(step), ...rest.map(pend)];
  const tool = toolHintOf(step);
  const doText = clip(mask(plainDo(plan, step.do)), 90);
  const why = CODE_SAY[i.code];
  let text: string;
  let options: Continuation["question"]["options"];
  if (reason === "permission") {
    text = clip(`Bước ${step.n}/${plan.steps.length} — ${doText}: ${why}. Boss duyệt thì em làm; không thì em dừng và gửi phần đã xong.`, 400);
    options = [{ n: GATE_ACCEPT, label: "Duyệt, em làm bước này (em đề xuất)", tool_hint: tool, default: true }, { n: GATE_CANCEL, label: "Thôi, gửi phần đã xong", tool_hint: null, default: false }];
  } else if (reason === "ask_needed") {
    // [2026-10-23 09:01 AM Johnny Chu - Chu Hoàng Anh] D127-19 ③.1 (doc 61): missing input ⇒ the suggestion is "take it from the recent conversation" (the continue turn has the last 20 messages); a G4 field with a suggested value keeps that value
    const f = i.field ?? { name: "thông tin còn thiếu", suggest: "" };
    text = clip(f.suggest ? `Bước ${step.n}/${plan.steps.length} — ${doText}: ${why} (${f.name}). Boss cho em ${f.name} là em làm tiếp ngay${tool ? ` bằng ${tool}` : ""}.` : `Bước ${step.n}/${plan.steps.length} — ${doText}: ${why} (${f.name}). Em có thể lấy từ những gì Boss đã nhắn gần đây rồi làm tiếp — Boss muốn vậy không ạ?`, 400);
    options = [
      { n: GATE_ACCEPT, label: clip(f.suggest ? `${f.suggest} (em đề xuất)` : `Em lấy từ hội thoại gần đây rồi làm tiếp (em đề xuất)`, 80), tool_hint: tool ?? "chat", default: true },
      { n: CONTINUE_NEW_JOB, label: f.suggest ? "Boss nhắn giá trị khác / việc khác" : "Boss nhắn thêm thông tin / việc khác", tool_hint: null, default: false },
      { n: GATE_CANCEL, label: "Thôi, gửi phần đã xong", tool_hint: null, default: false },
    ];
  } else if (i.code === "budget_exceeded") {
    // D127-19 ③.2: over the token limit ⇒ ask whether to make a SMALLER result and redo the step as a chat turn
    text = clip(`Bước ${step.n}/${plan.steps.length} — ${doText}: ${why}. Boss muốn em thu gọn kết quả (ít mục hơn, ngắn hơn) rồi làm tiếp ngay không ạ?`, 400);
    options = [
      { n: GATE_ACCEPT, label: clip(tool ? `Thu gọn kết quả, em làm tiếp ngay bằng ${tool} (em đề xuất)` : "Thu gọn kết quả, em làm tiếp ngay (em đề xuất)", 80), tool_hint: tool ?? "chat", default: true },
      { n: CONTINUE_NEW_JOB, label: "Để em làm thành việc mới (đủ như cũ)", tool_hint: null, default: false },
      { n: GATE_CANCEL, label: "Thôi, gửi phần đã xong", tool_hint: null, default: false },
    ];
  } else {
    // D128-17 (R-FAIL-FRIENDLY): option 1 = a fix by ANOTHER road (never the same tool again by itself)
    const road = otherRoadOf(step);
    text = clip(`Bước ${step.n}/${plan.steps.length} — ${doText}: em gặp trục trặc kỹ thuật (${why}) nên chưa làm trọn được bước này. Boss muốn em làm tiếp thế nào ạ?`, 400);
    options = [
      { n: GATE_ACCEPT, label: `${clip(road.label, 66)} (em đề xuất)`, tool_hint: road.tool_hint, default: true },
      { n: CONTINUE_NEW_JOB, label: "Để em làm thành việc mới", tool_hint: null, default: false },
      { n: GATE_CANCEL, label: "Thôi, giữ phần đã xong", tool_hint: null, default: false },
    ];
  }
  return {
    contract: CONTINUATION_CONTRACT,
    job_id: i.jobId,
    step_id: step.id,
    n: step.n,
    reason,
    code: i.code,
    done,
    pending,
    question: { text, options },
    field: reason === "ask_needed" ? { name: clip(i.field?.name ?? "thông tin còn thiếu", 40), suggest: clip(i.field?.suggest ?? "", 80) } : null,
    opened_at: i.now.toISOString(),
    expires_at: new Date(i.now.getTime() + GATE_WAIT_MS + CONTINUATION_OPEN_MS).toISOString(),
    resolved: null,
  };
}

/** the `continue` gate stored next to the continuation (the inbox, timers and the Map read gates; the 15-minute wait is the gate's, the 24 h is the continuation's) */
export function continuationGate(c: Continuation, i: { to: string; now: Date; waitMs?: number }): Gate {
  return {
    ask_id: gateAskId(c.step_id, c.n),
    kind: "continue",
    step_id: c.step_id,
    question: c.question.text,
    options: c.question.options.map((o) => ({ n: o.n, label: o.label })),
    default: c.reason === "permission" ? null : GATE_ACCEPT,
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
 * [2026-10-24 05:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-17 (R-FAIL-FRIENDLY) — the FALLBACK RESULT of a broken job, Markdown, friendly, the cell's limits said plainly:
 * what is done (with its products), what the broken step still worked out (`partial`, not checked by a tool), why it stopped in plain words, then ONE question —
 * option 1 = the suggested fix by another road. No deadline, no reminder: the question stays answerable 24 h (RF-7), "ok" / "1" takes option 1. Pure.
 */
export function continuationText(plan: Plan, c: Continuation, g: Gate, partial = ""): string {
  const doneLines = c.done.slice(-4).map((d) => `✔ Bước ${d.n}: ${d.say}${d.artifact_ref ? ` [${d.artifact_ref.replace(/^[a-z]+:/, "")}]` : ""}`);
  const broken = c.pending[0];
  const guess = partial.replace(/\s+/g, " ").trim();
  const lines = [
    `◐ **Việc «${clip(plan.goal, 80)}»** — em làm được ${c.done.length}/${plan.steps.length} bước; bước ${c.n} gặp trục trặc nên em dừng ở đây, chưa chạy tiếp.`,
    "",
    "**Kết quả em có được:**",
    ...(doneLines.length ? doneLines : ["(Chưa có bước nào xong để gửi.)"]),
    ...(guess ? ["", `**Phần em suy luận được ở bước ${c.n}** (chưa kiểm bằng công cụ, Boss xem lại giúp em):`, clip(guess, 700)] : []),
    "",
    `**Vì sao dừng:** bước ${c.n}${broken ? ` (${clip(broken.goal, 140)})` : ""} — ${CODE_SAY[c.code]}. ${LIMIT_SAY[c.reason]}`,
    "",
    "**Làm tiếp thế nào ạ?**",
    ...c.question.options.map((o) => `${o.n}. ${o.label}`),
    g.default === null ? `Boss nhắn **"1"** (hoặc "ok") để em làm. Câu này em giữ trong 24 giờ.` : `Boss nhắn **ok** (hoặc "1") là em làm theo cách 1. Câu này em giữ trong 24 giờ.`,
  ];
  return lines.join("\n");
}

/** R-FAIL-FRIENDLY: the cell's limit, said so the person understands why it stopped instead of guessing on */
const LIMIT_SAY: Record<Reason, string> = {
  tech: "Đây là giới hạn của em ở bước này — em không tự đổi cách làm khi chưa có ý Boss, để khỏi tốn thêm mà kết quả không chắc.",
  ask_needed: "Em thiếu dữ liệu để làm đúng nên dừng lại, không đoán thay Boss.",
  permission: "Bước này cần Boss duyệt, em không tự làm.",
};

/**
 * the `<viec_truoc>` tag of the continuation turn (R-PROMPT-CHAIN: data in tags, ≤ QUEST_HANDOFF_MAX chars): the job, what is done (one line + ref each),
 * the step to do now (+ tool), the owner's answer. The model sees facts, never the broken job's internals.
 */
export function viecTruocTag(c: Continuation, answer: string, goal: string): string {
  const esc = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›");
  const next = c.pending[0]!;
  const total = Math.max(c.n, ...c.pending.map((p) => p.n), ...c.done.map((d) => d.n));
  const lines = [
    `<viec_truoc muc_tieu="${esc(clip(mask(goal), 120))}" buoc="${c.n}/${total}" ly_do="${c.code}">`,
    ...c.done.map((d) => `<da_xong buoc="${d.n}"${d.artifact_ref ? ` ref="${esc(d.artifact_ref)}"` : ""}>${esc(d.say)}</da_xong>`),
    `<can_lam_ngay buoc="${next.n}"${next.tool_hint ? ` tool="${esc(next.tool_hint)}"` : ""}>${esc(next.goal)}</can_lam_ngay>`,
    ...c.pending.slice(1, 4).map((p) => `<con_lai buoc="${p.n}">${esc(p.goal)}</con_lai>`),
    answer.trim() ? `<chu_tra_loi>${esc(clip(mask(answer), 300))}</chu_tra_loi>` : "",
    "</viec_truoc>",
  ].filter(Boolean);
  let out = lines.join("\n");
  while (out.length > QUEST_HANDOFF_MAX && lines.length > 3) {
    lines.splice(lines.length - 2, 1); // drop the last detail line before the closing tag
    out = lines.join("\n");
  }
  return out.length > QUEST_HANDOFF_MAX ? `${out.slice(0, QUEST_HANDOFF_MAX - 15)}…\n</viec_truoc>` : out;
}

/** the system line of the continuation turn: do THIS step now, with this tool, as a normal reply; the result belongs to the job */
export function continueSystemLine(c: Continuation): string {
  const next = c.pending[0]!;
  const gon = c.code === "budget_exceeded" ? " Chủ đã đồng ý THU GỌN: kết quả ngắn hơn, ít mục hơn bản dự định." : c.reason === "ask_needed" ? " Dữ liệu còn thiếu LẤY TỪ các tin gần đây của chủ trong hội thoại; không hỏi lại." : "";
  return `[CELL: lượt này LÀM TIẾP bước ${next.n} của việc nền đã gãy (xem <viec_truoc>): ${next.goal}.${next.tool_hint && next.tool_hint !== "chat" ? ` Dùng công cụ ${next.tool_hint}.` : ""}${gon} Không làm lại các bước đã xong; dùng đúng kết quả của chúng. Trả lời ngắn, nói rõ đã làm gì.]`;
}

export type ContinueChoice = { kind: "continue"; n: 1 } | { kind: "new_job" } | { kind: "stop" } | { kind: "other"; text: string };
/** what the owner's reply to a `continue` gate means (the inbox's classifyGateReply already parsed numbers / ok / cancel) */
export function continueChoiceOf(rep: GateReply, c: Pick<Continuation, "reason">): ContinueChoice {
  if (rep.kind === "ok" || rep.kind === "go") return { kind: "continue", n: 1 };
  if (rep.kind === "cancel") return { kind: "stop" };
  if (rep.kind === "pick") {
    if (rep.n === GATE_ACCEPT) return { kind: "continue", n: 1 };
    if (rep.n === CONTINUE_NEW_JOB && c.reason !== "permission") return rep.text.trim() ? { kind: "other", text: rep.text } : { kind: "new_job" };
    return { kind: "stop" };
  }
  return { kind: "other", text: rep.text };
}

/** pure: a settled continuation (the owner chose, the clock ran out, or a new job took over) */
export function resolveContinuation(c: Continuation, r: { n: number | null; by: NonNullable<Continuation["resolved"]>["by"]; now: Date }): Continuation {
  return { ...c, resolved: { n: r.n, at: r.now.toISOString(), by: r.by } };
}

/** still answerable? (unresolved, or timed out but inside the 24 h window — RF-7) */
export function continuationOpen(c: Continuation, now: Date): boolean {
  if (c.resolved && c.resolved.by !== "timeout") return false;
  return now.getTime() < Date.parse(c.expires_at);
}
