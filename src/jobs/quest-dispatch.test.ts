import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-23 11:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W1 DP-8 (R-DISPATCH, doc 70 §7 / doc 72 §5) — a direct step THROUGH THE REAL RUNNER with a fake tool call:
//   D1 a step whose parameters all have addresses runs as ONE runTool call (no step turn, no reviewer) and the job is verified
//   D2 the planner says "agent" but the addresses resolve ⇒ code lowers it to direct (D-2, planner_over_agent); a compose step stays agent (q2_tool)
//   D3 the direct call fails twice ⇒ the same step runs as an agent step (D-9: ⚡ → 🤖), the job still finishes
//   D4 DISPATCH=off ⇒ every step is an agent step (the way back to q46)
//   D5 no runTool dep ⇒ a direct step takes the agent road (older live wiring)

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let Rv: typeof import("./quest-review.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");
let Cat: typeof import("./quest-catalog.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef0d";
const T = 4482;
const ACC = "100052";
let thread = 4183920052000;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  Rv = await import("./quest-review.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
  Cat = await import("./quest-catalog.js");
});
after(async () => ctx.close());
afterEach(() => {
  delete process.env.DISPATCH;
});

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const KQ = (summary: string, data: unknown) => `${summary}\n<ket_qua>${JSON.stringify({ summary, data })}</ket_qua>`;
type Res = import("./quest-runner.js").StepRunResult;
const ok = (over: Partial<Res> = {}): Res => ({ ok: true, text: "Xong.", toolsOk: ["create_word_document"], toolsFailed: [], toolOutputs: ["kết quả công cụ"], files: [], usage: { tokens_in: 1, tokens_out: 1, ms: 1 }, ...over });
const word = (k: string) => ok({ text: KQ("Bản Word", { file: "tom-tat.docx", sections: ["Mở đầu"] }), files: [{ outputId: `co_${k.repeat(24)}`, mediaId: `cm_${k.repeat(24)}`, name: "tom-tat.docx", mime: DOCX, family: `fv_disp0000000${k}`, v: 1 }] });
const excel = (k: string): Res => ({ ok: true, text: "Đã tạo file khach.xlsx (3 dòng).", toolsOk: ["create_excel_file"], toolsFailed: [], toolOutputs: ["Đã tạo file khach.xlsx (3 dòng)."], files: [{ outputId: `co_${k.repeat(24)}`, mediaId: `cm_${k.repeat(24)}`, name: "khach.xlsx", mime: XLSX, family: `fv_disp000000x${k}`, v: 1 }], usage: { tokens_in: 0, tokens_out: 0, ms: 2, tool_calls: 1 } });
const fail = (code: string): Res => ({ ok: false, text: "", toolsOk: [], toolsFailed: [{ name: "create_excel_file", output: code }], toolOutputs: [], files: [], usage: { tokens_in: 0, tokens_out: 0, ms: 1 }, errorCode: code });

/** the plan the fake planner answers: step 1 = a direct Excel (every parameter is a literal from the request), step 2 = a Word summary (agent) */
const PLAN = (mode1: "direct" | "agent" = "direct") => ({
  goal: "Tạo Excel 3 khách rồi tóm tắt bằng Word",
  steps: [
    { id: "bang", do: "Tạo file Excel danh sách 3 khách", executor: "document.sheet.create", mode: mode1, tool: "create_excel_file", inputs: { rows: "'An 0901; Bình 0902; Chi 0903'", file_name: "'khach.xlsx'" }, out: "file" },
    { id: "bao", do: "Viết file Word tóm tắt danh sách", executor: "document.write.create", mode: "agent", in: ["file"], out: "word", depends_on: ["bang"] },
  ],
  assemble: { do: "Gửi hai file", deliver: "file" },
});

