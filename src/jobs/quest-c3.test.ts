import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-21 08:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 C3 (D125-19 "Quest Map = bàn làm việc") — the live log (milestones + the step turn's tool
// calls), pause / resume at a step boundary, skip a pending step nothing depends on, a note from the map, "tạm dừng / chạy tiếp" in Zalo, and the
// /quest/control route (only the person who gave the job).

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let I: typeof import("./quest-inbox.js");
let L: typeof import("./quest-log.js");
let Q: typeof import("./quest-contracts.js");
let Rv: typeof import("./quest-review.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef06";
const OTHER = "2222222222222222222222222222222222222222222222222222222222222222";
const T = 4469;
const ACC = "100035";
let thread = 4183920013000;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  I = await import("./quest-inbox.js");
  L = await import("./quest-log.js");
  Q = await import("./quest-contracts.js");
  Rv = await import("./quest-review.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => {
  I.resetQuestInbox();
  L.dropQuestLog();
  await ctx.close();
});

const KQ = (summary: string, n: number) => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Bài ${k + 1}`, doi: `10.1/x${k}`, finding: "kq" })) } })}</ket_qua>`;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PLAN = {
  goal: "Nghiên cứu dinh dưỡng gan, làm Word, thêm một bước tra thêm",
  steps: [
    { id: "tim_nghien_cuu", do: "Tìm nghiên cứu mới về dinh dưỡng gan", executor: "research.paper.search", out: "nghien_cuu" },
    { id: "tao_file_word", do: "Viết file Word tổng hợp", executor: "document.write.create", in: ["nghien_cuu"], out: "file_word", depends_on: ["tim_nghien_cuu"] },
    { id: "tra_them", do: "Tra thêm tin tức mới", executor: "research.news.search", out: "tin" },
  ],
  assemble: { do: "Gửi file Word", deliver: "file" },
};

function harness(o: { during?: (stepId: string, jobId: string) => Promise<void> } = {}) {
  const sent: string[] = [];
  const calls: string[] = [];
  const deps: import("./quest-runner.js").QuestDeps = {
    runStep: async (i) => {
      calls.push(i.step.id);
      await R.questStepEvent(T, i.jobId, i.step.id, { event: "tool_started", data: { tool: "search_scholar" } }, 0);
      await o.during?.(i.step.id, i.jobId);
      await R.questStepEvent(T, i.jobId, i.step.id, { event: "tool_done", data: { tool: "search_scholar", ok: true, ms: 2300 } }, 0);
      if (i.step.id === "tao_file_word") return { ok: true, text: "Bản Word.", toolsOk: ["create_word_document"], toolsFailed: [], toolOutputs: ["ok"], files: [{ outputId: "co_" + "3".repeat(24), mediaId: "cm_" + "3".repeat(24), name: "tong-hop.docx", mime: DOCX, family: "fv_c3000000000a", v: 1 }], usage: { tokens_in: 1, tokens_out: 1, ms: 1 } };
      return { ok: true, text: KQ("2 nguồn", 2), toolsOk: ["search_scholar"], toolsFailed: [], toolOutputs: ["x"], files: [], usage: { tokens_in: 1, tokens_out: 1, ms: 1 } };
    },
    review: async (i) => Rv.buildReview(JSON.stringify({ checks: [{ id: "dung_viec", ask: "?", result: "pass", note: "" }], verdict: "pass", fix: null }), { ...i, modelName: "t", now: () => new Date() }),
    contentOf: async () => ({ text: "nội dung" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9700 + n])),
    journalRecord: async () => 9799,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    deliver: async () => true,
    sleep: async () => {},
    now: () => Date.now(),
  };
  return { deps, sent, calls };
}

