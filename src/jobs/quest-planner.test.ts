import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadExecutorRegistry } from "../executors/executor-registry.js";
import { acceptanceOf, questCatalog, stepTools } from "./quest-catalog.js";
import { planProblems } from "./quest-contracts.js";
import { buildPlan, planQuest } from "./quest-planner.js";
import { CUT_NOTE, REVIEW_READ_CHARS, buildReview, fitContent, runReview } from "./quest-review.js";

// [2026-10-20 03:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — the planner: the model proposes, CODE fills the rule-bound fields and refuses (D125-2)
const EX = loadExecutorRegistry().executors;
const ALL = new Set(EX.flatMap((e) => e.cell_tools));
const CAT = questCatalog(EX, ALL);
const lookup = (id: string) => {
  const e = CAT.find((x) => x.id === id);
  return e ? { group: e.group, risk: e.risk } : undefined;
};
const base = { plan_id: "pln_test_000001", tenant_ref: "t_4464", identity_ref: "a".repeat(64), origin: { surface: "zalo_1_1" as const, account_id: "100015", turn_id: "zh:1" }, created_at: "2026-10-20T03:05:00+07:00" };
const SW2 = { goal: "bài → ảnh → FB", steps: [{ id: "viet_bai", do: "Viết bài", executor: null, out: "bai_viet" }, { id: "tao_anh", do: "Tạo ảnh", executor: "media.image.create", in: ["bai_viet"], out: "anh", depends_on: ["viet_bai"] }, { id: "dang_fb", do: "Đăng FB", executor: "fb.post.create_photo", in: ["bai_viet", "anh"], depends_on: ["viet_bai", "tao_anh"] }], assemble: { do: "Trả link", deliver: "link" } };