type StepFn = (i: import("./quest-runner.js").StepRunInput) => Res;
type ToolFn = (i: import("./quest-runner.js").ToolRunInput) => Res;
function harness(steps: Record<string, StepFn[]>, tools: Record<string, ToolFn[]> | null) {
  const sent: string[] = [];
  const calls: string[] = [];
  const deps: import("./quest-runner.js").QuestDeps = {
    runStep: async (i) => {
      calls.push(`${i.step.id}#step#${i.attempt}`);
      const fns = steps[i.step.id] ?? [() => ok()];
      return fns[Math.min(i.attempt - 1, fns.length - 1)]!(i);
    },
    ...(tools
      ? {
          runTool: async (i) => {
            calls.push(`${i.step.id}#tool#${i.attempt}:${i.tool}`);
            const fns = tools[i.step.id] ?? [() => excel("a")];
            return fns[Math.min(i.attempt - 1, fns.length - 1)]!(i);
          },
        }
      : {}),
    review: async (i) => Rv.buildReview(JSON.stringify({ checks: [{ id: "dung_viec", ask: "?", result: "pass", note: "" }], verdict: "pass", fix: null }), { ...i, modelName: "t", now: () => new Date() }),
    contentOf: async () => ({ text: "nội dung" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9500 + n])),
    journalRecord: async () => 9599,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    sleep: async () => {},
    now: () => Date.now(),
  };
  return { deps, sent, calls };
}