async function startJob(deps: import("./quest-runner.js").QuestDeps) {
  process.env.QUEST_PARALLEL = "1"; // one by one: the boundaries of this test are deterministic
  const threadId = String(thread++);
  const executors = Ex.loadExecutorRegistry().executors;
  await St.startQuest({ tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-c3:${threadId}`, text: "nghiên cứu dinh dưỡng gan rồi làm word", recent: [], tasks: [], executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "t", deps, autoRun: false });
  const row = await Db.getDb().get<{ job_id: string; contract_json: string }>("SELECT job_id, contract_json FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  return { jobId: row!.job_id, threadId };
}
const statusOf = async (jobId: string) => (await Db.getDb().get<{ status: string; contract_json: string }>("SELECT status, contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]))!;
async function until(jobId: string, want: string[]) {
  for (let k = 0; k < 200 && !want.includes((await statusOf(jobId)).status); k++) await new Promise((r) => setTimeout(r, 15));
  return (await statusOf(jobId)).status;
}

describe("PHASE-0.125 C3 — Quest Map = bàn làm việc", () => {
  it("C3-1 the live log: step starts, the step turn's tool calls, the gate, the review, the end — in quest-view@1.2.0 `log`", async () => {
    const h = harness();
    const { jobId } = await startJob(h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    const texts = L.questLogOf(jobId, 40).map((l) => l.text);
    assert.ok(texts.some((t) => /^▶ Bước 1\/3: /.test(t)));
    assert.ok(texts.includes("▶ Bước 3/3: Tra thêm tin tức mới"), "a one-word out key (`tin`) is a Vietnamese word — never replaced");
    assert.ok(texts.includes("đang tìm bài báo khoa học…"));
    assert.ok(texts.includes("✓ xong tìm bài báo khoa học (2.3s)"));
    assert.ok(texts.some((t) => t.startsWith("✓ Cổng kiểm đạt")));
    assert.ok(texts.includes("Soát vòng 1: đạt"));
    assert.equal(texts[texts.length - 1], "✅ Xong việc");
    const v = (await R.questViewOf(T, jobId, R.loadQuest((await statusOf(jobId)).contract_json, T)!))!;
    assert.match(v.contract, /^quest-view@1.[234567].0$/); // PHASE-0.127 S127-B7: a view whose steps have link-traces is quest-view@1.3.0 (1.2 + traces) — both carry this block
    assert.ok(v.log!.length > 0 && v.log!.length <= 20);
    assert.deepEqual(Q.questViewProblems(v), []);
  });

  it("C3-2 pause during step 1 ⇒ the job stops at the NEXT boundary (step 1 finishes, step 2 does not start), paused in the view; resume ⇒ it ends verified", async () => {
    let paused = false;
    const h = harness({
      during: async (stepId, jobId) => {
        if (stepId === "tim_nghien_cuu" && !paused) {
          paused = true;
          const r = await R.questControl(T, jobId, "pause", h.deps);
          assert.equal(r.code, "paused");
        }
      },
    });
    const { jobId } = await startJob(h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal((await statusOf(jobId)).status, "waiting_approval");
    assert.deepEqual(h.calls, ["tim_nghien_cuu"], "step 2 did not start");
    const v = (await R.questViewOf(T, jobId, R.loadQuest((await statusOf(jobId)).contract_json, T)!))!;
    assert.equal(v.paused, true);
    assert.equal(v.gate, undefined, "a pause is not an owner question");
    assert.match((await R.questControl(T, jobId, "pause", h.deps)).text, /đang tạm dừng rồi/);
    assert.match((await R.questControl(T, jobId, "resume", h.deps)).text, /^▶ Dạ, em làm tiếp/);
    assert.equal(await until(jobId, ["completed_verified", "completed_partial"]), "completed_verified");
    assert.deepEqual(h.calls, ["tim_nghien_cuu", "tao_file_word", "tra_them"]);
  });

  it("C3-3 skip: a pending step another step needs is refused; an independent pending step is skipped and never runs", async () => {
    const h = harness({
      during: async (stepId, jobId) => {
        if (stepId !== "tim_nghien_cuu") return;
        assert.equal((await R.questControl(T, jobId, "skip", h.deps, { stepId: "tim_nghien_cuu" })).code, "step_not_pending");
        assert.equal((await R.questControl(T, jobId, "skip", h.deps, { stepId: "tra_them" })).code, "skipped");
      },
    });
    const { jobId } = await startJob(h.deps);
    // the Word step needs step 1: refused before anything ran
    const needed = await R.questControl(T, jobId, "skip", h.deps, { stepId: "tim_nghien_cuu" });
    assert.equal(needed.code, "step_needed");
    await R.runQuestJob(T, jobId, h.deps);
    assert.deepEqual(h.calls, ["tim_nghien_cuu", "tao_file_word"], "the skipped step never ran");
    // honest end: part of the job was not done (by the owner's choice) ⇒ partial, and the last message says which step was skipped
    assert.equal((await statusOf(jobId)).status, "completed_partial");
    assert.match(h.sent[h.sent.length - 1]!, /⏭ Bỏ theo ý Boss: bước 3 — /);
  });

  it("C3-4 Zalo words: 'tạm dừng' / 'chạy tiếp' work like the buttons; 'tới đâu rồi' says the job is paused", async () => {
    assert.equal(I.classifyRunningText("tạm dừng"), "pause");
    assert.equal(I.classifyRunningText("chạy tiếp đi"), "resume");
    assert.equal(I.classifyRunningText("dừng lại"), "cancel");
    const h = harness();
    const { jobId } = await startJob(h.deps);
    assert.match((await I.handleRunningReply(T, jobId, "tạm dừng", h.deps))!, /^⏸ Dạ, em tạm dừng/);
    await R.runQuestJob(T, jobId, h.deps);
    assert.deepEqual(h.calls, [], "paused before the first step");
    assert.match((await I.handleRunningReply(T, jobId, "tới đâu rồi", h.deps))!, /đang TẠM DỪNG ở bước 1\/3/);
    assert.match((await I.handleRunningReply(T, jobId, "chạy tiếp", h.deps))!, /^▶ Dạ, em làm tiếp/);
    assert.equal(await until(jobId, ["completed_verified", "completed_partial"]), "completed_verified");
  });

  it("C3-5 /quest/control: only the person who gave the job; a note from the map reaches the next step", async () => {
    const h = harness();
    const { jobId } = await startJob(h.deps);
    const other = await ctx.app.request("/wp/composio/quest/control", { method: "POST", headers: hdr(T, { "x-bizcity-user-ref": OTHER }), body: JSON.stringify({ job_id: jobId, action: "pause" }) });
    assert.equal(other.status, 404);
    const r = await ctx.app.request("/wp/composio/quest/control", { method: "POST", headers: hdr(T, { "x-bizcity-user-ref": OWNER }), body: JSON.stringify({ job_id: jobId, action: "note", text: "ưu tiên nguồn Việt Nam" }) });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { code: string }).code, "noted");
    const bad = await ctx.app.request("/wp/composio/quest/control", { method: "POST", headers: hdr(T, { "x-bizcity-user-ref": OWNER }), body: JSON.stringify({ job_id: jobId, action: "explode" }) });
    assert.equal(bad.status, 400);
    const prompts: string[] = [];
    const run = h.deps.runStep;
    h.deps.runStep = async (i) => (prompts.push(i.prompt), run(i));
    await R.runQuestJob(T, jobId, h.deps);
    assert.match(prompts[0]!, /<ghi_chu_chu>\n- ưu tiên nguồn Việt Nam\n<\/ghi_chu_chu>/);
  });

  it("C3-6 redo: step 1 again with the owner's words while step 3 runs ⇒ one more pass: step 1, then the Word step that used it (same file, next version); ends verified", async () => {
    const prompts: { id: string; p: string }[] = [];
    let asked = false;
    const h = harness({
      during: async (stepId, jobId) => {
        if (stepId !== "tra_them" || asked) return;
        asked = true;
        // still pending / running steps cannot be redone; the step the Word step used can
        const r = await R.questControl(T, jobId, "redo", h.deps, { stepId: "tim_nghien_cuu", text: "thêm nguồn Việt Nam" });
        assert.equal(r.code, "redo");
        assert.match(r.text, /^↺ Dạ, em làm lại bước 1 và bước 2 \(dùng kết quả bước 1\) theo ý anh: «thêm nguồn Việt Nam»/);
      },
    });
    const run = h.deps.runStep;
    h.deps.runStep = async (i) => (prompts.push({ id: i.step.id, p: i.prompt }), run(i));
    const { jobId } = await startJob(h.deps);
    assert.equal((await R.questControl(T, jobId, "redo", h.deps, { stepId: "tim_nghien_cuu" })).code, "step_not_done");
    await R.runQuestJob(T, jobId, h.deps);
    assert.deepEqual(h.calls, ["tim_nghien_cuu", "tao_file_word", "tra_them", "tim_nghien_cuu", "tao_file_word"]);
    assert.match(prompts[3]!.p, /Chủ muốn làm lại bước này: thêm nguồn Việt Nam\./);
    assert.match(prompts[4]!.p, /Bước 1 \(kết quả bước này dùng\) vừa được làm lại theo ý chủ/);
    assert.match(prompts[4]!.p, /Sửa đúng tệp «tong-hop\.docx» \(lưu bản kế tiếp/);
    assert.equal((await statusOf(jobId)).status, "completed_verified");
    assert.deepEqual((await R.controlOf(T, jobId))?.redo ?? [], [], "every redo entry was used once");
    assert.ok(L.questLogOf(jobId, 40).some((l) => l.text === "Chủ cho làm lại bước 1: thêm nguồn Việt Nam"));
  });

  it("C3-8 case 21:43: a step turn's usage with model / turn_id / tool_calls (S127-B1) still checkpoints ⇒ step 2 gets step 1's result, job verified", async () => {
    const h = harness();
    const run = h.deps.runStep;
    h.deps.runStep = async (i) => {
      const r = await run(i);
      return { ...r, usage: { ...r.usage, model: "openai/gpt-6-luna-pro", turn_id: 13355, tool_calls: 9 } };
    };
    const { jobId } = await startJob(h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    const rows = await Db.getDb().all<{ step_id: string; status: string; error_code: string; output_json: string | null }>("SELECT step_id, status, error_code, output_json FROM assistant_job_steps WHERE job_id = ?", [jobId]);
    for (const id of ["tim_nghien_cuu", "tao_file_word", "tra_them"]) assert.ok(rows.find((r) => r.step_id === id)?.output_json, `checkpoint of ${id}`);
    assert.notEqual(rows.find((r) => r.step_id === "tao_file_word")?.error_code, "context_insufficient");
    assert.equal((await statusOf(jobId)).status, "completed_verified");
  });

  it("C3-9 quest-view@1.4.0: a finished step shows the hand-off the next link READ (same bytes as its <ket_qua_buoc>); the opening skill-probe is on top", async () => {
    const prompts: { id: string; p: string }[] = [];
    const h = harness();
    const run = h.deps.runStep;
    h.deps.runStep = async (i) => (prompts.push({ id: i.step.id, p: i.prompt }), run(i));
    process.env.QUEST_PARALLEL = "1";
    const threadId = String(thread++);
    const executors = Ex.loadExecutorRegistry().executors;
    const { skillProbeOf } = await import("../skills/skill-probe.js");
    const probe = skillProbeOf({ packRead: true, catalog: 3, matched: { name: "bao-cao-thu-chi", strength: "words", score: 206 }, confirm: "denied", loaded: null, stale: [] });
    await St.startQuest({ tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-c3:${threadId}`, text: "nghiên cứu dinh dưỡng gan rồi làm word", recent: [], tasks: [], executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "t", deps: h.deps, autoRun: false, skillProbe: probe });
    const jobId = (await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]))!.job_id;
    await R.runQuestJob(T, jobId, h.deps);
    const v = (await R.questViewOf(T, jobId, R.loadQuest((await statusOf(jobId)).contract_json, T)!))!;
    assert.equal(v.contract, v.nodes.some((n) => n.gates) || v.final_output ? "quest-view@1.7.0" : v.feedback ? "quest-view@1.5.0" : "quest-view@1.4.0"); // S128-B15: + gate ladder (1.7) // S127-C3: a finished job also carries its feedback box (1.5 = 1.4 + feedback)
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.deepEqual(v.skill_probe, probe);
    assert.equal(v.skill_probe!.dropped?.reason, "denied");
    const n1 = v.nodes.find((n) => n.step_id === "tim_nghien_cuu")!;
    assert.match(n1.handoff!, /^<ket_qua_buoc id="tim_nghien_cuu" buoc="1">/);
    const wordPrompt = prompts.find((x) => x.id === "tao_file_word")!.p;
    assert.ok(wordPrompt.includes(n1.handoff!), "the Map shows exactly what step 2 received");
    delete process.env.QUEST_PARALLEL;
  });

  it("C3-10 skill-probe@1: no skills / no match / words denied / phrase loaded — one reason each, line in Vietnamese", async () => {
    const { skillProbeOf, skillProbeLine, skillProbeSchema } = await import("../skills/skill-probe.js");
    const none = skillProbeOf({ packRead: true, catalog: 0, matched: null, confirm: null, loaded: null, stale: [] });
    assert.equal(none.dropped?.reason, "no_skills");
    assert.equal(skillProbeLine(none), "Chưa có skill nào được duyệt cho người này");
    assert.equal(skillProbeOf({ packRead: false, catalog: 0, matched: null, confirm: null, loaded: null, stale: [] }).dropped?.reason, "pack_unread");
    assert.equal(skillProbeOf({ packRead: true, catalog: 4, matched: null, confirm: null, loaded: null, stale: [] }).dropped?.reason, "no_match");
    const denied = skillProbeOf({ packRead: true, catalog: 4, matched: { name: "hoc-tu-vung", strength: "words", score: 206 }, confirm: "denied", loaded: null, stale: [] });
    assert.deepEqual(denied.dropped, { name: "hoc-tu-vung", reason: "denied" });
    assert.equal(skillProbeLine(denied), "Danh mục: 4 skill · khớp «hoc-tu-vung» (trùng từ) · không nạp (bộ kiểm thấy không cùng loại việc)");
    const loaded = skillProbeOf({ packRead: true, catalog: 4, matched: { name: "nghien-cuu-dinh-duong", strength: "phrase", score: 10_003 }, confirm: null, loaded: { name: "nghien-cuu-dinh-duong", version: 3, strength: "phrase" }, stale: [] });
    assert.equal(loaded.confirm, "not_needed");
    assert.equal(loaded.dropped, null);
    assert.match(skillProbeLine(loaded), /đã nạp «nghien-cuu-dinh-duong» v3$/);
    for (const p of [none, denied, loaded]) assert.ok(skillProbeSchema.safeParse(p).success);
  });

  it("C3-7 redo refused while a step that uses it is running; Zalo 'làm lại bước 2: …' reaches the same control", async () => {
    let busy = "";
    const h = harness({
      during: async (stepId, jobId) => {
        if (stepId === "tao_file_word" && !busy) busy = (await R.questControl(T, jobId, "redo", h.deps, { stepId: "tim_nghien_cuu" })).code;
      },
    });
    const { jobId } = await startJob(h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(busy, "step_busy");
    assert.deepEqual(I.redoOf("Làm lại bước 2: thêm thực đơn mẫu"), { n: 2, text: "thêm thực đơn mẫu" });
    assert.deepEqual(I.redoOf("lam lai buoc 1"), { n: 1, text: "" });
    assert.equal(I.redoOf("làm lại đi em"), null);
    const h2 = harness();
    const j2 = await startJob(h2.deps);
    assert.match((await I.handleRunningReply(T, j2.jobId, "làm lại bước 9", h2.deps))!, /không có bước 9/);
    assert.match((await I.handleRunningReply(T, j2.jobId, "làm lại bước 1: kỹ hơn", h2.deps))!, /Bước 1 chưa xong/);
    delete process.env.QUEST_PARALLEL;
  });
});
