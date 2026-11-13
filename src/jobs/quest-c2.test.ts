import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-21 11:21 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 (doc 30 §4.3, §10; Q125-13/17) — the owner and a RUNNING job: status / cancel / notes
// applied at the next step boundary (or one more round of the product step), "em tạm hiểu" asks from the planner (ack, contract, view), answers from the
// Quest Map (open question + asks; only the person who gave the job), and the chat-turn file lock.

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let I: typeof import("./quest-inbox.js");
let P: typeof import("./quest-planner.js");
let Q: typeof import("./quest-contracts.js");
let Js: typeof import("./job-store.js");
let Rv: typeof import("./quest-review.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef04";
const OTHER = "1111111111111111111111111111111111111111111111111111111111111111";
const T = 4467;
const ACC = "100032";
let thread = 4183920012600;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  I = await import("./quest-inbox.js");
  P = await import("./quest-planner.js");
  Q = await import("./quest-contracts.js");
  Js = await import("./job-store.js");
  Rv = await import("./quest-review.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => {
  I.resetQuestInbox();
  await ctx.close();
});

const PLAN = {
  goal: "Tổng hợp nghiên cứu dinh dưỡng gan thành file Word",
  steps: [
    { id: "tim_nghien_cuu", do: "Tìm nghiên cứu mới về dinh dưỡng cho người bệnh gan giai đoạn cuối", executor: "research.paper.search", out: "nghien_cuu" },
    { id: "tao_file_word", do: "Viết file Word tổng hợp có trích nguồn từ bước 1", executor: "document.write.create", in: ["nghien_cuu"], out: "file_word", depends_on: ["tim_nghien_cuu"] },
  ],
  assemble: { do: "Gửi file Word vào chat", deliver: "file" },
  missing: [
    { q: "Đối tượng đọc", suggest: "người nhà chăm bệnh nhân" },
    { q: "Độ dài", suggest: "khoảng 2 trang" },
  ],
};
// R-PROMPT-CHAIN PC-3: research answers carry structured sources
const KQ = (summary: string, n: number): string => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Nghiên cứu ${k + 1}`, authors: ["Tác giả"], year: "2025", doi: `10.1000/x${k + 1}`, finding: "Khuyến nghị chính" })) } })}</ket_qua>`;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function harness(o: { during?: Record<string, (attempt: number, jobId: string) => Promise<void>> } = {}) {
  const sent: string[] = [];
  const prompts: Record<string, string[]> = {};
  const deps: import("./quest-runner.js").QuestDeps = {
    runStep: async (i) => {
      (prompts[i.step.id] ??= []).push(i.prompt);
      await o.during?.[i.step.id]?.(i.attempt, i.jobId);
      if (i.step.id === "tao_file_word") return { ok: true, text: "Bản Word.", toolsOk: ["create_word_document"], toolsFailed: [], toolOutputs: ["ok"], files: [{ outputId: `co_${String(i.attempt).repeat(24)}`, mediaId: `cm_${String(i.attempt).repeat(24)}`, name: `tong-hop v${i.attempt}.docx`, mime: DOCX, family: "fv_0000000000bb", v: i.attempt }], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } };
      return { ok: true, text: KQ("6 nguồn.", 6), toolsOk: ["search_scholar"], toolsFailed: [], toolOutputs: ["ACG 2025"], files: [], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } };
    },
    review: async (i) => Rv.buildReview(JSON.stringify({ checks: [{ id: "dung_viec", ask: "Đúng việc?", result: "pass", note: "" }], verdict: "pass", fix: null }), { ...i, modelName: "test", now: () => new Date() }),
    contentOf: async () => ({ text: "nội dung" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9600 + n])),
    journalRecord: async () => 9700,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    deliver: async () => true,
    sleep: async () => {},
    now: () => Date.now(),
  };
  return { deps, sent, prompts };
}

