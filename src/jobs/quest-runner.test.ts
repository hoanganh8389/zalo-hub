import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-20 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — the background runner on the real cell job ledger, fake roads (no Zalo, no model, no site):
// the two small wins of D125-4 end to end, the checkpoint after a restart (D125-14), a blocked R2 step, a review that has to ask the owner.

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
/** [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 (R-ONE-ASK) — mid-run lines are on the Quest Map only (questLog), never in the chat */
const mapSays = async (jobId: string, re: RegExp): Promise<boolean> => (await import("./quest-log.js")).questLogOf(jobId, 40).some((l) => re.test(l.text));
let St: typeof import("./quest-start.js");
let Js: typeof import("./job-store.js");
let Rv: typeof import("./quest-review.js");
let Q: typeof import("./quest-contracts.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef01";
const T = 4464;
let turn = 0;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  Js = await import("./job-store.js");
  Rv = await import("./quest-review.js");
  Q = await import("./quest-contracts.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => ctx.close());

// [2026-10-21 12:14 PM Johnny Chu - Chu Hoàng Anh] R-PROMPT-CHAIN PC-3: a research step answers with a <ket_qua> block (structured sources) — the code gate checks it
const KQ = (summary: string, n: number): string => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Nghiên cứu ${k + 1}`, authors: ["Tác giả"], year: "2025", doi: `10.1000/x${k + 1}`, finding: "Khuyến nghị chính" })) } })}</ket_qua>`;

const SW1 = {
  goal: "Làm lại file Word dinh dưỡng, bổ sung phần bệnh tiểu đường",
  steps: [
    { id: "tim_nghien_cuu", do: "Tìm nghiên cứu mới về chế độ ăn cho người bệnh tiểu đường", executor: "research.paper.search", out: "nghien_cuu" },
    { id: "viet_word", do: "Soạn bản mới của file Word, thêm mục tiểu đường từ kết quả bước 1", executor: "document.write.create", in: ["nghien_cuu"], out: "file_word", depends_on: ["tim_nghien_cuu"] },
  ],
  assemble: { do: "Gửi file Word bản mới vào chat", deliver: "file" },
};
const SW2 = {
  goal: "Viết bài thực đơn tiểu đường, tạo ảnh, đăng Fanpage, trả link",
  steps: [
    { id: "viet_bai", do: "Viết bài đăng Fanpage về thực đơn 1 ngày cho người tiểu đường", executor: null, out: "bai_viet" },
    { id: "tao_anh", do: "Tạo 1 ảnh minh hoạ thực đơn trong bài", executor: "media.image.create", in: ["bai_viet"], out: "anh", depends_on: ["viet_bai"] },
    { id: "dang_fb", do: "Đăng bài kèm ảnh lên Fanpage (chờ chủ duyệt)", executor: "fb.post.create_photo", in: ["bai_viet", "anh"], out: "bai_dang", depends_on: ["viet_bai", "tao_anh"] },
  ],
  assemble: { do: "Trả link bài đã đăng", deliver: "link" },
};

type StepFn = (i: import("./quest-runner.js").StepRunInput) => import("./quest-runner.js").StepRunResult;
const ok = (over: Partial<import("./quest-runner.js").StepRunResult> = {}): import("./quest-runner.js").StepRunResult => ({ ok: true, text: "Đã làm xong.", toolsOk: ["tool"], toolsFailed: [], toolOutputs: ["kết quả công cụ"], files: [], usage: { tokens_in: 100, tokens_out: 20, ms: 50 }, ...over });
const reviewJson = (verdict: "pass" | "fix", note = "") => JSON.stringify({ checks: [{ id: "dung_viec", ask: "Đúng việc chưa?", result: verdict === "pass" ? "pass" : "fail", note }], verdict, fix: verdict === "fix" ? note : null });

function harness(o: { steps: Record<string, StepFn[]>; reviews?: Record<string, ("pass" | "fix")[]>; draft?: string | null; draftStatus?: string; journalLate?: number }) {
  let journalAsks = 0;
  const slept: number[] = [];
  const sent: string[] = [];
  const calls: string[] = [];
  const seenPrompts: Record<string, string[]> = {};
  const rv = { ...(o.reviews ?? {}) };
  const deps: import("./quest-runner.js").QuestDeps = {
    runStep: async (i) => {
      calls.push(`${i.step.id}#${i.attempt}`);
      (seenPrompts[i.step.id] ??= []).push(i.prompt);
      const fns = o.steps[i.step.id] ?? [() => ok()];
      return fns[Math.min(i.attempt - 1, fns.length - 1)]!(i);
    },
    review: async (i) => {
      const v = (rv[i.stepId] ?? []).shift() ?? "pass";
      return Rv.buildReview(reviewJson(v, v === "fix" ? "chữ trên ảnh sai chính tả" : ""), { ...i, modelName: "test", now: () => new Date() });
    },
    contentOf: async () => ({ text: "nội dung sản phẩm" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => (++journalAsks <= (o.journalLate ?? 0) ? {} : Object.fromEntries(ids.map((id, k) => [id, 9100 + k]))),
    sleep: async (ms) => void slept.push(ms),
    journalRecord: async () => 9131,
    findDraft: async () => (o.draft ? { id: o.draft } : null),
    getDraft: async (_t, id) => ({ id, status: o.draftStatus ?? "sent", resultRef: "309638961896174_1234567890", errorCode: "", link: "https://www.facebook.com/309638961896174_1234567890" }),
    recentDocs: () => ["research-dinh-duong v3.docx"],
    now: () => Date.now(),
  };
  return { deps, sent, calls, seenPrompts, slept, asks: () => journalAsks };
}

async function start(plan: unknown, deps: import("./quest-runner.js").QuestDeps): Promise<{ jobId: string; ack: string | null }> {
  turn++;
  const executors = Ex.loadExecutorRegistry().executors;
  const available = new Set(executors.flatMap((e) => e.cell_tools));
  const ack = await St.startQuest({
    tenantId: T, accountId: "100015", threadId: "4183920012345", userRef: OWNER, turnRef: `zh-test:${turn}`, text: "việc nhiều bước", recent: [], tasks: [],
    executors, available, llm: async () => JSON.stringify(plan), modelName: "test-plan", deps, autoRun: false,
  });
  const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE skill_id LIKE 'plan:%' ORDER BY created_at DESC, job_id DESC LIMIT 1");
  return { jobId: row!.job_id, ack };
}

const status = async (jobId: string) => (await Db.getDb().get<{ status: string; failure_code: string }>("SELECT status, failure_code FROM assistant_jobs WHERE job_id = ?", [jobId]))!;
async function waitFinal(jobId: string): Promise<string> {
  for (let k = 0; k < 100; k++) {
    const s = (await status(jobId)).status;
    if (["completed_verified", "completed_partial", "failed", "cancelled"].includes(s)) return s;
    await new Promise((r) => setTimeout(r, 20));
  }
  return (await status(jobId)).status;
}
async function view(jobId: string) {
  const raw = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]);
  const q = R.loadQuest(raw!.contract_json, T)!;
  return (await R.questViewOf(T, jobId, q))!;
}

describe("PHASE-0.125 Q1 — background runner (quest)", () => {
  it("Q1-R1 sw1 research → Word: answers at once, runs both steps in order, file proven by version + client journal, delivery reviewed ⇒ completed_verified", async () => {
    const h = harness({
      steps: {
        tim_nghien_cuu: [() => ok({ text: KQ("5 nguồn: ADA 2026…", 5), toolsOk: ["search_scholar"], toolOutputs: ["ADA 2026; Cochrane 2025"] })],
        viet_word: [() => ok({ text: "Bản v4 có mục 7 tiểu đường.", toolsOk: ["create_word_document"], files: [{ outputId: "co_aaaaaaaaaaaaaaaaaaaaaaaa", mediaId: "cm_aaaaaaaaaaaaaaaaaaaaaaaa", name: "research-dinh-duong v4.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_3a9c0d1e2f4b", v: 4 }] })],
      },
    });
    const { jobId, ack } = await start(SW1, h.deps);
    assert.match(ack!, /2 bước/);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified");
    assert.deepEqual(h.calls, ["tim_nghien_cuu#1", "viet_word#1"]);
    assert.match(h.seenPrompts.viet_word![0]!, /<ket_qua_buoc id="tim_nghien_cuu" buoc="1">\ntóm tắt: 5 nguồn: ADA 2026…\ndata: \{"sources":\[\{"title":"Nghiên cứu 1"/, "the next step gets the STRUCTURED sources, not only the summary");
    assert.match(h.seenPrompts.viet_word![0]!, /research-dinh-duong v3\.docx/);
    const v = await view(jobId);
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.equal(v.progress.done, 2);
    assert.equal(v.assemble.state, "done");
    assert.equal(v.nodes[1]!.artifact?.ref, "fv:fv_3a9c0d1e2f4b:v4");
    const ev = JSON.parse((await Js.getSteps(jobId)).find((s) => s.step_id === "viet_word")!.evidence_json) as { kind: string }[];
    assert.deepEqual(ev.map((e) => e.kind).sort(), ["file_version", "journal_row", "review_pass"]);
    // D128-16 (replaces S127-OR3 in the chat): the step report is on the Quest Map only — the chat gets ONE result at the end, with the 👍 / 👎 ask (D128-18: fully done)
    assert.ok(!h.sent.some((t) => /✔ Bước 1\/2 xong/.test(t)), h.sent.join(" | "));
    assert.ok(await mapSays(jobId, /✔ Bước 1\/2 xong/));
    assert.ok(h.sent.some((t) => /✅ Xong việc/.test(t) && /👍/.test(t)), h.sent.join(" | "));
  });

  it("Q1-R2 sw2 post → picture (review asks a fix, step runs again) → Facebook waits for the OWNER; the decision resumes the job ⇒ link proven ⇒ completed_verified", async () => {
    const img = (n: number) => ({ outputId: `co_${String(n).repeat(24)}`, mediaId: `cm_${String(n).repeat(24)}`, name: `anh-${n}.png`, mime: "image/png", family: null, v: null });
    const h = harness({
      steps: {
        viet_bai: [() => ok({ text: "Thực đơn 1 ngày cho người tiểu đường: …", toolsOk: [], toolOutputs: [] })],
        tao_anh: [() => ok({ toolsOk: ["create_image"], toolOutputs: ["Link ảnh công khai: https://tranghana.vn/wp-json/bizcity-twin/v1/outputs/cm_111111111111111111111111/go"], files: [img(1)] }), () => ok({ toolsOk: ["create_image"], toolOutputs: ["Link ảnh công khai: https://tranghana.vn/wp-json/bizcity-twin/v1/outputs/cm_222222222222222222222222/go"], files: [img(2)] })],
        dang_fb: [() => ok({ text: "Đã tạo bản nháp — mã duyệt 3FA9C2: anh gõ \"duyệt 3FA9C2\".", toolsOk: ["connected_apps_draft"] })],
      },
      reviews: { tao_anh: ["fix", "pass"] },
      draft: "act_quest_sw2_000001",
    });
    const { jobId } = await start(SW2, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal((await status(jobId)).status, "waiting_approval");
    assert.deepEqual(h.calls, ["viet_bai#1", "tao_anh#1", "tao_anh#2", "dang_fb#1"]);
    assert.match(h.seenPrompts.tao_anh![1]!, /<sua>\nchữ trên ảnh sai chính tả\n<\/sua>/);
    assert.match(h.seenPrompts.dang_fb![0]!, / — https:\/\/tranghana\.vn\/wp-json\/bizcity-twin\/v1\/outputs\/cm_2{24}\/go/);
    let v = await view(jobId);
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.deepEqual([v.nodes[2]!.state, v.nodes[2]!.reason], ["blocked", "approval"]);
    assert.deepEqual(v.nodes[1]!.review, { round: 2, verdict: "pass" });
    assert.ok(!h.sent.some((t) => /↺ Em đọc lại thấy chưa ổn/.test(t)), "D128-16: the fix round is quiet in the chat");
    assert.ok(await mapSays(jobId, /↺ Em đọc lại thấy chưa ổn/), "…and on the Quest Map");
    assert.equal(await R.questOnDraftSettled(T, "act_quest_sw2_000001", h.deps), true);
    assert.equal(await waitFinal(jobId), "completed_verified");
    v = await view(jobId);
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.equal(v.nodes[2]!.artifact?.url, "https://www.facebook.com/309638961896174_1234567890");
    const ev = JSON.parse((await Js.getSteps(jobId)).find((s) => s.step_id === "dang_fb")!.evidence_json) as { kind: string }[];
    assert.deepEqual(ev.map((e) => e.kind).sort(), ["approval", "journal_row", "post_link"]);
  });

  it("Q1-R3 checkpoint: the cell restarts after step 1 finished its work but before it was settled ⇒ step 1 is settled from its checkpoint, never run again", async () => {
    const h = harness({ steps: { viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_bbbbbbbbbbbbbbbbbbbbbbbb", mediaId: "cm_bbbbbbbbbbbbbbbbbbbbbbbb", name: "a v2.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_000000000001", v: 2 }] })] } });
    const { jobId } = await start(SW1, h.deps);
    const past = Date.now() - 10 * 60_000;
    assert.equal(await Js.claimLease(T, jobId, "cell:old", past), true);
    await Js.beginAttempt(jobId, "tim_nghien_cuu", 1);
    const out = R.outputOf(jobId, R.loadQuest((await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]))!.contract_json, T)!.plan.steps[0]!, 1, ok({ text: "3 nguồn", toolsOk: ["search_scholar"], toolOutputs: ["x"] }), new Date().toISOString());
    await Js.setStepCheckpoint(jobId, "tim_nghien_cuu", { output: out, reviews: [] });
    assert.ok((await Js.recoverLeases(Date.now())) >= 1);
    assert.equal((await Js.getSteps(jobId)).find((s) => s.step_id === "tim_nghien_cuu")!.status, "unknown");
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified");
    assert.deepEqual(h.calls, ["viet_word#1"]);
  });

  it("Q1-R4 an R2 step that cannot make a draft (Fanpage posting off) stops the job honestly: blocked step, partial job, the reason as a code", async () => {
    const h = harness({
      steps: { dang_fb: [() => ok({ text: "", toolsOk: [], toolsFailed: [{ name: "connected_apps_draft", output: "LỖI: đăng Fanpage chưa bật (COMPOSIO_FB_PUBLISH)" }] })], tao_anh: [() => ok({ toolsOk: ["create_image"], files: [{ outputId: "co_cccccccccccccccccccccccc", mediaId: "cm_cccccccccccccccccccccccc", name: "anh.png", mime: "image/png", family: null, v: null }] })] },
      draft: null,
    });
    const { jobId } = await start(SW2, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    const s = await status(jobId);
    assert.deepEqual([s.status, s.failure_code], ["completed_partial", "fb_publish_off"]);
    const v = await view(jobId);
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.deepEqual([v.nodes[2]!.state, v.nodes[2]!.reason], ["blocked", "permission"]);
    assert.ok(h.sent.some((t) => /⏸ Em dừng/.test(t)));
  });

  // [2026-10-21 11:03 AM Johnny Chu - Chu Hoàng Anh] Q1.7 C1 (D125-16): the job no longer ENDS when the owner is asked — it waits (quest-gate.test.ts covers the answers)
  // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-16 (R-ONE-ASK, replaces D125-1/13 "ask after 2 rounds"): never a third fix AND never a mid-run question —
  // the version is kept, the doubt is the stated limitation in the ONE final message
  it("Q1-R5 a product still wrong after the second round is never fixed a third time: no mid-run question — kept with its doubt stated as a limitation, the chain finishes", async () => {
    const h = harness({
      steps: { viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_dddddddddddddddddddddddd", mediaId: "cm_dddddddddddddddddddddddd", name: "b.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_000000000002", v: 1 }] })] },
      reviews: { viet_word: ["fix", "fix"] },
    });
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    const final = await waitFinal(jobId);
    assert.ok(["completed_verified", "completed_partial"].includes(final), final);
    assert.deepEqual(h.calls.filter((c) => c.startsWith("viet_word")), ["viet_word#1", "viet_word#2"]);
    const v = await view(jobId);
    assert.deepEqual(Q.questViewProblems(v), [], JSON.stringify({ final, nodes: v.nodes.map((n) => [n.step_id, n.state, n.reason, n.review]), assemble: v.assemble, status: v.status }));
    assert.equal(v.gate ?? null, null, "no question is open");
    assert.ok(!h.sent.some((t) => /^⏸ /.test(t) || /em cần Boss quyết/.test(t)), h.sent.join(" | "));
    const end = h.sent.find((t) => /^(✅ Xong việc|◐ Việc) «/.test(t)) ?? "";
    assert.match(end, /Giới hạn: /, `the doubt is said once, in the final message — ${JSON.stringify(h.sent)}`);
    assert.ok(await mapSays(jobId, /dùng bản hiện tại, ghi giới hạn/));
  });

  // [2026-10-21 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B13 @scoreboard:review_fail_closed — the reviewer's model breaks: the step is NOT passed
  it("Q127-B13 a reviewer that cannot judge (model error) never passes the step: finished but unverified, said plainly, the job ends partial", async () => {
    const h = harness({
      steps: { viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_ffffffffffffffffffffffff", mediaId: "cm_ffffffffffffffffffffffff", name: "u.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_000000000009", v: 1 }] })] },
    });
    const pass = h.deps.review;
    h.deps.review = async (i) => (i.stepId === "viet_word" ? Rv.buildReview(null, { ...i, modelName: "test", now: () => new Date() }) : pass(i));
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_partial");
    const row = await Db.getDb().get<{ status: string; error_code: string }>("SELECT status, error_code FROM assistant_job_steps WHERE job_id = ? AND step_id = 'viet_word'", [jobId]);
    assert.deepEqual([row!.status, row!.error_code], ["submitted_unverified", "review_unsure"]);
    const v = await view(jobId);
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.deepEqual([v.nodes[1]!.state, v.nodes[1]!.reason, v.nodes[1]!.review?.verdict], ["done", "unverified", "unsure"]);
    assert.ok(!h.sent.some((t) => /◐ Xong — chưa soát được/.test(t)), "D128-16: quiet mid-run");
    assert.ok(await mapSays(jobId, /◐ Xong — chưa soát được/));
    const end = h.sent.find((t) => /◐ Việc «/.test(t)) ?? "";
    assert.ok(end && !/👍/.test(end), `D128-18: a partial result never asks for 👍 / 👎 — ${end}`);
  });

  // [2026-10-21 10:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 — format-only fix round (case job_mvi8i501f90458d7b07f: a full re-run of research only to fix <ket_qua>)
  it("Q127-FMT a research step whose answer lacks the <ket_qua> block is fixed by ONE tool-less format call — the step does not run again", async () => {
    const answer = "Em tìm được 2 nghiên cứu: Bài A (https://pubmed.example/a) và Bài B (https://pubmed.example/b).";
    const h = harness({ steps: { tim_nghien_cuu: [() => ok({ text: answer, toolOutputs: ["kết quả: https://pubmed.example/a · https://pubmed.example/b"] })] } });
    const asked: string[][] = [];
    h.deps.formatFix = async (i) => {
      asked.push([...i.problems]);
      const data = { sources: [{ title: "Bài A", url: "https://pubmed.example/a", finding: "x" }, { title: "Bài B", url: "https://pubmed.example/b", finding: "y" }] };
      return { text: `<ket_qua>${JSON.stringify({ summary: "2 nguồn", data })}</ket_qua>`, in: 900, out: 120, ms: 5 };
    };
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    await waitFinal(jobId);
    assert.deepEqual(h.calls.filter((c) => c.startsWith("tim_nghien_cuu")), ["tim_nghien_cuu#1"], "no full re-run");
    assert.deepEqual(asked, [["data_missing"]]);
    const tr = (await Js.attemptTraces(jobId)).find((a) => a.step_id === "tim_nghien_cuu");
    assert.deepEqual(tr?.trace?.gate.codes.slice(0, 2), ["format_fix", "data_missing"]);
    assert.ok((h.seenPrompts["viet_word"] ?? [])[0]?.includes("https://pubmed.example/a"), "step 2 gets the structured sources");
  });

  it("Q127-FMT2 a format call that INVENTS a link is refused: the step runs again as before", async () => {
    const h = harness({ steps: { tim_nghien_cuu: [() => ok({ text: "Em tìm được 1 nghiên cứu: Bài A.", toolOutputs: ["kết quả: Bài A"] }), () => ok({ text: KQ("1 nguồn", 1) })] } });
    h.deps.formatFix = async () => ({ text: `<ket_qua>${JSON.stringify({ summary: "1 nguồn", data: { sources: [{ title: "Bài A", url: "https://bia.example/x", finding: "x" }] } })}</ket_qua>`, in: 1, out: 1, ms: 1 });
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    await waitFinal(jobId);
    assert.deepEqual(h.calls.filter((c) => c.startsWith("tim_nghien_cuu")), ["tim_nghien_cuu#1", "tim_nghien_cuu#2"]);
  });

  // [2026-10-21 10:29 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B15/B16 — hand-over record + 24 h feedback window
  it("Q127-FB the final message asks for feedback; the hand-over sits in the assemble checkpoint; '3 thiếu bảng' within 24 h is kept as a lesson + one journal row", async () => {
    const F = await import("./quest-feedback.js");
    const h = harness({ steps: { tim_nghien_cuu: [() => ok({ text: KQ("2 nguồn", 2) })], viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_gggggggggggggggggggggggg", mediaId: "cm_gggggggggggggggggggggggg", name: "fb.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_00000000000a", v: 1 }] })] } });
    const journaled: { key: string; kind: string }[] = [];
    h.deps.journalRecord = async (_s, e) => (journaled.push({ key: e.key, kind: e.kind }), 9200);
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    await waitFinal(jobId);
    assert.ok(h.sent.at(-1)?.includes(F.FEEDBACK_ASK), "the last message asks 1 👍 · 2 👎 · 3 sửa");
    const win = await F.findOpenFeedback(T, "100015", "4183920012345");
    assert.equal(win?.jobId, jobId);
    const seed = { tenantId: T, accountId: "100015", threadId: "4183920012345", userRef: OWNER };
    const fix = F.classifyFeedback("3 thiếu bảng liều lượng");
    assert.deepEqual(fix, { verdict: "fix", text: "thiếu bảng liều lượng" });
    assert.match((await F.recordFeedback(seed, jobId, fix!, h.deps))!, /bài học/);
    assert.deepEqual(journaled.at(-1), { key: `fb:${jobId}:1`, kind: "job.feedback" });
    assert.equal(await F.findOpenFeedback(T, "100015", "4183920012345"), null, "a fix closes the window");
    const asm = (await Js.getSteps(jobId)).find((s) => s.step_id === "assemble")!;
    const data = Js.stepCheckpointOf(asm)!.output.data as { handoff: { contract: string; products: string[] }; feedback: { items: { verdict: string; lesson: string }[] } };
    assert.equal(data.handoff.contract, "handoff@1.0.0");
    assert.ok(data.handoff.products.some((p) => p.includes("fb.docx")));
    assert.equal(data.feedback.items[0]!.verdict, "fix");
    assert.match(data.feedback.items[0]!.lesson, /thiếu bảng liều lượng/);
  });

  it("Q127-FB2 feedback words: short fixed words only; a long message or another question is not feedback", async () => {
    const F = await import("./quest-feedback.js");
    for (const t of ["1", "👍", "tốt", "ok em", "cảm ơn em nhé"]) assert.equal(F.classifyFeedback(t)?.verdict, "up", t);
    for (const t of ["2", "👎", "chưa được", "sai rồi"]) assert.equal(F.classifyFeedback(t)?.verdict, "down", t);
    assert.equal(F.classifyFeedback("sửa lại phần kết luận cho gọn")?.verdict, "fix");
    assert.equal(F.classifyFeedback("em làm thêm cho anh một file Excel tổng hợp nhé"), null);
    assert.equal(F.classifyFeedback("mai mấy giờ họp"), null);
    assert.equal(F.classifyFeedback(""), null);
  });

  // [2026-10-21 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B14 — replan that really happens (@scoreboard:replan_handled)
  const replanJson = (group: string, what: string) => JSON.stringify({ checks: [{ id: "dung_viec", ask: "Đủ phần chủ nhờ chưa?", result: "fail", note: "thiếu số liệu liều lượng" }], verdict: "replan", group, fix: what });
  it("Q127-RP1 @scoreboard:replan_handled the reviewer says work is missing ⇒ code adds ONE step of that group before the Word step, the Word step depends on it and runs again with its result", async () => {
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const file = (k: string, v: number) => ({ outputId: `co_${k.repeat(24)}`, mediaId: `cm_${k.repeat(24)}`, name: `dd v${v}.docx`, mime: docx, family: "fv_00000000000b", v });
    const h = harness({
      steps: {
        tim_nghien_cuu: [() => ok({ text: KQ("2 nguồn", 2) })],
        research_them1: [() => ok({ text: KQ("1 nguồn liều lượng", 1) })],
        viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [file("h", 1)] }), () => ok({ toolsOk: ["create_word_document"], files: [file("i", 2)] })],
      },
    });
    const offered: (readonly string[] | undefined)[] = [];
    const answers = [replanJson("research", "Tra liều lượng khuyến nghị cho người tiểu đường"), reviewJson("pass")];
    h.deps.review = async (i) => {
      if (i.stepId === "viet_word") offered.push(i.replanGroups);
      return Rv.buildReview(i.stepId === "viet_word" ? answers.shift()! : reviewJson("pass"), { ...i, modelName: "test", now: () => new Date() });
    };
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified", h.sent.join(" | "));
    assert.ok(offered[0]?.includes("research"), "round 1 is offered the groups");
    assert.equal(offered[1], undefined, "round 2 is never offered a replan");
    assert.deepEqual(h.calls, ["tim_nghien_cuu#1", "viet_word#1", "research_them1#1", "viet_word#2"]);
    const raw = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]);
    const q = R.loadQuest(raw!.contract_json, T)!;
    assert.deepEqual(q.plan.steps.map((x) => `${x.n}:${x.id}`), ["1:tim_nghien_cuu", "2:research_them1", "3:viet_word"]);
    assert.equal(q.plan.steps[1]!.agent.executor, "research.paper.search", "code picks the group's executor the plan already uses");
    assert.ok(q.plan.steps[2]!.depends_on.includes("research_them1"));
    assert.equal(q.contract.plan_ref?.round, 1);
    assert.deepEqual(Q.jobMatchesPlan(q.contract, q.plan), [], "the stored contract matches the new plan");
    assert.deepEqual((await Js.getSteps(jobId)).map((x) => `${x.position}:${x.step_id}`).filter((x) => !x.endsWith("assemble")), ["0:tim_nghien_cuu", "1:research_them1", "2:viet_word"], "rows after the added one moved down one position");
    assert.ok(!h.sent.some((t) => /Em thêm bước 2: Tra liều lượng/.test(t)), "D128-16: the replan notice is quiet in the chat");
    assert.ok(await mapSays(jobId, /thêm bước «Tra liều lượng/), "…the Map says it");
    assert.match(h.seenPrompts["viet_word"]![1]!, /Em vừa thêm bước 2 để: Tra liều lượng/);
    assert.match(h.seenPrompts["viet_word"]![1]!, /1 nguồn liều lượng/, "the Word step reads the added step's result");
    const v = await view(jobId);
    assert.equal(v.repairs, 1);
    assert.equal(v.nodes.length, 3 + 0, "the Map shows the added node");
    const added = v.nodes.find((x) => x.step_id === "research_them1");
    assert.equal(added?.n, 2);
    assert.match(added?.handoff ?? "", /id="research_them1" buoc="2"/, "once done, the added node hands off like any other (one renderer, its new number)");
  });

  it("Q127-RP2 @scoreboard:replan_handled no replan when code refuses: unknown group or round 2 ⇒ a plain fix; limit / full plan ⇒ the plan is unchanged", async () => {
    const Rp = await import("./quest-replan.js");
    const base = { jobId: "job_aaaaaaaaaaaaaaaaaaaa", stepId: "viet_word", goal: "g", task: "t", artifactRef: null, version: null, content: "x", modelName: "m", now: () => new Date() };
    assert.equal(Rv.buildReview(replanJson("xyz", "làm gì đó"), { ...base, round: 1, replanGroups: ["research"] }).verdict, "fix", "a group not offered");
    assert.equal(Rv.buildReview(replanJson("research", "tra thêm"), { ...base, round: 1 }).verdict, "fix", "no groups offered");
    const r1 = Rv.buildReview(replanJson("research", "tra thêm"), { ...base, round: 1, replanGroups: ["research"] });
    assert.equal(r1.verdict, "replan");
    assert.deepEqual(r1.fixes.map((f) => [f.kind, f.group, f.step_id]), [["add_step", "research", "viet_word"]]);
    assert.equal(Rv.buildReview(replanJson("research", "tra thêm"), { ...base, round: 2, replanGroups: ["research"] }).verdict, "ask_owner", "round 2: a replan is a fix ⇒ the owner");
    assert.equal(Rv.buildReview(replanJson("research", "tra thêm"), { ...base, stepId: "assemble", round: 1, replanGroups: ["research"] }).verdict, "ask_owner");
    const executors = Ex.loadExecutorRegistry().executors;
    const C = await import("./quest-catalog.js");
    const cat = C.questCatalog(executors, new Set(executors.flatMap((e) => e.cell_tools)));
    const h = harness({ steps: {} });
    const { jobId } = await start(SW1, h.deps);
    const raw = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]);
    const q = R.loadQuest(raw!.contract_json, T)!;
    const fix = { group: "research", instruction: "tra thêm" };
    assert.equal(Rp.replanPlan(q.plan, "viet_word", fix, cat, Q.PLAN_MAX_REPAIRS).ok, false);
    assert.deepEqual(Rp.replanPlan(q.plan, "viet_word", fix, cat, Q.PLAN_MAX_REPAIRS), { ok: false, code: "replan_limit" });
    assert.deepEqual(Rp.replanPlan(q.plan, "viet_word", { group: "khong_co", instruction: "x" }, cat, 0), { ok: false, code: "group_not_in_catalog" });
    const full = { ...q.plan, steps: Array.from({ length: Q.PLAN_MAX_STEPS }, (_, k) => ({ ...q.plan.steps[0]!, id: `s${k}`, n: k + 1, depends_on: [] })) };
    assert.deepEqual(Rp.replanPlan(full, "s0", fix, cat, 0), { ok: false, code: "plan_full" });
    assert.equal(Rp.executorForGroup(cat, "research")?.id, "web.search.run", "a plan without a finder of the group gets the general one");
    const ok1 = Rp.replanPlan(q.plan, "viet_word", fix, cat, 0);
    assert.ok(ok1.ok && Rp.replanContract(q.contract, ok1.plan, ok1.added, cat, 0, {}) !== null);
  });

  // [2026-10-21 11:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-C3 — 👍 / 👎 / "sửa…" from the Quest Map (quest-view@1.5.0 feedback box + POST /wp/composio/quest/feedback)
  it("Q127-FB3 the Map asks ONCE on a finished job: the view says open; only the job's owner may answer; fix needs words; a second answer is refused", async () => {
    const h = harness({ steps: { tim_nghien_cuu: [() => ok({ text: KQ("2 nguồn", 2) })], viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_jjjjjjjjjjjjjjjjjjjjjjjj", mediaId: "cm_jjjjjjjjjjjjjjjjjjjjjjjj", name: "map.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_00000000000c", v: 1 }] })] } });
    const { jobId } = await start(SW1, h.deps);
    const post = (ref: string, body: Record<string, unknown>) => ctx.app.request("/wp/composio/quest/feedback", { method: "POST", headers: hdr(T, { "x-bizcity-user-ref": ref }), body: JSON.stringify({ job_id: jobId, ...body }) });
    assert.equal((await post(OWNER, { verdict: "up" })).status, 409, "a job not finished has no feedback yet");
    await R.runQuestJob(T, jobId, h.deps);
    await waitFinal(jobId);
    const v0 = await view(jobId);
    assert.equal(v0.contract, v0.nodes.some((n) => n.gates) ? "quest-view@1.7.0" : "quest-view@1.5.0"); // S128-B15: the gate ladder makes it 1.7
    assert.equal(v0.feedback?.open, true);
    assert.deepEqual(v0.feedback?.items, []);
    assert.deepEqual(Q.questViewProblems(v0), []);
    assert.equal((await post("2".repeat(64), { verdict: "up" })).status, 404, "only the person who gave the job");
    assert.equal((await post(OWNER, { verdict: "fix" })).status, 400, "fix needs words");
    assert.equal((await post(OWNER, { verdict: "up", text: "rất tốt" })).status, 400, "words only with fix");
    assert.equal((await post(OWNER, { verdict: "boom" })).status, 400);
    const r = await post(OWNER, { verdict: "fix", text: "thiếu bảng liều lượng" });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { verdict: string }).verdict, "fix");
    const v1 = await view(jobId);
    assert.equal(v1.feedback?.open, false, "the buttons hide once an answer is stored");
    assert.deepEqual(v1.feedback?.items.map((x) => [x.verdict, x.source]), [["fix", "map"]]);
    assert.equal(JSON.stringify(v1).includes("liều lượng"), false, "the view carries verdicts, never the words");
    assert.equal((await post(OWNER, { verdict: "up" })).status, 409, "no second vote");
    // the site keeps the NEWEST snapshot: the completed event already had the open box; the vote sends one more (status stays final)
    const evs = (await Db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = 'job_event' AND payload LIKE ?", [`%${jobId}%`])).map((r) => JSON.parse(r.payload) as { seq: number; kind: string; status: string; quest?: { feedback?: { open: boolean } } }).sort((a, b) => a.seq - b.seq);
    const done = evs.find((e) => e.kind === "completed");
    assert.equal(done?.quest?.feedback?.open, true, "the completed snapshot shows the buttons");
    assert.deepEqual([evs.at(-1)?.kind, evs.at(-1)?.status, evs.at(-1)?.quest?.feedback?.open], ["progressed", "completed_verified", false], "after the vote the newest snapshot hides them");
    assert.deepEqual(Q.questViewProblems({ ...v1, feedback: { ...v1.feedback!, open: true } }), ["feedback_open_after_answer"]);
    assert.deepEqual(Q.questViewProblems({ ...v1, status: "running" }), v1.final_output ? ["feedback_before_done", "final_output_before_done"] : ["feedback_before_done"]); // S128-B15: a finished job also carries final_output (1.7)
  });

  // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B19 — found by scripts/quest-load.ts: a 429 on a step run alone ended the whole job
  it("Q127-429 a step run alone that meets a 429 waits and runs again (≤ 2 times); the job is verified, not failed", async () => {
    const limited = () => ok({ ok: false, text: "", toolsOk: [], toolOutputs: [], errorCode: R.RATE_LIMITED });
    const h = harness({ steps: { tim_nghien_cuu: [limited, () => ok({ text: KQ("2 nguồn", 2) })], viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_kkkkkkkkkkkkkkkkkkkkkkkk", mediaId: "cm_kkkkkkkkkkkkkkkkkkkkkkkk", name: "r.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_00000000000d", v: 1 }] })] } });
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls.filter((c) => c.startsWith("tim_nghien_cuu")), ["tim_nghien_cuu#1", "tim_nghien_cuu#2"]);
    assert.ok(h.slept.includes(R.RATE_BACKOFF_MS), "waited before the retry");
    assert.equal(h.sent.some((t) => /Em dừng việc này/.test(t)), false);
  });

  // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B26 — a job a staff member gives never plans an outside send / money step
  it("Q127-STAFF a staff job has no R2 / R3 executor in its catalog: 'post to the Fanpage' gets no plan; the owner's same request does", async () => {
    const h = harness({ steps: {} });
    const executors = Ex.loadExecutorRegistry().executors;
    const base = { tenantId: T, accountId: "100015", userRef: OWNER, text: "viết bài, tạo ảnh, đăng Fanpage", recent: [], tasks: [], executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(SW2), modelName: "test-plan", deps: h.deps, autoRun: false };
    turn++;
    const staff = await St.startQuest({ ...base, threadId: "4183920099001", turnRef: `zh-test:${turn}`, role: "staff" });
    assert.equal(staff, null, "the plan needs fb.post.create_photo (R2) ⇒ no runnable plan for staff");
    turn++;
    const owner = await St.startQuest({ ...base, threadId: "4183920099002", turnRef: `zh-test:${turn}` });
    assert.ok(owner, "the owner gets the job");
  });

  // [2026-10-22 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B15 — quest-view@1.7.0: the gate ladder + worker per node, the final output of the job
  it("Q128-V17 a finished job's view carries each step's five gate layers (G1…G5) with its worker, and the job's final output (schema + time, no XML)", async () => {
    const h = harness({ steps: { tim_nghien_cuu: [() => ok({ text: KQ("2 nguồn", 2) })], viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_llllllllllllllllllllllll", mediaId: "cm_llllllllllllllllllllllll", name: "v17.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_00000000000e", v: 1 }] })] } });
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified", h.sent.join(" | "));
    const v = await view(jobId);
    assert.equal(v.contract, "quest-view@1.7.0");
    assert.deepEqual(Q.questViewProblems(v), []);
    for (const n of v.nodes) {
      assert.deepEqual(n.gates?.map((g) => g.g), ["G1", "G2", "G3", "G4", "G5"], n.step_id);
      assert.ok(n.gates!.every((g) => g.r !== "fail" && g.r !== "refuse"), JSON.stringify(n.gates));
    }
    assert.deepEqual(v.nodes.map((n) => n.worker), ["researcher", "writer"]);
    assert.match(v.final_output?.schema_id ?? "", /^[a-z]/, "final-output@1 of the job (plan@2 final_output)");
    assert.equal(JSON.stringify(v).includes("<ket_qua_cuoi"), false, "the view never carries the final XML");
    assert.deepEqual(Q.questViewProblems({ ...v, nodes: v.nodes.map((n, k) => (k === 0 ? { ...n, gates: undefined } : n)) }).filter((p) => p.endsWith("worker_without_gates")), ["tim_nghien_cuu:worker_without_gates"]);
  });

  // [2026-10-22 04:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S127-SK8 — a lesson goes to the client skill the job followed (site skills.lesson), never into the skill
  it("Q128-SK8 '3 thiếu bảng' on a job that followed a skill ⇒ ONE skills.lesson with the owner's words + the job; a 👍, or a job with no skill, sends none", async () => {
    const F = await import("./quest-feedback.js");
    const h = harness({ steps: { tim_nghien_cuu: [() => ok({ text: KQ("2 nguồn", 2) })], viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_mmmmmmmmmmmmmmmmmmmmmmmm", mediaId: "cm_mmmmmmmmmmmmmmmmmmmmmmmm", name: "sk8.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_00000000000f", v: 1 }] })] } });
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    await waitFinal(jobId);
    const seed = { tenantId: T, accountId: "100015", threadId: "4183920012345", userRef: OWNER };
    const sent: { name: string; lesson: string; job_ref: string }[] = [];
    const deps = { journalRecord: async () => 9300, skillLesson: async (_s: unknown, e: { name: string; lesson: string; job_ref: string }) => (sent.push(e), true) };
    await F.recordFeedback(seed, jobId, { verdict: "fix", text: "thiếu bảng liều lượng" }, deps);
    assert.deepEqual(sent, [], "a job with no skill sends no lesson");
    const raw = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]);
    const c = JSON.parse(raw!.contract_json) as { inputs: Record<string, unknown> };
    c.inputs.skill = { plan: { name: "dinh-duong" } };
    await Db.getDb().run("UPDATE assistant_jobs SET contract_json = ? WHERE job_id = ?", [JSON.stringify(c), jobId]);
    assert.equal(await F.skillOfJob(T, jobId), "dinh-duong");
    await F.recordFeedback(seed, jobId, { verdict: "up", text: "" }, deps);
    await F.recordFeedback(seed, jobId, { verdict: "fix", text: "thiếu bảng liều lượng" }, deps);
    assert.deepEqual(sent, [{ name: "dinh-duong", lesson: "thiếu bảng liều lượng", job_ref: jobId }]);
  });

  // ca thật 2026-10-20: file đã lên site (outbox sent) nhưng bước chỉ có file_version — bộ chạy không chờ dòng journal của client
  it("Q1-R7 the client's journal row arrives late (3rd ask): the job waits for it before deciding, the step is proven, the job ends completed_verified", async () => {
    const h = harness({
      steps: { viet_word: [() => ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_eeeeeeeeeeeeeeeeeeeeeeee", mediaId: "cm_eeeeeeeeeeeeeeeeeeeeeeee", name: "c.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_000000000003", v: 1 }] })] },
      journalLate: 2,
    });
    const { jobId } = await start(SW1, h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified");
    assert.ok(h.asks() >= 3, "asked again after the first misses");
    assert.ok(h.slept.length >= 1 && h.slept.every((ms) => ms === R.QUEST_JOURNAL_WAIT_MS));
    const row = (await Js.getSteps(jobId)).find((x) => x.step_id === "viet_word")!;
    assert.ok((JSON.parse(row.evidence_json) as { kind: string }[]).some((e) => e.kind === "journal_row"));
    assert.ok(Js.stepCheckpointOf(row)!.output.evidence_ref.includes("out:co_eeeeeeeeeeeeeeeeeeeeeeee"), "the checkpoint keeps which output is the product");
    assert.equal(h.sent.some((t) => /còn thiếu bằng chứng: journal_row/.test(t)), false, "a row not written YET is not shown as missing");
  });

  it("Q1-R6 the same message twice never makes two jobs", async () => {
    const h = harness({ steps: {} });
    turn--; // reuse the previous turn ref
    const a = await start(SW1, h.deps);
    turn--;
    const b = await start(SW1, h.deps);
    assert.equal(a.jobId, b.jobId);
    assert.match(b.ack!, /đang làm rồi/);
  });

  // [2026-10-20 11:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.6 — case 2026-10-20 23:28: the Word file of attempt 1 reached Zalo before its review asked a fix
  it("Q1-R8 a reviewed product step HOLDS its files: v1 (review: fix) is never sent, only the accepted v2 — after the step's ✔ line; every attempt start reaches the Map", async () => {
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const holds: Record<string, boolean[]> = {};
    const seen = (i: import("./quest-runner.js").StepRunInput) => (holds[i.step.id] ??= []).push(!!i.hold);
    const h = harness({
      steps: {
        tim_nghien_cuu: [(i) => (seen(i), ok({ text: KQ("6 nguồn.", 6), toolsOk: ["search_scholar"] }))],
        viet_word: [
          (i) => (seen(i), ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_f1f1f1f1f1f1f1f1f1f1f1f1", mediaId: "cm_f1f1f1f1f1f1f1f1f1f1f1f1", name: "tong-hop v1.docx", mime: docx, family: "fv_000000000008", v: 1 }] })),
          (i) => (seen(i), ok({ toolsOk: ["create_word_document"], files: [{ outputId: "co_f2f2f2f2f2f2f2f2f2f2f2f2", mediaId: "cm_f2f2f2f2f2f2f2f2f2f2f2f2", name: "tong-hop v2.docx", mime: docx, family: "fv_000000000008", v: 2 }] })),
        ],
      },
      reviews: { viet_word: ["fix", "pass"] },
    });
    const delivered: string[] = [];
    h.deps.deliver = async (_s, files) => {
      for (const x of files) delivered.push(x.name);
      h.sent.push(`[file] ${files.map((x) => x.name).join(",")}`);
      return true;
    };
    const { jobId } = await start(SW1, h.deps);
    const seqOf = async () => (await Db.getDb().get<{ event_seq: number }>("SELECT event_seq FROM assistant_jobs WHERE job_id = ?", [jobId]))!.event_seq;
    const seq0 = await seqOf();
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal(await waitFinal(jobId), "completed_verified");
    assert.deepEqual(holds, { tim_nghien_cuu: [false], viet_word: [true, true] }, "only the reviewed product step is held");
    assert.deepEqual(delivered, ["tong-hop v2.docx"], "the version the review rejected never reaches the chat");
    // D128-16: the fix round and the step report are on the Quest Map only; the chat gets the accepted file, then the one result
    assert.ok(!h.sent.some((t) => /↺ Em đọc lại|✔ Bước 2\/2 xong/.test(t)), h.sent.join(" | "));
    assert.ok(await mapSays(jobId, /Em sửa xong mới gửi file cho anh/));
    const fileAt = h.sent.indexOf("[file] tong-hop v2.docx");
    const endAt = h.sent.findIndex((t) => /✅ Xong việc/.test(t));
    assert.ok(fileAt >= 0 && fileAt < endAt, h.sent.join(" | "));
    assert.ok((await seqOf()) - seq0 >= 6, "each of the 3 attempts starts with an event, plus the settle / fix / completed events");
  });

  it("Q1-R9 chat lines are cut at a word, never inside it", () => {
    assert.equal(R.clipWords("ưu tiên nguồn và thông tin thư mục", 13), "ưu tiên nguồn…");
    assert.equal(R.clipWords("Đã xác định 5 nguồn. Hướng dẫn ACG (Singal và cộng sự, 2025), hướng dẫn AASLD (Lai và cộng sự, 2026)", 70), "Đã xác định 5 nguồn. Hướng dẫn ACG (Singal và cộng sự, 2025), hướng…");
    assert.equal(R.clipWords("ngắn", 10), "ngắn");
  });
});