async function run(plan: unknown, h: ReturnType<typeof harness>, parallel = "1") {
  process.env.QUEST_PARALLEL = parallel;
  const threadId = String(thread++);
  const executors = Ex.loadExecutorRegistry().executors;
  await St.startQuest({ tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-disp:${threadId}`, text: "tạo file Excel 3 khách: An 0901, Bình 0902, Chi 0903 rồi tóm tắt bằng Word", recent: [], tasks: [], executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(plan), modelName: "t", deps: h.deps, autoRun: false });
  const row = await Db.getDb().get<{ job_id: string; contract_json: string }>("SELECT job_id, contract_json FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  const jobId = row!.job_id;
  const stored = (JSON.parse(row!.contract_json) as { inputs: { plan: { steps: import("./quest-contracts.js").PlanStep[] } } }).inputs.plan.steps;
  await R.runQuestJob(T, jobId, h.deps);
  const st = (await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [jobId]))!.status;
  const reviews = (await Db.getDb().all<{ step_id: string; checkpoint_json: string | null }>("SELECT step_id, output_json AS checkpoint_json FROM assistant_job_steps WHERE job_id = ?", [jobId])).map((r) => ({ step: r.step_id, n: r.checkpoint_json ? ((JSON.parse(r.checkpoint_json) as { reviews?: unknown[] }).reviews?.length ?? 0) : 0 }));
  return { jobId, status: st, stored, reviews };
}

describe("PHASE-0.130 W1 — direct steps through the runner (R-DISPATCH)", () => {
  it("D1 a direct step = one runTool call, no step turn, no reviewer; the job is verified; the stored plan says mode=direct / review=false", async () => {
    const h = harness({ bao: [() => word("b")] }, { bang: [() => excel("a")] });
    const r = await run(PLAN("direct"), h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls, ["bang#tool#1:create_excel_file", "bao#step#1"]);
    const bang = r.stored.find((s) => s.id === "bang")!;
    assert.deepEqual([bang.mode, bang.tool, bang.review, bang.agent.max_steps, bang.dispatch?.worker, bang.dispatch?.why], ["direct", "create_excel_file", false, 1, "executor", null]);
    assert.deepEqual(bang.inputs, { rows: "'An 0901; Bình 0902; Chi 0903'", file_name: "'khach.xlsx'" });
    assert.ok(bang.acceptance.includes("journal_row") && bang.acceptance.includes("file_version") && !bang.acceptance.includes("review_pass"), bang.acceptance.join(","));
    assert.equal(r.reviews.find((x) => x.step === "bang")?.n, 0, "no review round for a direct step (D-5)");
    const bao = r.stored.find((s) => s.id === "bao")!;
    assert.deepEqual([bao.mode, bao.review, bao.dispatch?.why], ["agent", true, "q1_input"]);
    // [2026-10-25 11:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-5/C-6 — each step says its rung on the Quest Map (a read of dispatch@1, the road is unchanged)
    const log = (await import("./quest-log.js")).questLogOf(r.jobId, 40).map((l) => l.text);
    assert.ok(log.some((t) => /^🪜 nấc L1 · tool dựng sẵn$/.test(t)), log.join(" | "));
    assert.ok(log.some((t) => /^🪜 nấc L4 · sub agent \(/.test(t)), log.join(" | "));
  });

  it("D2 planner says agent but every address resolves ⇒ code lowers to direct (planner_over_agent); a compose step stays agent (q2_tool)", async () => {
    const executors = Ex.loadExecutorRegistry().executors;
    const catalog = Cat.questCatalog(executors, new Set(executors.flatMap((e) => e.cell_tools)));
    const s = Cat.fillStep({ id: "bang", do: "Tạo Excel", executor: "document.sheet.create", mode: "agent", inputs: { rows: "'a; b'", file_name: "'x.xlsx'" } }, 1, catalog)!;
    assert.deepEqual([s.mode, s.dispatch?.why, s.review], ["direct", "planner_over_agent", false]);
    const c = Cat.fillStep({ id: "viet", do: "Viết đoạn giới thiệu", executor: null, mode: "direct", inputs: { topic: "'sữa'" } }, 2, catalog)!;
    assert.deepEqual([c.mode, c.dispatch?.why, c.dispatch?.worker], ["agent", "q2_tool", "writer"]);
    const r2 = Cat.fillStep({ id: "gui", do: "Gửi file", executor: "document.sheet.create", mode: "direct", inputs: { rows: "sviet.out.text", file_name: "'x.xlsx'" }, depends_on: [] }, 3, catalog)!;
    assert.deepEqual([r2.mode, r2.dispatch?.why, r2.depends_on], ["direct", null, ["viet"]], "an s<id>.out address adds the dependency and resolves");
  });

  it("D3 the direct call fails twice ⇒ the same step runs as an agent step (D-9) and the job still finishes", async () => {
    const h = harness({ bang: [() => word("c")], bao: [() => word("d")] }, { bang: [() => fail("tool_failed"), () => fail("input_invalid")] });
    const r = await run(PLAN("direct"), h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls, ["bang#tool#1:create_excel_file", "bang#tool#2:create_excel_file", "bang#step#3", "bao#step#1"]);
    // [2026-10-24 01:10 AM Johnny Chu - Chu Hoàng Anh] web-83 review: the escalation is RECORDED (control.escalated) and the Quest Map reads it
    assert.deepEqual((await R.controlOf(T, r.jobId))?.escalated, ["bang"]);
    const view = await R.questViewOf(T, r.jobId, R.loadQuest((await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [r.jobId]))!.contract_json, T)!);
    assert.deepEqual([view?.contract, view?.nodes.find((n) => n.step_id === "bang")?.escalated], ["quest-view@1.10.0", true]);
  });

  // [2026-10-24 02:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 DP-3 — ⚡ steps of a parallel wave are tool calls too (no worker turn); a failed one moves to the agent road, recorded
  const WAVE = {
    goal: "Doanh số và tồn kho rồi viết báo cáo",
    steps: [
      { id: "doanh_so", do: "Xem doanh số tuần", executor: "sales.summary.read", mode: "direct", tool: "biz_sales", inputs: { period: "week" }, out: "ds" },
      { id: "ton_kho", do: "Xem hàng sắp hết", executor: "inventory.stock.read", mode: "direct", tool: "biz_stock", inputs: { limit: "10" }, out: "tk" },
      { id: "bao", do: "Viết báo cáo Word", executor: "document.write.create", mode: "agent", in: ["ds", "tk"], out: "word", depends_on: ["doanh_so", "ton_kho"] },
    ],
    assemble: { do: "Gửi báo cáo", deliver: "file" },
  };
  const read = (k: string): Res => ({ ok: true, text: `Kết quả ${k}`, toolsOk: [k], toolsFailed: [], toolOutputs: [`Kết quả ${k}`], files: [], usage: { tokens_in: 0, tokens_out: 0, ms: 1, tool_calls: 1 } });

  it("D8 a wave of two ⚡ read steps = two tool calls, no worker turn; the agent step after them runs as a worker", async () => {
    const h = harness({ bao: [() => word("w")] }, { doanh_so: [() => read("biz_sales")], ton_kho: [() => read("biz_stock")] });
    const r = await run(WAVE, h, "2");
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls.filter((c) => !c.startsWith("bao")).sort(), ["doanh_so#tool#1:biz_sales", "ton_kho#tool#1:biz_stock"]);
    assert.ok(h.calls.includes("bao#step#1"));
    assert.ok(!h.calls.some((c) => /^(doanh_so|ton_kho)#step#/.test(c)), "no worker turn for a direct wave step");
  });

  it("D9 a ⚡ wave step whose tool fails runs as a worker in the next round and is recorded as escalated", async () => {
    const h = harness({ ton_kho: [() => read("biz_stock")], bao: [() => word("v")] }, { doanh_so: [() => read("biz_sales")], ton_kho: [() => fail("tool_failed")] });
    const r = await run(WAVE, h, "2");
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.ok(h.calls.includes("ton_kho#tool#1:biz_stock") && h.calls.includes("ton_kho#step#2"), h.calls.join(","));
    assert.deepEqual((await R.controlOf(T, r.jobId))?.escalated, ["ton_kho"]);
  });

  it("D7 a 429 on the direct call is a retry, not a tool failure: no escalation, the step stays ⚡", async () => {
    const h = harness({ bao: [() => word("k")] }, { bang: [() => fail("rate_limited"), () => excel("j")] });
    const r = await run(PLAN("direct"), h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls, ["bang#tool#1:create_excel_file", "bang#tool#2:create_excel_file", "bao#step#1"]);
    assert.equal((await R.controlOf(T, r.jobId))?.escalated, undefined);
  });

  it("D4 DISPATCH=off ⇒ every step is an agent step (dispatch_off), runTool never called", async () => {
    process.env.DISPATCH = "off";
    const h = harness({ bang: [() => word("e")], bao: [() => word("f")] }, { bang: [() => excel("z")] });
    const r = await run(PLAN("direct"), h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls, ["bang#step#1", "bao#step#1"]);
    // W2-1: OFF stores the q46 step — none of the plan@2.1 fields
    assert.deepEqual([r.stored[0]!.mode, r.stored[0]!.tool, r.stored[0]!.inputs, r.stored[0]!.dispatch], [undefined, undefined, undefined, undefined]);
  });

  it("D6 DISPATCH=off ⇒ the planner prompt and a filled step are the q46 ones (no dispatch sentences, no tool column, no new step keys)", async () => {
    const Pl = await import("./quest-planner.js");
    const executors = Ex.loadExecutorRegistry().executors;
    const catalog = Cat.questCatalog(executors, new Set(executors.flatMap((e) => e.cell_tools)));
    const onPrompt = Pl.plannerSystem(catalog);
    assert.match(onPrompt, /ĐIỀU PHỐI/);
    assert.match(onPrompt, /⚡direct/);
    process.env.DISPATCH = "off";
    const offPrompt = Pl.plannerSystem(catalog);
    assert.doesNotMatch(offPrompt, /ĐIỀU PHỐI|⚡direct|"mode":|"inputs":|\| tool: /);
    assert.match(offPrompt, /DANH MỤC \(mã \| nhóm \| rủi ro \| mô tả\):\n/);
    const s = Cat.fillStep({ id: "bang", do: "Tạo Excel", executor: "document.sheet.create", mode: "direct", tool: "create_excel_file", inputs: { rows: "'a'" }, in: ["x"], depends_on: [] }, 1, catalog)!;
    assert.deepEqual(Object.keys(s).sort(), ["acceptance", "agent", "approval", "depends_on", "do", "id", "in", "n", "product", "review", "risk"]);
    assert.deepEqual([s.review, s.agent.max_steps, s.in], [true, 6, ["x"]]);
  });

  it("D5 no runTool dep ⇒ a direct step takes the agent road (older wiring keeps working)", async () => {
    const h = harness({ bang: [() => word("g")], bao: [() => word("h")] }, null);
    const r = await run(PLAN("direct"), h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls, ["bang#step#1", "bao#step#1"]);
    assert.equal(r.stored[0]!.mode, "direct");
  });
});
