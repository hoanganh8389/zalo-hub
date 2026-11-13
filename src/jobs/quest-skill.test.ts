import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { SkillPlan } from "../skills/skill-plan.js";

// [2026-10-20 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Phase B (chủ chốt 2026-10-20) — B1 a lexical skill match needs the router model's yes;
// B2 a pinned multi-step skill becomes the background job's recipe (planner, contract, every step's source guard); B3 the owner's client journal rows
// are read once at the start, given to the planner and every step, and kept in the contract (a resumed job still has them).

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let C: typeof import("./quest-context.js");
let Sk: typeof import("../skills/skill-turn.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef02";
const T = 4465;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  C = await import("./quest-context.js");
  Sk = await import("../skills/skill-turn.js");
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
// R-PROMPT-CHAIN PC-3: research answers carry structured sources
const KQ = (summary: string, n: number): string => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Nghiên cứu ${k + 1}`, authors: ["Tác giả"], year: "2025", doi: `10.1000/x${k + 1}`, finding: "Khuyến nghị chính" })) } })}</ket_qua>`;
const JOURNAL_ITEMS = [
  { entry_id: 9001, kind: "document.output", title: "research-dinh-duong v3.docx", doc_date: "2026-10-19", card: { summary: "bản 3, có mục gout; khách 0912345678 hỏi thêm" } },
  { entry_id: 9002, kind: "meal", title: "", doc_date: "2026-10-18" },
  { entry_id: "x", kind: "meal", title: "không có id" },
];

describe("PHASE-0.125 Phase B — skill-led background job + journal context", () => {
  it("B1 a 'words' match is pinned only on the router model's explicit yes (no model / error / unreadable / no ⇒ no pin)", async () => {
    const ask = (reply: string | Error) => async () => {
      if (reply instanceof Error) throw reply;
      return reply;
    };
    const text = "tìm nghiên cứu dinh dưỡng cho người tiểu đường rồi viết file word";
    assert.deepEqual(await Sk.confirmSkillMatch({ text, plan: SKILL, description: "", llm: null }), { ok: false, reason: "no_router_model" });
    assert.deepEqual(await Sk.confirmSkillMatch({ text, plan: SKILL, description: "", llm: ask('{"same":true}') }), { ok: true, reason: "confirmed" });
    assert.deepEqual(await Sk.confirmSkillMatch({ text, plan: SKILL, description: "", llm: ask('```json\n{"same": false}\n```') }), { ok: false, reason: "denied" });
    assert.deepEqual(await Sk.confirmSkillMatch({ text, plan: SKILL, description: "", llm: ask(new Error("timeout")) }), { ok: false, reason: "llm_error" });
    assert.deepEqual(await Sk.confirmSkillMatch({ text, plan: SKILL, description: "", llm: ask("có lẽ là đúng") }), { ok: false, reason: "unreadable" });
    let seen = "";
    await Sk.confirmSkillMatch({ text, plan: SKILL, description: "Tổng hợp nghiên cứu", llm: async (_s, u) => ((seen = u), '{"same":true}') });
    assert.match(seen, /SKILL «nghien-cuu-dinh-duong»: Tổng hợp nghiên cứu/);
    assert.match(seen, /Câu kích hoạt: «nghiên cứu dinh dưỡng mới»/);
    assert.match(seen, /CÂU CỦA CHỦ:\ntìm nghiên cứu/);
  });

  it("B3 journal rows ⇒ short masked lines; rows without id / title are skipped", () => {
    const lines = C.journalLines(JOURNAL_ITEMS);
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /^#9001 · document\.output · 2026-10-19 · research-dinh-duong v3\.docx — bản 3/);
    assert.equal(lines[0]!.includes("0912345678"), false);
    assert.deepEqual(C.questExtrasOf({}), { skill: null, context: { request: "", recent: [], journal: [] } });
    assert.equal(C.skillIsMultiStep(SKILL), true);
    assert.equal(C.skillIsMultiStep({ ...SKILL, steps: SKILL.steps.slice(0, 1) }), false);
  });

  it("B2+B3 a pinned 2-step skill: the planner reads the skill + the journal, the contract keeps both, every step gets the owner's words, the skill's rules, the journal and the skill (source guard)", async () => {
    let plannerUser = "";
    const prompts: Record<string, string> = {};
    const skillsSeen: (string | null)[] = [];
    let journalReads = 0;
    const deps: import("./quest-runner.js").QuestDeps = {
      runStep: async (i) => {
        prompts[i.step.id] = i.prompt;
        skillsSeen.push(i.skill?.name ?? null);
        const file = i.step.id === "viet_word" ? [{ outputId: "co_bbbbbbbbbbbbbbbbbbbbbbbb", mediaId: "cm_bbbbbbbbbbbbbbbbbbbbbbbb", name: "tong-hop v1.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", family: "fv_4b0d1e2f3a5c", v: 1 }] : [];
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
      journalContext: async () => (journalReads++, C.journalLines(JOURNAL_ITEMS)),
      sleep: async () => {},
      now: () => Date.now(),
    };
    const executors = Ex.loadExecutorRegistry().executors;
    const ack = await St.startQuest({
      tenantId: T, accountId: "100016", threadId: "4183920012346", userRef: OWNER, turnRef: "zh-test:b2", text: "tìm nghiên cứu dinh dưỡng mới cho người tiểu đường rồi viết file word", recent: ["(trợ lý vừa trả lời) Bản 3 đã gửi anh."],
      tasks: SKILL.steps.map((s) => ({ goal: s.say, group: "research" })), skill: { plan: SKILL, userUrls: [] },
      executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async (_s, u) => ((plannerUser = u), JSON.stringify(PLAN)), modelName: "test-plan", deps, autoRun: false,
    });
    assert.match(ack!, /2 bước/);
    assert.equal(journalReads, 1);
    assert.match(plannerUser, /SKILL CHỦ ĐÃ DUYỆT «nghien-cuu-dinh-duong» \(v3\)/);
    assert.match(plannerUser, /- Bước 1: Tìm nghiên cứu mới về dinh dưỡng trên PubMed/);
    assert.match(plannerUser, /Chỉ dùng nguồn: pubmed\.ncbi\.nlm\.nih\.gov/);
    assert.match(plannerUser, /SỔ GHI CHÉP GẦN ĐÂY CỦA CHỦ[\s\S]*#9001/);
    assert.equal(plannerUser.includes("LỚP Ý ĐỊNH ĐÃ THẤY"), false, "the skill replaces the intent tasks");

    const row = await Db.getDb().get<{ job_id: string; contract_json: string }>("SELECT job_id, contract_json FROM assistant_jobs WHERE skill_id LIKE 'plan:%' ORDER BY created_at DESC, job_id DESC LIMIT 1");
    const inputs = (JSON.parse(row!.contract_json) as { inputs: { skill?: { name: string; version: number }; context?: { request: string; journal: string[] } } }).inputs;
    assert.equal(inputs.skill?.name, "nghien-cuu-dinh-duong");
    assert.equal(inputs.skill?.version, 3);
    assert.equal(inputs.context?.journal.length, 1);
    assert.match(inputs.context!.request, /^tìm nghiên cứu dinh dưỡng mới/);
    // a resumed job reads them back from the contract (no second journal read)
    const q = R.loadQuest(row!.contract_json, T)!;
    assert.equal(q.skill?.plan.sources[0], "pubmed.ncbi.nlm.nih.gov");
    assert.deepEqual(C.skillGuardOf(q.skill!), { name: "nghien-cuu-dinh-duong", sources: ["pubmed.ncbi.nlm.nih.gov"], mode: "strict", window: "6 tháng", userUrls: [], blockedFetch: 0, droppedRows: 0, userSourceUsed: 0 });

    await R.runQuestJob(T, row!.job_id, deps);
    assert.deepEqual(skillsSeen, ["nghien-cuu-dinh-duong", "nghien-cuu-dinh-duong"]);
    for (const p of Object.values(prompts)) {
      assert.match(p, /<yeu_cau_chu>\ntìm nghiên cứu dinh dưỡng mới/);
      assert.match(p, /<luat_skill>\nSkill «nghien-cuu-dinh-duong» chủ đã duyệt:\n- Chỉ dùng nguồn: pubmed/);
      assert.match(p, /Chỉ lấy thông tin 6 tháng gần đây/);
      assert.match(p, /<so_ghi_chep>\n- #9001/);
    }
    assert.equal(journalReads, 1);
    // B4: the Quest Map says which skill (and version) the job followed — 1.1.0 alone; with the C3 live log (always there once the job ran) it is 1.2.0
    const qv = (await R.questViewOf(T, row!.job_id, q))!;
    assert.equal(qv.contract, qv.nodes.some((n) => n.gates) || qv.final_output ? "quest-view@1.7.0" : qv.feedback ? "quest-view@1.5.0" : qv.nodes.some((n) => n.handoff) || qv.skill_probe ? "quest-view@1.4.0" : qv.nodes.some((n) => n.trace) ? "quest-view@1.3.0" : qv.log?.length ? "quest-view@1.2.0" : "quest-view@1.1.0"); // PHASE-0.127 S127-B7: a view whose steps have link-traces is quest-view@1.3.0 (1.2 + traces) — both carry this block
    assert.deepEqual(qv.skill, { name: "nghien-cuu-dinh-duong", version: 3, version_ref: "skill:nghien-cuu-dinh-duong@v3" });
    const st = await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [row!.job_id]);
    assert.equal(st!.status, "completed_verified");
  });
});
