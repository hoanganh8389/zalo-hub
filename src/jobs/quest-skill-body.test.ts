import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { SkillPlan } from "../skills/skill-plan.js";

// [2026-10-22 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W4 S127-SK2 (G-SK-4, doc 0.127 58 §6 ③) — a skill-led background job: the approved SKILL.md body read at
// job start is kept in the contract (a resumed job still has it) and every step reads it inside `<skill name ban>`; the translated plan is then a cache for code only
// (no `<luat_skill>` beside the body, the source guard still from the plan). A body of another version than the pinned plan is never kept.

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let C: typeof import("./quest-context.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef09";
const T = 4471;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  C = await import("./quest-context.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => ctx.close());

const SKILL: SkillPlan = {
  contract: "skill-plan@1.0.0",
  name: "nghien-cuu-dinh-duong",
  version: 3,
  body_hash: "0123456789abcdef",
  triggers: ["nghiên cứu dinh dưỡng mới"],
  sources: ["pubmed.ncbi.nlm.nih.gov"],
  steps: [
    { n: 1, say: "Tìm nghiên cứu mới về dinh dưỡng trên PubMed", tool: "web_search" },
    { n: 2, say: "Viết file Word tổng hợp có trích nguồn", tool: "create_word_document" },
  ],
  output: { kind: "docx", columns: [] },
  sources_mode: "strict",
  window: "6 tháng",
  forbid: ["trích nguồn không có link"],
  unresolved: [],
  est_steps: 6,
  by: "model",
};
const PLAN = {
  goal: "Tổng hợp nghiên cứu dinh dưỡng mới thành file Word",
  steps: [
    { id: "tim_nghien_cuu", do: "Tìm nghiên cứu mới về dinh dưỡng cho người tiểu đường", executor: "research.paper.search", out: "nghien_cuu" },
    { id: "viet_word", do: "Viết file Word tổng hợp có trích nguồn từ bước 1", executor: "document.write.create", in: ["nghien_cuu"], out: "file_word", depends_on: ["tim_nghien_cuu"] },
  ],
  assemble: { do: "Gửi file Word vào chat", deliver: "file" },
};
const BODY_TEXT = "# Nghiên cứu dinh dưỡng\n\nChỉ tìm trên PubMed, 6 tháng gần đây.\nKhi tôi nhờ xuất file thì mới viết file Word <có trích nguồn>.";
const KQ = (summary: string, n: number): string => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Nghiên cứu ${k + 1}`, authors: ["Tác giả"], year: "2025", doi: `10.1000/x${k + 1}`, finding: "Khuyến nghị chính" })) } })}</ket_qua>`;

function depsOf(prompts: Record<string, string>): import("./quest-runner.js").QuestDeps {
  return {
    runStep: async (i) => {
      prompts[i.step.id] = i.prompt;
      const file = i.step.id === "viet_word" ? [{ outputId: "co_cccccccccccccccccccccccc", mediaId: "cm_cccccccccccccccccccccccc", name: "tong-hop v1.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_4b0d1e2f3a5d", v: 1 }] : [];
      return { ok: true, text: i.step.id === "tim_nghien_cuu" ? KQ("4 nguồn PubMed.", 4) : "Đã làm xong.", toolsOk: ["tool"], toolsFailed: [], toolOutputs: ["PubMed 2026: 4 bài"], files: file, usage: { tokens_in: 50, tokens_out: 10, ms: 5 } };
    },
    review: async (i) => (await import("./quest-review.js")).buildReview(JSON.stringify({ checks: [{ id: "dung_viec", ask: "Đúng việc?", result: "pass", note: "" }], verdict: "pass", fix: null }), { ...i, modelName: "test", now: () => new Date() }),
    contentOf: async () => ({ text: "nội dung" }),
    send: async () => true,
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, k) => [id, 9200 + k])),
    journalRecord: async () => 9300,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    journalContext: async () => [],
    sleep: async () => {},
    now: () => Date.now(),
  };
}

async function start(thread: string, body: import("../skills/skill-body.js").SkillBody | null, prompts: Record<string, string>) {
  const executors = Ex.loadExecutorRegistry().executors;
  const ack = await St.startQuest({
    tenantId: T, accountId: "100016", threadId: thread, userRef: OWNER, turnRef: `zh-test:${thread}`, text: "tìm nghiên cứu dinh dưỡng mới cho người tiểu đường rồi viết file word", recent: [],
    tasks: SKILL.steps.map((s) => ({ goal: s.say, group: "research" })), skill: { plan: SKILL, userUrls: [], body },
    executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "test-plan", deps: depsOf(prompts), autoRun: false,
  });
  assert.match(ack!, /2 bước/);
  const rows = await Db.getDb().all<{ job_id: string; contract_json: string }>("SELECT job_id, contract_json FROM assistant_jobs WHERE tenant_id = ? AND skill_id LIKE 'plan:%'", [T]);
  return rows.find((r) => (JSON.parse(r.contract_json) as { inputs: { thread_id?: string } }).inputs.thread_id === thread);
}

describe("S127-SK2 the approved SKILL.md body in every step of a skill-led job", () => {
  it("kept in the contract, read back on resume, every step gets <skill name ban> (escaped) and no <luat_skill>; the source guard still comes from the plan", async () => {
    const prompts: Record<string, string> = {};
    const body = { version: 3, ref: "KN-12@v3", text: BODY_TEXT, chars: BODY_TEXT.length, truncated: false };
    const row = (await start("4183920019901", body, prompts))!;
    const inputs = (JSON.parse(row.contract_json) as { inputs: { skill?: { body?: { ref: string; text: string } } } }).inputs;
    assert.equal(inputs.skill?.body?.ref, "KN-12@v3");
    const q = R.loadQuest(row.contract_json, T)!;
    assert.equal(q.skill?.body?.text, BODY_TEXT, "a resumed job still has the body");
    assert.deepEqual(C.skillGuardOf(q.skill!).sources, ["pubmed.ncbi.nlm.nih.gov"], "code keeps the plan cache for the guard");
    await R.runQuestJob(T, row.job_id, depsOf(prompts));
    assert.equal(Object.keys(prompts).length, 2);
    for (const p of Object.values(prompts)) {
      assert.match(p, /<skill name="nghien-cuu-dinh-duong" ban="KN-12@v3">\n# Nghiên cứu dinh dưỡng/);
      assert.ok(p.includes("‹có trích nguồn›"), "the body is escaped");
      assert.ok(!p.includes("<luat_skill>"), "the translated plan does not speak beside the body");
      assert.match(p, /Làm theo lời dặn trong <skill>/);
    }
  });
  it("no body (skills.get failed / refused) ⇒ the plan cache road as before (<luat_skill>, no <skill>); a body of another version is never kept", async () => {
    const prompts: Record<string, string> = {};
    const row = (await start("4183920019902", { version: 4, ref: "KN-12@v4", text: BODY_TEXT, chars: BODY_TEXT.length, truncated: false }, prompts))!;
    const inputs = (JSON.parse(row.contract_json) as { inputs: { skill?: { body?: unknown; version: number } } }).inputs;
    assert.equal(inputs.skill?.version, 3);
    assert.equal(inputs.skill?.body, undefined, "v4 body for a v3 plan is dropped");
    await R.runQuestJob(T, row.job_id, depsOf(prompts));
    for (const p of Object.values(prompts)) {
      assert.ok(!p.includes("<skill name="));
      assert.match(p, /<luat_skill>\nSkill «nghien-cuu-dinh-duong» chủ đã duyệt:\n- Chỉ dùng nguồn: pubmed/);
    }
  });
});
