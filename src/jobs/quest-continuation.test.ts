// [2026-10-23 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB1 / FB2 (D127-18, doc 59) — test: continuation@1 and step-output@2.1 `say` are pure and keep their rules.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { continuationProblems, continuationSchema, QUEST_HANDOFF_MAX, type Plan, type PlanStep, type StepOutput } from "./quest-contracts.js";
import { continuationGate, continuationOf, continuationOpen, continuationText, continueChoiceOf, continueSystemLine, reasonOfCode, resolveContinuation, toolHintOf, viecTruocTag } from "./quest-continuation.js";
import { classifyGateReply } from "./quest-gate.js";
import { stepOutputV2Problems, stepSayOf, toStepOutputV2 } from "./step-output-v2.js";

const step = (n: number, o: Partial<PlanStep> & { group: string; executor?: string; product?: PlanStep["product"] }): PlanStep =>
  ({ id: `s${n}`, n, do: o.do ?? `Bước ${n}`, agent: { group: o.group, ...(o.executor ? { executor: o.executor } : {}), purpose: "step", max_steps: 6, timeout_s: 180 }, in: [], out: o.out, depends_on: n > 1 ? [`s${n - 1}`] : [], risk: "R1", approval: "none", review: false, acceptance: [{ step: `s${n}`, need: "output_ok" }], ...(o.product ? { product: o.product } : {}) }) as unknown as PlanStep;
const plan = {
  goal: "Tổng hợp nghiên cứu dinh dưỡng gan ⇒ Word, gửi 0912345678",
  steps: [step(1, { group: "research", executor: "web.search.run", do: "Tìm nghiên cứu", out: "ket_qua_tim" }), step(2, { group: "document", do: "Bóc tách số liệu từ ket_qua_tim" }), step(3, { group: "document", executor: "document.word.make", do: "Viết file Word", product: { kind: "file", versioned: true } })],
} as unknown as Plan;
const out = (o: Partial<StepOutput>): StepOutput => ({ contract: "step-output@1.0.0", job_id: "job_aaaaaaaaaa01", step_id: "s1", attempt: 1, status: "ok", artifact_ref: null, artifact: null, evidence_ref: [], summary: "", out_key: null, error_code: null, usage: { tokens_in: 1, tokens_out: 1, ms: 1 }, at: "2026-10-22T16:00:00.000Z", ...o });
const NOW = new Date("2026-10-22T16:00:00.000Z");

describe("S127-FB1 step-output@2.1 say", () => {
  it("say = artifact title, else first sentence of the summary, masked; neither ⇒ step_silent", () => {
    assert.equal(stepSayOf(out({ artifact: { kind: "xlsx", title: "Bảng số liệu", version: 2 } as never })), "Đã làm: Bảng số liệu v2");
    assert.equal(stepSayOf(out({ summary: "Tìm được 6 bài, 4 từ who.int. Chi tiết: liên hệ 0912345678 để lấy." })), "Tìm được 6 bài, 4 từ who.int.");
    assert.equal(stepSayOf(out({})), "");
    const v = toStepOutputV2(out({ summary: "Xong." }), { n: 1, schemaId: null });
    assert.equal(v.contract, "step-output@2.1.0");
    assert.deepEqual(stepOutputV2Problems(v), []);
    const silent = toStepOutputV2(out({}), { n: 1, schemaId: null });
    assert.equal(silent.contract, "step-output@2.0.0");
    assert.deepEqual(stepOutputV2Problems(silent), ["step_silent"]);
    assert.deepEqual(stepOutputV2Problems({ ...v, contract: "step-output@2.0.0" }), ["say_contract_mismatch"]);
  });
});