/** `card`: the job waits at its ONE confirm card (R-ONE-ASK D128-14) instead of being run by the test */
async function startJob(deps: import("./quest-runner.js").QuestDeps, o: { card?: boolean } = {}): Promise<{ jobId: string; ack: string; threadId: string }> {
  const threadId = String(thread++);
  const executors = Ex.loadExecutorRegistry().executors;
  const ack = await St.startQuest({
    tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-c2:${threadId}`, text: "tìm nghiên cứu dinh dưỡng gan rồi làm file word", recent: [], tasks: [], requester: "Hoàng Anh",
    executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "test-plan", deps, ...(o.card ? {} : { autoRun: false }),
  });
  const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  return { jobId: row!.job_id, ack: ack!, threadId };
}
const statusOf = async (jobId: string) => (await Db.getDb().get<{ status: string; failure_code: string; contract_json: string }>("SELECT status, failure_code, contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]))!;
const mapSays = async (jobId: string, re: RegExp): Promise<boolean> => (await import("./quest-log.js")).questLogOf(jobId, 40).some((l) => re.test(l.text));

describe("PHASE-0.125 Q1.7 C2 — the owner and a running job", () => {
  it("C2-1 messages while the job runs are read without a model: status / cancel / ack / maybe", () => {
    for (const t of ["tới đâu rồi em", "xong chưa", "đang làm gì đấy", "tiến độ sao rồi"]) assert.equal(I.classifyRunningText(t), "status", t);
    for (const t of ["huỷ việc", "dừng lại", "thôi"]) assert.equal(I.classifyRunningText(t), "cancel", t);
    for (const t of ["ok", "cảm ơn em", "thanks em"]) assert.equal(I.classifyRunningText(t), "ack", t);
    assert.equal(I.classifyRunningText("thêm phần thực đơn mẫu cho người ăn chay nhé"), "maybe");
  });

  it("C2-2 the planner's 'missing' ⇒ ≤ 3 asks with the assumption in use: in the ack (R-ASK-SUGGEST), the contract, every step prompt and quest-view@1.2.0", async () => {
    assert.deepEqual(P.missingOf(JSON.stringify(PLAN)).map((a) => a.id), ["m1", "m2"]);
    assert.deepEqual(P.missingOf('{"missing":[{"q":"","suggest":"x"},{"q":"a"}]}'), [], "malformed items are dropped");
    const h = harness();
    const { jobId, ack } = await startJob(h.deps);
    assert.match(ack, /\*\*Em tạm hiểu\*\* \(khác thì Boss sửa trên bản đồ việc hoặc nhắn em\):\n• Đối tượng đọc: người nhà chăm bệnh nhân\n• Độ dài: khoảng 2 trang/); // W6-13: Markdown + "Boss"
    await R.runQuestJob(T, jobId, h.deps);
    assert.match(h.prompts.tim_nghien_cuu![0]!, /<gia_dinh>\n- Đối tượng đọc: người nhà chăm bệnh nhân \(em tạm hiểu\)/);
    const q = R.loadQuest((await statusOf(jobId)).contract_json, T)!;
    const v = (await R.questViewOf(T, jobId, q))!;
    assert.match(v.contract, /^quest-view@1.[234567].0$/); // PHASE-0.127 S127-B7: a view whose steps have link-traces is quest-view@1.3.0 (1.2 + traces) — both carry this block
    assert.equal(v.asks?.length, 2);
    assert.deepEqual(Q.questViewProblems(v), []);
  });

  it("C2-3 a note added while step 1 runs goes into step 2's prompt; a note added while the product step runs makes ONE more round of it", async () => {
    const h = harness({
      during: {
        tim_nghien_cuu: async (_a, jobId) => void (await R.addQuestNote(T, jobId, "ưu tiên nguồn tiếng Việt", new Date().toISOString())),
        tao_file_word: async (a, jobId) => {
          if (a === 1) await R.addQuestNote(T, jobId, "thêm thực đơn mẫu một ngày", new Date().toISOString());
        },
      },
    });
    const { jobId } = await startJob(h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    assert.equal((await statusOf(jobId)).status, "completed_verified");
    assert.match(h.prompts.tao_file_word![0]!, /<ghi_chu_chu>\n- ưu tiên nguồn tiếng Việt\n<\/ghi_chu_chu>/);
    assert.equal(h.prompts.tao_file_word!.length, 2, "one extra round for the late note");
    assert.match(h.prompts.tao_file_word![1]!, /Chủ nhắn thêm trong lúc em làm: thêm thực đơn mẫu một ngày/);
    // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] D128-16: quiet mid-run — the extra round is said on the Quest Map, not in the chat
    assert.ok(await mapSays(jobId, /^🔄 Em áp ý Boss vừa nhắn — bước 2\/2/));
    assert.ok(!h.sent.some((t) => t.startsWith("🔄")), h.sent.join(" | "));
  });

  it("C2-4 'tới đâu rồi' is answered from the job rows; 'huỷ' cancels the running job", async () => {
    const h = harness();
    const { jobId } = await startJob(h.deps);
    assert.match((await I.handleRunningReply(T, jobId, "tới đâu rồi em", h.deps))!, /^🔄 Việc «Tổng hợp nghiên cứu dinh dưỡng gan thành file Word» đang làm bước 1\/2: .*\(xong 0\/2\)\. Em báo ngay khi xong\. \(không cần trả lời\)$/);
    assert.equal(await I.handleRunningReply(T, jobId, "thêm phần thực đơn mẫu cho người ăn chay nhé", h.deps), null, "words are for the model to sort (note vs other topic)");
    assert.match((await I.handleRunningReply(T, jobId, "huỷ việc", h.deps))!, /^⏹ Dạ, em dừng việc/);
    assert.equal((await statusOf(jobId)).status, "cancelled");
  });

  it("C2-5 Quest Map: the asks corrected by the person who gave the job ⇒ stored + a note; anybody else ⇒ 404 (Q125-16)", async () => {
    const h = harness();
    const { jobId } = await startJob(h.deps);
    const other = await ctx.app.request("/wp/composio/quest/answer", { method: "POST", headers: hdr(T, { "x-bizcity-user-ref": OTHER }), body: JSON.stringify({ job_id: jobId, asks: [{ id: "m1", text: "bác sĩ" }] }) });
    assert.equal(other.status, 404);
    const r = await ctx.app.request("/wp/composio/quest/answer", { method: "POST", headers: hdr(T, { "x-bizcity-user-ref": OWNER }), body: JSON.stringify({ job_id: jobId, asks: [{ id: "m1", text: "bác sĩ dinh dưỡng" }] }) });
    assert.equal(r.status, 200);
    const body = (await r.json()) as { said: string[] };
    assert.match(body.said[0]!, /^📝 Dạ em nhận thông tin anh điền trên bản đồ việc \(1 mục\)/);
    const q = R.loadQuest((await statusOf(jobId)).contract_json, T)!;
    assert.equal(q.context.asks?.find((a) => a.id === "m1")?.answer, "bác sĩ dinh dưỡng");
    await R.runQuestJob(T, jobId, h.deps);
    assert.match(h.prompts.tim_nghien_cuu![0]!, /Đối tượng đọc: bác sĩ dinh dưỡng \(chủ đã trả lời\)/);
    assert.match(h.prompts.tim_nghien_cuu![0]!, /Chủ sửa điều em tạm hiểu — Đối tượng đọc: bác sĩ dinh dưỡng/);
  });

  // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] D128-14 (R-ONE-ASK): the only open question of a job is its confirm card — a tap on the Map's option 1 runs the chain like a Zalo "ok"
  it("C2-6 Quest Map: the confirm card answered by a tap (option 1 = run the chain) starts the job like a Zalo 'ok'", async () => {
    const h = harness();
    const { jobId } = await startJob(h.deps, { card: true });
    assert.equal((await statusOf(jobId)).status, "waiting_approval");
    assert.equal(await I.answerGateFromMap(T, jobId, "ask_tim_nghien_cuu_9", 1, "", h.deps), null, "another question id is refused");
    assert.match((await I.answerGateFromMap(T, jobId, "ask_tim_nghien_cuu_0", 1, "", h.deps))!, /^▶️ Dạ, em chạy liền cả chuỗi 2 bước/);
    for (let n = 0; n < 200 && !["completed_verified", "completed_partial"].includes((await statusOf(jobId)).status); n++) await new Promise((r) => setTimeout(r, 15));
    assert.equal((await statusOf(jobId)).status, "completed_verified");
  });

  it("C2-7 file lock of a chat turn: the families the open job made (Q125-13)", async () => {
    const h = harness();
    const { jobId } = await startJob(h.deps);
    await R.runQuestJob(T, jobId, h.deps);
    const lock = (await I.questFileLock(T, jobId))!;
    assert.deepEqual(lock.families, ["fv_0000000000bb"]);
    assert.equal(lock.goal, "Tổng hợp nghiên cứu dinh dưỡng gan thành file Word");
    void Js;
  });

  it("C2-8 deliverFile refuses a chat turn's next version (R-FILE-VERSION name) of a file the open job owns — nothing is sent", async () => {
    const { versionStoreFor } = await import("../file-versions/version-record.js");
    const { deliverFile, QUEST_FILE_LOCKED } = await import("../agent/tools/deliver-generated-file.js");
    const threadId = "4183920012999";
    const fam = versionStoreFor(ACC).start({ root: "tong-hop-dinh-duong", ext: "docx", thread: `${ACC}:${threadId}`, first: { parent_v: null, file_name: "tong-hop-dinh-duong.docx", sha: "a".repeat(64), at: new Date().toISOString(), origin: "tool", request: "", changed: [], added: [], removed: [], kept: "bản đầu", notes: [] } as never })!;
    let sent = 0;
    const ctxTool = {
      port: { surface: "zalo_personal", zalo: { sendMessage: async () => ((sent += 1), {}) } },
      account: { id: ACC },
      message: { threadId, threadType: 0, text: "sửa file word" },
      axis: { questLock: { jobId: "job_abcdefghij12", goal: "Tổng hợp nghiên cứu", families: [fam.family] } },
    } as never;
    const out = await deliverFile(ctxTool, "tong-hop-dinh-duong - v2 sửa 20261021-1121.docx", Buffer.from("x"), undefined); // R-FILE-VERSION name of a next version
    assert.ok(out.startsWith(QUEST_FILE_LOCKED), out);
    assert.equal(sent, 0);
  });
});
