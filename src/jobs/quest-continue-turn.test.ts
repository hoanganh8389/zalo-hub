/**
 * PHASE-0.127 S127-FB4 (D127-18, R-FALLBACK-CONTINUITY, doc 59 RF-4/RF-5) — the owner's "ok" to a broken step runs THROUGH runAgentTurn: the chat turn does the
 * step (the model sees <viec_truoc> + the tool line), meta.request says `continue_single`, the reply settles the step and the job moves on; "2" ends the job
 * as `owner_new_job` with the cell's own sentence (no model).
 *
 * Real cell job ledger (bootWpTest), fake planner / step roads (as quest-gate.test.ts), fake chat model (MockLanguageModelV4).
 */
// [2026-10-23 12:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB4 — test, not shipped code.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { MockLanguageModelV4 } from "ai/test";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../agent/turn-axis.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let I: typeof import("./quest-inbox.js");
let Js: typeof import("./job-store.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");
let loop: typeof import("../agent/agent-loop.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef03";
const T = 4467;
const ACC = "100032";
let thread = 4183930012400;

before(async () => {
  process.env.QUEST = "on"; // the preload sets `off` for the rest of the suite; the inbox door needs the quest layer on
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  I = await import("./quest-inbox.js");
  Js = await import("./job-store.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
  loop = await import("../agent/agent-loop.js");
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
};
const KQ = (summary: string, n: number): string => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Nghiên cứu ${k + 1}`, authors: ["Tác giả"], year: "2025", doi: `10.1000/x${k + 1}`, finding: "Khuyến nghị chính" })) } })}</ket_qua>`;

/** fake roads: step 1 answers with 6 sources; the budget (10 tokens) stops step 2 before it starts ⇒ continuation */
function deps(sent: string[]): import("./quest-runner.js").QuestDeps {
  return {
    runStep: async () => ({ ok: true, text: KQ("6 nguồn: ACG 2025…", 6), toolsOk: ["search_scholar"], toolsFailed: [], toolOutputs: ["ACG 2025"], files: [], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } }),
    review: async () => { throw new Error("no review in this test"); },
    contentOf: async () => ({ text: "" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9400 + n])),
    journalRecord: async () => 9500,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    sleep: async () => {},
    tokenBudget: 10,
    now: () => Date.now(),
  };
}

async function brokenJob(threadId: string, sent: string[]): Promise<string> {
  const executors = Ex.loadExecutorRegistry().executors;
  const d = deps(sent);
  await St.startQuest({ tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-cont:${threadId}`, text: "tìm nghiên cứu dinh dưỡng gan rồi làm file word", recent: [], tasks: [], requester: "Hoàng Anh", executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "test-plan", deps: d, autoRun: false });
  const row = (await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]))!;
  await R.runQuestJob(T, row.job_id, d);
  const st = (await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [row.job_id]))!.status;
  assert.equal(st, "waiting_approval");
  return row.job_id;
}

const account = { id: ACC, label: "Test", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] }, groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart", typingIndicatorEnabled: false, disabledTools: [], ownerUserId: "uid-owner", autoKickFloodEnabled: false, tenantId: T, mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false } as unknown as AccountConfig;
const axisFor = (): TurnAxis => ({ surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: OWNER, traceId: "tr-cont-it", tenantId: T, accountId: ACC, capture: { files: false, remember: false }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0 }) as unknown as TurnAxis;
const tinNhan = (text: string, threadId: string): ParsedMessage => ({ accountId: ACC, threadId, threadType: 0, isGroup: false, senderId: "uid-owner", senderName: "Chủ", text, images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {} }) as unknown as ParsedMessage;
const USAGE = { inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };
function modelOf(reply: string) {
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      prompts.push(JSON.stringify(options.prompt ?? []));
      return thanhKetQuaStream({ content: [{ type: "text", text: reply }], finishReason: "stop", usage: USAGE, warnings: [] } as unknown as KetQuaGenerate);
    },
  });
  return { model, prompts };
}

describe("S127-FB4 — 'ok' to a broken step runs through the real chat turn", () => {
  it("the turn sees <viec_truoc> + the tool line, answers as a normal turn, meta.request = continue_single, the step is settled and the job leaves waiting", async () => {
    const sent: string[] = [];
    const threadId = String(thread++);
    const jobId = await brokenJob(threadId, sent);
    assert.ok(sent.some((t) => /1\. Thu gọn kết quả, em làm tiếp ngay bằng document\.write\.create \(em đề xuất\)/.test(t)), sent.join(" | "));
    const { model, prompts } = modelOf("Em đã viết file Word tổng hợp từ 6 nguồn, có trích dẫn.");
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [tinNhan("ok", threadId)], trace: [], axis: axisFor(), meta, resolveModel: () => model });
    assert.match(ket.text, /^Em đã viết file Word tổng hợp từ 6 nguồn, có trích dẫn\./);
    assert.match(ket.text, /\(Bước 2 đã xong trong chat — em ghép và gửi kết quả việc/);
    assert.equal(meta.request?.decision, "continue_single");
    assert.deepEqual(meta.request?.continues, { job_id: jobId, step_id: "tao_file_word" });
    assert.equal(meta.request?.contract, "job-request@1.1.0");
    const all = prompts.join("\n");
    assert.ok(/viec_truoc/.test(all) && /document\.write\.create/.test(all) && /LÀM TIẾP bước 2/.test(all), "the model got the facts of the broken job as data + the tool line");
    assert.ok(/<da_xong/.test(all) && /6 nguồn/.test(all), "what step 1 produced is in the tag (quotes are JSON-escaped in the captured prompt)");
    const step2 = (await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!;
    assert.equal(step2.status, "completed_verified");
    assert.ok((JSON.parse(step2.evidence_json) as { ref: string }[]).some((e) => e.ref.startsWith("rvw:owner.ask_tao_file_word_")));
    assert.equal(await I.findOpenGate(T, ACC, threadId), null, "no open question is left in the chat");
    const st = (await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [jobId]))!.status;
    assert.notEqual(st, "waiting_approval");
  });

  it("'2' ends the job as owner_new_job with the cell's own sentence — no model call", async () => {
    const sent: string[] = [];
    const threadId = String(thread++);
    const jobId = await brokenJob(threadId, sent);
    const { model, prompts } = modelOf("KHÔNG ĐƯỢC GỌI");
    const meta: import("../brain-core/trace/turn-meta.js").TurnMeta = {};
    const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [tinNhan("2", threadId)], trace: [], axis: axisFor(), meta, resolveModel: () => model });
    assert.match(ket.text, /^Dạ\. Boss nhắn việc mới cho em/);
    assert.equal(prompts.length, 0);
    for (let k = 0; k < 100; k++) {
      const st = (await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [jobId]))!.status;
      if (st === "completed_partial" || st === "failed") break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal((await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!.error_code, "owner_new_job");
  });
});
