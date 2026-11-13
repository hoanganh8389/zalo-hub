import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-22 12:14 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B20 / C6 (doc 57 §2.3) — a skill teaches the Orchestrator how to delegate: the ```delegation block
// of SKILL.md (twin-skill@1.1) ⇒ skill-plan.delegation ⇒ the planner reads PIECES ⇒ the code checks every piece has a step (one repair round) ⇒ each step's
// fixed rubric carries the piece's items (dlg_*). The 3 shipped samples parse clean; a 1.0 skill (no block) keeps the old road.

let ctx: WpTestContext;
let D: typeof import("../skills/skill-delegation.js");
let M: typeof import("./quest-delegation.js");
let P: typeof import("../skills/skill-plan.js");
let C: typeof import("./quest-context.js");
let St: typeof import("./quest-start.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

before(async () => {
  ctx = await bootWpTest({});
  D = await import("../skills/skill-delegation.js");
  M = await import("./quest-delegation.js");
  P = await import("../skills/skill-plan.js");
  C = await import("./quest-context.js");
  St = await import("./quest-start.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => ctx.close());

const SAMPLES = path.resolve("../core/skills/samples");
const block = (pieces: unknown) => `# Skill\n1. Tìm nguồn\n2. Viết file\n\n\`\`\`delegation\n${JSON.stringify(pieces)}\n\`\`\`\n`;
const PIECES = [
  { piece: "tim_nguon", goal: "Tìm ≤ 6 nghiên cứu 2023–2026", group: "research", output: "sources", tools: ["web_search"], bounds: "≤ 6 nguồn", rubric: ["có DOI hoặc URL", "năm ≥ 2023"] },
  { piece: "viet_bai", goal: "Viết file Word tổng hợp", group: "document", output: "file", rubric: ["có mục giới hạn"], depends_on: ["tim_nguon"] },
];

describe("S127-B20 delegation — đọc khối", () => {
  it("3 mẫu đã ship có mục uỷ quyền đọc sạch; skill 1.0 (không khối) ⇒ rỗng, không lỗi", () => {
    for (const f of ["tom-tat-tai-lieu.md", "ke-hoach-hoc-tap.md", "bao-cao-tien-do.md"]) {
      const r = D.parseDelegation(readFileSync(path.join(SAMPLES, f), "utf8"));
      assert.deepEqual(r.problems, [], f);
      assert.ok(r.pieces.length >= 2, f);
    }
    assert.deepEqual(D.parseDelegation("# Skill\n1. Làm việc"), { pieces: [], problems: [] });
  });

  it("khối hỏng ⇒ mã lỗi, không mảnh: không phải JSON · nhóm lạ · trùng tên · phụ thuộc không có · vòng tròn", () => {
    assert.deepEqual(D.parseDelegation("```delegation\n[oops\n```").problems, ["delegation_not_json"]);
    assert.match(D.parseDelegation(block([{ ...PIECES[0], group: "khong_co" }])).problems[0]!, /^delegation_invalid:/);
    assert.match(D.parseDelegation(block([PIECES[0], PIECES[0]])).problems.join(), /delegation_duplicate:tim_nguon/);
    assert.match(D.parseDelegation(block([{ ...PIECES[1], depends_on: ["khong_co"] }])).problems.join(), /delegation_dep_unknown/);
    const cyc = D.parseDelegation(block([{ ...PIECES[0], depends_on: ["viet_bai"] }, PIECES[1]]));
    assert.match(cyc.problems.join(), /delegation_cycle/);
    assert.deepEqual(cyc.pieces, []);
  });

  it("mergeSkillPlan mang delegation vào skill-plan; khối hỏng ⇒ ghi vào unresolved, skill vẫn chạy đường cũ", () => {
    const body = block(PIECES);
    const ok = P.mergeSkillPlan({ name: "nghien-cuu", version: 2, body, rules: P.extractSkillRules(body), reply: null, catalog: [] });
    assert.deepEqual(ok.delegation?.map((p) => p.piece), ["tim_nguon", "viet_bai"]);
    assert.ok(P.skillPlanSchema.safeParse(JSON.parse(JSON.stringify(ok))).success);
    const badBody = block([PIECES[0], PIECES[0]]);
    const bad = P.mergeSkillPlan({ name: "nghien-cuu", version: 2, body: badBody, rules: P.extractSkillRules(badBody), reply: null, catalog: [] });
    assert.equal(bad.delegation, undefined);
    assert.ok(bad.unresolved.some((u) => /mục uỷ quyền chưa đúng/.test(u)));
  });
});