describe("S127-OR1/OR2 — the orchestrator is named; a second request asks before replacing (D127-19)", () => {
  it("questAckText names the orchestrator and says the DAG in words: parallel roots, 'cần kết quả bước k'", async () => {
    const { questAckText } = await import("./quest-start.js");
    const s3 = step(3, { group: "document", executor: "document.word.make", do: "Viết Word", product: { kind: "file", versioned: true } });
    (s3 as { depends_on: string[] }).depends_on = ["s1", "s2"];
    const s2 = step(2, { group: "research", executor: "web.search.run", do: "Tìm nguồn B" });
    (s2 as { depends_on: string[] }).depends_on = [];
    const p = { ...plan, steps: [step(1, { group: "research", executor: "web.search.run", do: "Tìm nguồn A" }), s2, s3] } as unknown as Plan;
    const t = questAckText(p);
    assert.match(t, /em làm người điều phối: lập 3 bước, giao từng bước cho trợ lý con và kiểm kết quả/);
    // W6-13 (2026-10-24): Markdown — each step bold, the DAG words unchanged
    assert.match(t, /1\. \*\*Tìm nguồn A\*\* \(chạy song song\)\n2\. \*\*Tìm nguồn B\*\* \(chạy song song\)\n3\. \*\*Viết Word\*\* \(cần kết quả bước 1, 2\)/);
    assert.match(t, /^Dạ Boss, em nhận việc \*\*«/);
    // [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] D128-14/16 (R-ONE-ASK): one result at the end (no step-by-step reports); with the start gate the card asks ONCE
    assert.match(t, /xong cả chuỗi em gửi kết quả một lần trong chat này/);
    const card = questAckText(p, [], { expires_at: "2026-10-24T10:15:00.000Z" });
    assert.match(card, /Bản đồ việc \(xem trước từng bước\) em gửi link ngay sau tin này\.\n👉 Boss nhắn \*\*ok\*\* là em chạy liền cả chuỗi, xong em gửi kết quả một lần trong chat này\.\n\(Thẻ giữ tới \d\d:\d\d — quá giờ em dừng, không chạy; Boss nhắn lại khi cần\.\)$/);
  });
  it("switch question + reply reader: 1/ok/'tiếp tục' = keep · 2/'việc mới' = switch · 0/thôi = stop · a sentence = null", async () => {
    const { resolveSwitchReply, switchQuestion, SWITCH_OPTIONS } = await import("../agent/intake/job-request.js");
    assert.match(switchQuestion("Tổng hợp nghiên cứu"), /^Em đang làm việc «Tổng hợp nghiên cứu» cho anh\..*1\. Tiếp tục việc đang làm \(em đề xuất; việc mới anh nhắn lại khi xong\) · 2\. Dừng việc đang làm, làm việc mới · 0\. thôi/);
    assert.equal(SWITCH_OPTIONS.length, 2);
    for (const [t, want] of [["ok", "keep"], ["1", "keep"], ["tiếp tục việc cũ đi em", "keep"], ["2", "switch"], ["làm việc mới đi", "switch"], ["0", "stop"], ["thôi", "stop"], ["tìm cho anh giá omega-3 trên shopee", null]] as const) assert.equal(resolveSwitchReply(t), want, t);
  });
});