describe("PHASE-0.125 Q1 — planner + catalog", () => {
  it("Q1-P1 the catalog keeps native-tool executors, R2 only through a Composio draft, never the approve tool, never job-spawning executors", () => {
    const ids = new Set(CAT.map((e) => e.id));
    assert.ok(ids.has("document.write.create") && ids.has("media.image.create") && ids.has("fb.post.create_photo") && ids.has("research.paper.search"));
    for (const no of ["harness.job.request", "deep_analysis.request", "zalo.message.send_other", "zalo.file.send"]) assert.equal(ids.has(no), false, no);
    assert.equal(CAT.some((e) => e.tools.includes("connected_apps_approve")), false);
  });
  it("Q1-P2 code fills risk / approval / product / review / acceptance from the registry — the model's JSON never decides them", () => {
    const r = buildPlan(JSON.stringify(SW2), { catalog: CAT, lookup, base, modelName: "m" });
    assert.deepEqual(r.problems, []);
    const [a, b, c] = r.plan!.steps;
    assert.deepEqual([a!.risk, a!.product?.kind, a!.review, a!.acceptance], ["R0", "text", true, ["review_pass"]]);
    assert.deepEqual([b!.risk, b!.product, b!.review, b!.acceptance], ["R1", { kind: "image", versioned: false }, true, ["journal_row", "review_pass"]]);
    assert.deepEqual([c!.risk, c!.approval, c!.review, c!.acceptance], ["R2", "owner", false, ["approval", "post_link", "journal_row"]]);
    assert.deepEqual(planProblems(r.plan!, lookup), []);
    assert.deepEqual(stepTools(c!, CAT), ["connected_apps_draft", "connected_apps_read"].filter((t) => stepTools(c!, CAT).includes(t)));
    assert.deepEqual(acceptanceOf({ risk: "R0", group: "notebook", product: undefined, review: false }), ["tool_receipt"]);
  });
  it("Q1-P3 an invented executor, a missing dependency or a non-JSON answer is refused with a code", () => {
    assert.deepEqual(buildPlan(JSON.stringify({ ...SW2, steps: [{ id: "x", do: "y", executor: "magic.do.all" }] }), { catalog: CAT, lookup, base, modelName: "m" }).problems, ["x:executor_unknown"]);
    const noDep = { ...SW2, steps: SW2.steps.map((s) => (s.id === "tao_anh" ? { ...s, depends_on: [] } : s)) };
    assert.ok(buildPlan(JSON.stringify(noDep), { catalog: CAT, lookup, base, modelName: "m" }).problems.includes("tao_anh:input_not_from_dependency"));
    assert.deepEqual(buildPlan("xin lỗi, em không lập được", { catalog: CAT, lookup, base, modelName: "m" }).problems, ["not_json"]);
    assert.equal(buildPlan(JSON.stringify({ ...SW2, steps: [{ id: "a", do: "b", executor: "null" }, SW2.steps[1]] }), { catalog: CAT, lookup, base, modelName: "m" }).plan?.steps[0]?.agent.executor, undefined);
  });
  it("Q1-P4 one repair round: the model gets the exact problem codes; still wrong ⇒ null (the normal turn runs)", async () => {
    const asked: string[] = [];
    const bad = JSON.stringify({ ...SW2, steps: SW2.steps.map((s) => (s.id === "tao_anh" ? { ...s, depends_on: [] } : s)) });
    const fixed = await planQuest({ text: "t", recent: [], tasks: [], catalog: CAT, lookup, base, modelName: "m", llm: async (_s, u) => (asked.push(u), asked.length === 1 ? bad : JSON.stringify(SW2)) });
    assert.equal(fixed?.steps.length, 3);
    assert.match(asked[1]!, /BỊ MÃ TỪ CHỐI VÌ: tao_anh:input_not_from_dependency/);
    // rounds:1 (a guess from the ranking judged by the planner): one call, no repair round
    const once: string[] = [];
    assert.equal(await planQuest({ text: "t", recent: [], tasks: [], catalog: CAT, lookup, base, modelName: "m", rounds: 1, llm: async (_s, u) => (once.push(u), bad) }), null);
    assert.equal(once.length, 1);
    const never = await planQuest({ text: "t", recent: [], tasks: [], catalog: CAT, lookup, base, modelName: "m", llm: async () => bad });
    assert.equal(never, null);
  });
  // ca thật 2026-10-20: báo cáo dài bị cắt ở 6000 ký tự, người soát thấy "tê…" và kết luận "văn bản dừng giữa câu" ⇒ bắt sửa, rồi hỏi chủ
  it("Q1-P5 the reviewer reads up to ${REVIEW_READ_CHARS} chars, a longer text is cut AND said so; code-verified facts reach the prompt", async () => {
    assert.equal(fitContent("a".repeat(6001)).length, 6001, "a 6 000-char report is read whole");
    const long = fitContent("b".repeat(REVIEW_READ_CHARS + 50));
    assert.ok(long.endsWith(CUT_NOTE) && long.length === REVIEW_READ_CHARS + CUT_NOTE.length);
    let seen = "";
    const r = await runReview({ jobId: "job_abcdefghij12", stepId: "viet_word", round: 1, goal: "g", task: "t", artifactRef: "fv:fv_000000000001:v2", version: 2, content: "nội dung đủ", facts: "Tệp «a v2.docx» bản v2 đã được tạo và gửi cho chủ.", modelName: "m", now: () => new Date(), call: async (sys, user) => ((seen = sys + " " + user), JSON.stringify({ checks: [{ id: "dung_viec", ask: "Đúng việc?", result: "pass", note: "" }], verdict: "pass", fix: null })) });
    assert.equal(r.verdict, "pass");
    assert.match(seen, /MÃ ĐÃ KIỂM: Tệp «a v2.docx» bản v2 đã được tạo và gửi cho chủ/);
    assert.match(seen, /KHÔNG nghi ngờ, KHÔNG đặt câu hỏi về tệp đính kèm/);
    assert.match(seen, /ĐÃ CẮT BỚT/);
    // PHASE-0.127 S127-B13 @scoreboard:review_fail_closed — an unreadable reviewer answer is `unsure` (review@1.1.0), never a pass
    const bad = buildReview("không phải json", { jobId: "job_abcdefghij12", stepId: "viet_word", round: 1, goal: "g", task: "t", artifactRef: null, version: null, content: "x", modelName: "m", now: () => new Date() });
    assert.equal(bad.verdict, "unsure");
    assert.equal(bad.contract, "review@1.1.0");
    assert.deepEqual(bad.fixes, []);
    for (const raw of [null, "{}", '{"checks":[]}', "xin lỗi"]) assert.equal(buildReview(raw, { jobId: "job_abcdefghij12", stepId: "viet_word", round: 1, goal: "g", task: "t", artifactRef: null, version: null, content: "x", modelName: "m", now: () => new Date() }).verdict, "unsure", String(raw));
  });
});