describe("S127-B20 delegation — kế hoạch theo mảnh", () => {
  const step = (id: string, group: string) => ({ id, agent: { group } }) as never;
  it("mỗi mảnh ⇔ bước cùng nhóm theo thứ tự; mảnh liền nhau cùng nhóm được gộp; thiếu ⇒ delegation_piece_missing", () => {
    const pieces = D.parseDelegation(block(PIECES)).pieces;
    const ok = M.matchDelegation({ steps: [step("tim", "research"), step("viet", "document")] }, pieces);
    assert.deepEqual(ok.problems, []);
    assert.deepEqual(ok.pieceOf, { tim: ["tim_nguon"], viet: ["viet_bai"] });
    assert.deepEqual(ok.rubric.tim!.map((r) => r.id), ["dlg_tim_nguon_1", "dlg_tim_nguon_2"]);
    const miss = M.matchDelegation({ steps: [step("viet", "document")] }, pieces);
    assert.deepEqual(miss.problems, ["delegation_piece_missing:tim_nguon"]);
    const two = D.parseDelegation(block([PIECES[0], { ...PIECES[0], piece: "tim_them", depends_on: ["tim_nguon"] }])).pieces;
    assert.deepEqual(M.matchDelegation({ steps: [step("tim", "research")] }, two).pieceOf, { tim: ["tim_nguon", "tim_them"] });
  });

  it("mergeRubric: mục của mảnh giữ nguyên, rubric nhóm bị cắt trước, tổng ≤ 6, dung_viec luôn còn", () => {
    const group = ["dung_viec", "trich_nguon", "gioi_han", "ro_rang", "gia_dinh"].map((id) => ({ id, ask: id }));
    const piece = ["dlg_a_1", "dlg_a_2", "dlg_a_3"].map((id) => ({ id, ask: id }));
    const out = M.mergeRubric(group, piece);
    assert.equal(out.length, 6);
    assert.equal(out[0]!.id, "dung_viec");
    assert.deepEqual(out.slice(-3).map((r) => r.id), ["dlg_a_1", "dlg_a_2", "dlg_a_3"]);
    assert.deepEqual(M.mergeRubric(group, []), group, "no piece ⇒ unchanged");
  });

  it("skillGuideLines: skill có mảnh ⇒ planner đọc MẢNH (nhóm, giới hạn, sau…), không đọc tên bước", () => {
    const body = block(PIECES);
    const plan = P.mergeSkillPlan({ name: "nghien-cuu", version: 2, body, rules: P.extractSkillRules(body), reply: null, catalog: [] });
    const lines = C.skillGuideLines(plan, []);
    assert.match(lines[0]!, /MỤC UỶ QUYỀN/);
    assert.ok(lines.some((l) => l.startsWith("- Mảnh tim_nguon [nhóm research → sources]")));
    assert.ok(lines.some((l) => /- Mảnh viet_bai .* sau: tim_nguon/.test(l)));
  });

  it("startQuest với skill có mảnh: kế hoạch thiếu mảnh ⇒ một vòng sửa; hợp đồng có rubric dlg_* + inputs.delegation", async () => {
    const body = block(PIECES);
    const skillPlan = P.mergeSkillPlan({ name: "nghien-cuu", version: 2, body, rules: P.extractSkillRules(body), reply: null, catalog: [] });
    const onlyDoc = { goal: "Viết file", steps: [{ id: "viet_file", do: "Viết file Word", executor: "document.write.create", out: "file_word" }, { id: "doc_lai", do: "Tóm tắt", executor: "document.write.create", out: "tom_tat", depends_on: ["viet_file"] }], assemble: { do: "Gửi file", deliver: "file" } };
    const full = { goal: "Nghiên cứu rồi viết file", steps: [{ id: "tim_nguon", do: "Tìm nghiên cứu", executor: "research.paper.search", out: "nghien_cuu" }, { id: "viet_file", do: "Viết file Word", executor: "document.write.create", in: ["nghien_cuu"], out: "file_word", depends_on: ["tim_nguon"] }], assemble: { do: "Gửi file", deliver: "file" } };
    const calls: string[] = [];
    const executors = Ex.loadExecutorRegistry().executors;
    const threadId = "4183920099001";
    await St.startQuest({
      tenantId: 4471, accountId: "100036", threadId, userRef: "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef07", turnRef: `zh-dlg:${threadId}`,
      text: "nghiên cứu rồi viết file word", recent: [], tasks: [], executors, available: new Set(executors.flatMap((e) => e.cell_tools)),
      llm: async (_s: string, user: string) => (calls.push(user), JSON.stringify(calls.length === 1 ? onlyDoc : full)),
      modelName: "t", deps: {} as never, autoRun: false, skill: { plan: skillPlan, userUrls: [] },
    });
    assert.equal(calls.length, 2, "one repair round");
    assert.match(calls[1]!, /delegation_piece_missing:tim_nguon/);
    const row = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1", [4471]);
    const inputs = JSON.parse(row!.contract_json).inputs as { rubric: Record<string, { id: string }[]>; delegation: Record<string, string[]> };
    assert.deepEqual(inputs.delegation, { tim_nguon: ["tim_nguon"], viet_file: ["viet_bai"] });
    assert.ok(inputs.rubric.tim_nguon!.some((r) => r.id === "dlg_tim_nguon_1"));
    assert.ok(inputs.rubric.viet_file!.some((r) => r.id === "dlg_viet_bai_1"));
    assert.ok(inputs.rubric.viet_file!.length <= 6);
    // quest-view@1.6.0: the Map shows the pieces under each step
    const R = await import("./quest-runner.js");
    const Q = await import("./quest-contracts.js");
    const full2 = await Db.getDb().get<{ job_id: string; contract_json: string }>("SELECT job_id, contract_json FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1", [4471]);
    const v = (await R.questViewOf(4471, full2!.job_id, R.loadQuest(full2!.contract_json, 4471)!))!;
    assert.equal(v.contract, "quest-view@1.6.0");
    assert.deepEqual(v.nodes.map((n) => n.pieces), [["tim_nguon"], ["viet_bai"]]);
    assert.deepEqual(Q.questViewProblems(v), []);
  });
});