describe("S127-FB2 continuation@1", () => {
  const rows = [
    { step_id: "s1", status: "completed_verified", output: out({ summary: "Tìm được 6 bài, 4 từ who.int. Nguồn…" }) },
    { step_id: "s2", status: "completed_verified", output: out({ step_id: "s2", artifact_ref: "fv:TL-151", artifact: { kind: "xlsx", title: "Bảng số liệu gan" } as never }) },
    { step_id: "s3", status: "failed", output: null },
  ];
  it("tech break ⇒ done with say + refs, pending from the broken step, option 1 names the tool, 24 h window; schema + rules clean", () => {
    const c = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "budget_exceeded", rows, now: NOW });
    assert.ok(continuationSchema.safeParse(c).success, JSON.stringify(continuationSchema.safeParse(c)));
    assert.deepEqual(continuationProblems(c), []);
    assert.equal(c.reason, "tech");
    assert.deepEqual(c.done.map((d) => [d.n, d.say, d.artifact_ref]), [[1, "Tìm được 6 bài, 4 từ who.int.", null], [2, "Đã làm: Bảng số liệu gan", "fv:TL-151"]]);
    assert.deepEqual(c.pending.map((p) => [p.n, p.tool_hint]), [[3, "document.word.make"]]);
    assert.match(c.question.text, /hết ngân sách token của việc\. Boss muốn em thu gọn kết quả/); // D127-19 ③.2
    assert.deepEqual(c.question.options.map((o) => [o.n, o.default, o.tool_hint]), [[1, true, "document.word.make"], [2, false, null], [0, false, null]]);
    assert.match(c.question.options[0]!.label, /^Thu gọn kết quả, em làm tiếp ngay bằng document\.word\.make \(em đề xuất\)$/);
    assert.match(continueSystemLine(c), /THU GỌN/);
    const tech = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "step_failed", rows, now: NOW });
    // D128-17 (R-FAIL-FRIENDLY): option 1 is ANOTHER road — the tool is named as the one NOT used again; the label keeps "(em đề xuất)" within 80 chars
    assert.match(tech.question.text, /em gặp trục trặc kỹ thuật \(bước không ra kết quả\) nên chưa làm trọn được bước này\. Boss muốn em làm tiếp thế nào ạ\?$/);
    assert.match(tech.question.options[0]!.label, /^Cách khác: em soạn thẳng trong chat, không qua document\.word\.make \(em đề xuất\)$/);
    assert.deepEqual(tech.question.options.map((o) => [o.n, o.tool_hint]), [[1, "chat"], [2, null], [0, null]]);
    assert.ok(tech.question.options.every((o) => o.label.length <= 80));
    // D127-19 ③.1: missing input with no suggested value ⇒ "take it from the recent conversation"
    const ctx = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[1]!, code: "context_insufficient", rows: rows.slice(0, 1), now: NOW, field: { name: "kết quả của bước trước", suggest: "" } });
    assert.match(ctx.question.options[0]!.label, /^Em lấy từ hội thoại gần đây rồi làm tiếp \(em đề xuất\)$/);
    assert.match(continueSystemLine(ctx), /LẤY TỪ các tin gần đây/);
    assert.deepEqual(continuationProblems(ctx), []);
    assert.equal(Date.parse(c.expires_at) - NOW.getTime(), 15 * 60_000 + 24 * 3_600_000);
    assert.ok(!JSON.stringify(c).includes("0912345678"), "the goal's phone is masked");
  });
  it("a step without executor ⇒ the group's default finder; a compose step ⇒ 'chat'; break at step 1 ⇒ done empty, pending = all", () => {
    assert.equal(toolHintOf(plan.steps[1]!), "document.text.read");
    const c = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[0]!, code: "step_failed", rows: [{ step_id: "s1", status: "failed", output: null }], now: NOW });
    assert.deepEqual(c.done, []);
    assert.deepEqual(c.pending.map((p) => p.n), [1, 2, 3]);
    const compose = { ...plan, steps: [step(1, { group: "compose", do: "Viết lời chúc" })] } as unknown as Plan;
    const c2 = continuationOf({ plan: compose, jobId: "job_aaaaaaaaaa01", step: compose.steps[0]!, code: "llm_error", rows: [], now: NOW });
    assert.equal(c2.question.options[0]!.tool_hint, "chat");
    assert.deepEqual(continuationProblems(c2), []);
  });
  it("reasons: money ⇒ permission with 1/0 only and no default on the gate; context ⇒ ask_needed with a field", () => {
    assert.deepEqual(["budget_exceeded", "money_needs_owner", "context_insufficient"].map((k) => reasonOfCode(k as never)), ["tech", "permission", "ask_needed"]);
    const p = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "money_needs_owner", rows, now: NOW });
    assert.deepEqual(p.question.options.map((o) => o.n), [1, 0]);
    assert.deepEqual(continuationProblems(p), []);
    assert.equal(continuationGate(p, { to: "Hoàng Anh", now: NOW }).default, null);
    const a = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[1]!, code: "context_insufficient", rows: rows.slice(0, 1), now: NOW, field: { name: "cột cần lấy", suggest: "Tiêu đề, Năm, Link" } });
    assert.deepEqual(a.field, { name: "cột cần lấy", suggest: "Tiêu đề, Năm, Link" });
    assert.match(a.question.options[0]!.label, /^Tiêu đề, Năm, Link \(em đề xuất\)$/);
    assert.deepEqual(continuationProblems(a), []);
    assert.deepEqual(continuationProblems({ ...a, field: null }), ["ask_without_field"]);
  });
  it("gate + text: kind continue, default 1, options mirrored; the message shows done lines, options, the 24 h hint", () => {
    const c = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "deadline", rows, now: NOW });
    const g = continuationGate(c, { to: "Hoàng Anh", now: NOW, waitMs: 10 * 60_000 });
    assert.equal(g.kind, "continue");
    assert.equal(g.default, 1);
    assert.deepEqual(g.options.map((o) => o.n), [1, 2, 0]);
    assert.equal(Date.parse(g.expires_at) - NOW.getTime(), 10 * 60_000);
    const t = continuationText(plan, c, g);
    // [2026-10-24 05:20 PM Johnny Chu - Chu Hoàng Anh] D128-17 (R-FAIL-FRIENDLY): the fallback result in Markdown — done, why it stopped + the cell's limit, ONE question, no deadline but 24 h
    assert.match(t, /^◐ \*\*Việc «.*»\*\* — em làm được 2\/3 bước; bước 3 gặp trục trặc nên em dừng ở đây, chưa chạy tiếp\.\n\n\*\*Kết quả em có được:\*\*\n✔ Bước 1: Tìm được 6 bài.*\n✔ Bước 2: Đã làm: Bảng số liệu gan \[TL-151\]\n/);
    assert.match(t, /\n\*\*Vì sao dừng:\*\* bước 3 \(Viết file Word\) — việc chạy quá giờ\. Đây là giới hạn của em ở bước này/);
    assert.match(t, /\n\*\*Làm tiếp thế nào ạ\?\*\*\n1\. Cách khác: em soạn thẳng trong chat, không qua document\.word\.make \(em đề xuất\)\n2\. Để em làm thành việc mới\n0\. Thôi, giữ phần đã xong\n/);
    assert.match(t, /\nBoss nhắn \*\*ok\*\* \(hoặc "1"\) là em làm theo cách 1\. Câu này em giữ trong 24 giờ\.$/);
    assert.doesNotMatch(t, /suy luận được/, "no partial ⇒ no partial block");
    assert.match(continuationText(plan, c, g, "Mở đầu  và 2 mục\n đầu"), /\n\*\*Phần em suy luận được ở bước 3\*\* \(chưa kiểm bằng công cụ, Boss xem lại giúp em\):\nMở đầu và 2 mục đầu\n/);
  });
  it("<viec_truoc> tag: done + next (tool) + the owner's answer, ≤ QUEST_HANDOFF_MAX, angle brackets escaped; system line names the step and tool", () => {
    const c = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "step_failed", rows, now: NOW });
    const x = viecTruocTag(c, "ok, nhớ <in đậm> tiêu đề", plan.goal);
    assert.match(x, /^<viec_truoc muc_tieu=".*" buoc="3\/3" ly_do="step_failed">\n<da_xong buoc="1">Tìm được 6 bài, 4 từ who\.int\.<\/da_xong>\n<da_xong buoc="2" ref="fv:TL-151">Đã làm: Bảng số liệu gan<\/da_xong>\n<can_lam_ngay buoc="3" tool="document\.word\.make">Viết file Word<\/can_lam_ngay>\n<chu_tra_loi>ok, nhớ ‹in đậm› tiêu đề<\/chu_tra_loi>\n<\/viec_truoc>$/);
    const big = { ...c, done: Array.from({ length: 12 }, (_v, k) => ({ step_id: `s${k}`, n: k + 1, say: "x".repeat(290), artifact_ref: null })) };
    assert.ok(viecTruocTag(big, "", plan.goal).length <= QUEST_HANDOFF_MAX);
    assert.match(viecTruocTag(big, "", plan.goal), /<\/viec_truoc>$/);
    assert.ok(!x.includes("0912345678"), "the goal's phone is masked in the tag");
    assert.match(continueSystemLine(c), /LÀM TIẾP bước 3 .* Dùng công cụ document\.word\.make\./);
  });
  it("the owner's reply ⇒ choice: ok / 1 / 'làm tiếp' = continue; 2 = new job (words ⇒ other); 0 / thôi = stop; a sentence = other; permission never 'new job'", () => {
    const c = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "step_failed", rows, now: NOW });
    const g = continuationGate(c, { to: "A", now: NOW });
    const of = (t: string) => continueChoiceOf(classifyGateReply(t, g), c);
    assert.deepEqual(of("ok"), { kind: "continue", n: 1 });
    assert.deepEqual(of("1"), { kind: "continue", n: 1 });
    assert.deepEqual(of("làm tiếp"), { kind: "continue", n: 1 });
    assert.deepEqual(of("2"), { kind: "new_job" });
    assert.deepEqual(of("0"), { kind: "stop" });
    assert.deepEqual(of("thôi"), { kind: "stop" });
    assert.deepEqual(of("làm cho anh bảng so sánh giá omega-3 trên Shopee"), { kind: "other", text: "làm cho anh bảng so sánh giá omega-3 trên Shopee" });
    const p = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "money_needs_owner", rows, now: NOW });
    assert.deepEqual(continueChoiceOf({ kind: "pick", n: 2, text: "" }, p), { kind: "stop" });
  });
  it("resolved + open window: owner / superseded close it; a timeout keeps it open until expires_at", () => {
    const c = continuationOf({ plan, jobId: "job_aaaaaaaaaa01", step: plan.steps[2]!, code: "step_failed", rows, now: NOW });
    assert.equal(continuationOpen(c, NOW), true);
    assert.equal(continuationOpen(resolveContinuation(c, { n: 1, by: "owner", now: NOW }), NOW), false);
    assert.equal(continuationOpen(resolveContinuation(c, { n: null, by: "superseded", now: NOW }), NOW), false);
    const t = resolveContinuation(c, { n: 0, by: "timeout", now: NOW });
    assert.equal(continuationOpen(t, new Date(NOW.getTime() + 3_600_000)), true);
    assert.equal(continuationOpen(t, new Date(NOW.getTime() + 26 * 3_600_000)), false);
    assert.ok(continuationSchema.safeParse(t).success);
  });
});

describe("S127-OR7 sentenceEnd — one closing mark (owner test 19:44 saw '…….' and '..')", () => {
  it("keeps a cut-off …, else ends with a single full stop", async () => {
    const { sentenceEnd } = await import("./quest-runner.js");
    assert.equal(sentenceEnd("Bước 1/2 xong — Tách khoản thu…"), "Bước 1/2 xong — Tách khoản thu…");
    assert.equal(sentenceEnd("Bước 1/2 xong — Tách khoản thu….."), "Bước 1/2 xong — Tách khoản thu…");
    assert.equal(sentenceEnd("Bổ sung loại thu."), "Bổ sung loại thu.");
    assert.equal(sentenceEnd("Bổ sung loại thu.. "), "Bổ sung loại thu.");
    assert.equal(sentenceEnd("Bổ sung loại thu"), "Bổ sung loại thu.");
  });
});
