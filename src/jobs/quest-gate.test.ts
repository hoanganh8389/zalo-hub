import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-21 11:02 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C1 (D125-16/17, doc 30) — the owner gate on the real cell job ledger, fake roads:
// a review that needs the owner makes the job WAIT (never close — case 2026-10-20 23:31); "ok" / a number / words / "huỷ" / the timeout resume it from
// the checkpoint; a new multi-step request replaces the open job; the events / view match the shared fixtures (job-event.v1.2.json).

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let G: typeof import("./quest-gate.js");
let I: typeof import("./quest-inbox.js");
let Q: typeof import("./quest-contracts.js");
let Js: typeof import("./job-store.js");
let Ev: typeof import("./job-events.js");
let Rv: typeof import("./quest-review.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");
let fixtureDir = "";

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef03";
const T = 4466;
const ACC = "100031";
let thread = 4183920012400;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  G = await import("./quest-gate.js");
  I = await import("./quest-inbox.js");
  Q = await import("./quest-contracts.js");
  Js = await import("./job-store.js");
  Ev = await import("./job-events.js");
  Rv = await import("./quest-review.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
  fixtureDir = (await import("../../contracts/checksum.js")).s125Dir();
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
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// R-PROMPT-CHAIN PC-3: research answers carry structured sources
const KQ = (summary: string, n: number): string => `${summary}\n<ket_qua>${JSON.stringify({ summary, data: { sources: Array.from({ length: n }, (_, k) => ({ title: `Nghiên cứu ${k + 1}`, authors: ["Tác giả"], year: "2025", doi: `10.1000/x${k + 1}`, finding: "Khuyến nghị chính" })) } })}</ket_qua>`;
type Verdict = "pass" | "fix";
const reviewJson = (v: Verdict, note: string) => JSON.stringify({ checks: [{ id: "nguon_du", ask: "Mỗi nguồn có tác giả, tên bài, kết quả?", result: v === "pass" ? "pass" : "fail", note }], verdict: v, fix: v === "fix" ? note : null });

function harness(o: { reviews: Verdict[]; fixSeen?: string[] }) {
  const sent: string[] = [];
  const delivered: string[] = [];
  const queue = [...o.reviews];
  let k = 0;
  const ran: string[] = [];
  const deps: import("./quest-runner.js").QuestDeps = {
    runStep: async (i) => {
      ran.push(i.step.id);
      if (i.step.id === "tao_file_word") {
        k++;
        if (o.fixSeen && /trả lời câu em hỏi/.test(i.prompt)) o.fixSeen.push(i.prompt);
        return { ok: true, text: `Bản v${k}.`, toolsOk: ["create_word_document"], toolsFailed: [], toolOutputs: ["ok"], files: [{ outputId: `co_${String(k).repeat(24).slice(0, 24)}`, mediaId: `cm_${String(k).repeat(24).slice(0, 24)}`, name: `tong-hop v${k}.docx`, mime: DOCX, family: "fv_0000000000aa", v: k }], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } };
      }
      return { ok: true, text: KQ("6 nguồn: ACG 2025…", 6), toolsOk: ["search_scholar"], toolsFailed: [], toolOutputs: ["ACG 2025"], files: [], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } };
    },
    review: async (i) => {
      const v = i.stepId === R.ASSEMBLE_STEP ? "pass" : (queue.shift() ?? "pass");
      return Rv.buildReview(reviewJson(v, v === "fix" ? "thiếu tác giả và kết quả của 1 thử nghiệm" : ""), { ...i, modelName: "test", now: () => new Date() });
    },
    contentOf: async () => ({ text: "nội dung file" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9400 + n])),
    journalRecord: async () => 9500,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    deliver: async (_s, files) => (files.forEach((f) => delivered.push(f.name)), true),
    sleep: async () => {},
    now: () => Date.now(),
  };
  return { deps, sent, delivered, ran };
}

async function startJob(deps: import("./quest-runner.js").QuestDeps, threadId: string): Promise<string> {
  const executors = Ex.loadExecutorRegistry().executors;
  const ack = await St.startQuest({
    tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-gate:${threadId}`, text: "tìm nghiên cứu dinh dưỡng gan rồi làm file word", recent: [], tasks: [], requester: "Hoàng Anh",
    executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "test-plan", deps, autoRun: false,
  });
  assert.match(ack!, /2 bước/);
  const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  return row!.job_id;
}
const statusOf = async (jobId: string) => (await Db.getDb().get<{ status: string; failure_code: string }>("SELECT status, failure_code FROM assistant_jobs WHERE job_id = ?", [jobId]))!;
async function until(jobId: string, want: string[]): Promise<string> {
  for (let k = 0; k < 200; k++) {
    const s = (await statusOf(jobId)).status;
    if (want.includes(s)) return s;
    await new Promise((r) => setTimeout(r, 15));
  }
  return (await statusOf(jobId)).status;
}
/** [2026-10-24 05:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14 (R-ONE-ASK) — a job at its ONE confirm card (the `start` gate): planned, nothing ran yet */
async function carded(o: { reviews?: Verdict[] } = {}) {
  const h = harness({ reviews: o.reviews ?? [] });
  const threadId = String(thread++);
  const executors = Ex.loadExecutorRegistry().executors;
  const ack = await St.startQuest({
    tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-card:${threadId}`, text: "tìm nghiên cứu dinh dưỡng gan rồi làm file word", recent: [], tasks: [], requester: "Hoàng Anh",
    executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(PLAN), modelName: "test-plan", deps: h.deps,
  });
  assert.match(ack!, /2 bước/);
  const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  return { ...h, jobId: row!.job_id, threadId, ack: ack! };
}
const mapSays = async (jobId: string, re: RegExp): Promise<boolean> => (await import("./quest-log.js")).questLogOf(jobId, 40).some((l) => re.test(l.text));

const LEDGER_PLAN = {
  goal: "Tìm giá thị trường rồi ghi khoản thu vào sổ",
  steps: [
    { id: "tim_nghien_cuu", do: "Tìm nghiên cứu về giá dịch vụ", executor: "research.paper.search", out: "nghien_cuu" },
    { id: "ghi_so", do: "Ghi khoản thu 2 triệu của khách vào Sổ thu chi", executor: "journal.entry.record", in: ["nghien_cuu"], out: "dong_so", depends_on: ["tim_nghien_cuu"] },
  ],
  assemble: { do: "Báo chủ dòng đã ghi", deliver: "text" },
};
const ledgerKq = (missing: string[]) => {
  const data = { row: "22/10 · thu · 2.000.000", entry: { ngay: "2026-10-22", loai: "thu", so_tien: "2 triệu", ...(missing.length ? {} : { doi_tuong: "Khách lẻ" }) }, ...(missing.length ? { missing } : {}) };
  return `Đã ghi.\n<ket_qua>${JSON.stringify({ summary: "Đã ghi 1 dòng thu 2 triệu", data })}</ket_qua>`;
};
async function ledgerJob(deps: import("./quest-runner.js").QuestDeps): Promise<string> {
  const executors = Ex.loadExecutorRegistry().executors;
  const threadId = String(thread++);
  const ack = await St.startQuest({
    tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-field:${threadId}`, text: "tìm giá rồi ghi khoản thu 2 triệu", recent: [], tasks: [], requester: "Hoàng Anh",
    executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(LEDGER_PLAN), modelName: "test-plan", deps, autoRun: false,
  });
  assert.match(ack!, /2 bước/);
  return (await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]))!.job_id;
}

describe("PHASE-0.125 Q1.7 C1 — owner gate", () => {
  it("G1 owner replies are read without a model: number / ok / cancel / go / information (R-ASK-SUGGEST AS-3, Q125-18)", () => {
    const g = { options: [{ n: 1, label: "a" }, { n: 2, label: "b" }, { n: 0, label: "c" }] };
    assert.deepEqual(G.classifyGateReply("1", g), { kind: "pick", n: 1, text: "" });
    assert.deepEqual(G.classifyGateReply("2. thêm phần thực đơn mẫu", g), { kind: "pick", n: 2, text: "thêm phần thực đơn mẫu" });
    assert.deepEqual(G.classifyGateReply("0", g), { kind: "cancel" });
    for (const ok of ["ok", "Ok em", "ừ", "đồng ý", "Được", "chốt", "ổn rồi"]) assert.deepEqual(G.classifyGateReply(ok, g), { kind: "ok" }, ok);
    for (const c of ["huỷ", "Hủy đi", "thôi"]) assert.deepEqual(G.classifyGateReply(c, g), { kind: "cancel" }, c);
    for (const go of ["xong", "làm đi"]) assert.deepEqual(G.classifyGateReply(go, g), { kind: "go" }, go);
    assert.equal(G.classifyGateReply("ok nhưng thêm nguồn tiếng Việt", g).kind, "info");
    assert.equal(G.classifyGateReply("7", g).kind, "info", "a number that is not an option is words");
  });

  // [2026-10-24 05:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 D128-14/15 (R-ONE-ASK) — G2…G7 were the mid-run review question; the ONE question is now the confirm card at the start
  it("G2 (R-ONE-ASK) a planned job asks ONCE, before it runs: the confirm card — step 1 + the job wait, the `start` gate in step 1's checkpoint (no default, 15 min), nothing ran, quest-view", async () => {
    const c = await carded();
    assert.match(c.ack, /👉 Boss nhắn \*\*ok\*\* là em chạy liền cả chuỗi, xong em gửi kết quả một lần trong chat này\./);
    assert.match(c.ack, /\(Thẻ giữ tới \d\d:\d\d — quá giờ em dừng, không chạy; Boss nhắn lại khi cần\.\)$/);
    assert.deepEqual(c.ran, [], "nothing runs before ok");
    assert.equal((await statusOf(c.jobId)).status, "waiting_approval");
    const row = (await Js.getSteps(c.jobId)).find((s) => s.step_id === "tim_nghien_cuu")!;
    assert.equal(row.status, "waiting_approval");
    const g = Js.stepCheckpointOf(row)!.gate!;
    assert.deepEqual([g.kind, g.ask_id, g.default, g.options.map((o) => o.n)], ["start", "ask_tim_nghien_cuu_0", null, [1, 0]]);
    assert.equal(Date.parse(g.expires_at) - Date.parse(g.asked_at), G.START_WAIT_MS);
    assert.ok(Q.gateSchema.safeParse(g).success, "the start gate is inside the gate contract");
    const raw = await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [c.jobId]);
    const v = (await R.questViewOf(T, c.jobId, R.loadQuest(raw!.contract_json, T)!))!;
    assert.match(v.contract, /^quest-view@1.[0-9]+.0$/);
    assert.deepEqual([v.gate?.kind, v.gate?.to], ["start", "Hoàng Anh"]);
    assert.deepEqual(Q.questViewProblems(v), []);
    assert.ok(await mapSays(c.jobId, /Chờ Boss xác nhận để chạy cả chuỗi/));
  });

  it("G3 'ok' on the card ⇒ the WHOLE chain runs with no mid-run message or question; a round-2 doubt is kept as the limitation, said once in the ONE final message", async () => {
    const c = await carded({ reviews: ["fix", "fix"] });
    const ack = await I.handleGateReply(T, ACC, c.threadId, "ok", c.deps);
    assert.match(ack!, /^▶️ Dạ, em chạy liền cả chuỗi 2 bước «Tổng hợp nghiên cứu dinh dưỡng gan thành file Word» — xong em gửi kết quả một lần trong chat này, giữa chừng em không hỏi thêm\./);
    assert.ok(["completed_verified", "completed_partial"].includes(await until(c.jobId, ["completed_verified", "completed_partial"])));
    assert.deepEqual(c.ran, ["tim_nghien_cuu", "tao_file_word", "tao_file_word"], "the Word step is fixed once, never a third time");
    assert.ok(!c.sent.some((t) => /^(⏸|✔ Bước|↺|🔄|◐ Bước)/.test(t)), `quiet mid-run: ${c.sent.join(" | ")}`);
    const ends = c.sent.filter((t) => /^(✅ Xong việc|◐ Việc) «/.test(t));
    assert.equal(ends.length, 1, c.sent.join(" | "));
    assert.match(ends[0]!, /Giới hạn: /);
    assert.ok(c.delivered.includes("tong-hop v2.docx") && !c.delivered.includes("tong-hop v1.docx"), c.delivered.join(" | "));
    const g0 = Js.stepCheckpointOf((await Js.getSteps(c.jobId)).find((s) => s.step_id === "tim_nghien_cuu")!)!.gate!;
    assert.deepEqual([g0.resolved?.n, g0.resolved?.by, g0.applied], [1, "owner", true]);
    const ev = JSON.parse((await Js.getSteps(c.jobId)).find((s) => s.step_id === "tao_file_word")!.evidence_json) as { ref: string }[];
    assert.ok(ev.some((e) => e.ref === "rvw:cap.ask_tao_file_word_1"), JSON.stringify(ev));
    assert.equal(((await R.controlOf(T, c.jobId))?.asked ?? []).length, 0, "nobody was asked mid-run");
    assert.equal(await I.handleGateReply(T, ACC, c.threadId, "ok", c.deps), null, "no open question any more");
  });

  it("G4 other words at the card (the owner changes the request) ⇒ the card is dropped quietly (owner_reworded) and the words run as a normal turn; nothing ran", async () => {
    const c = await carded();
    assert.equal(await I.handleGateReply(T, ACC, c.threadId, "thêm phần thực đơn mẫu một ngày", c.deps), null);
    assert.deepEqual({ ...(await statusOf(c.jobId)) }, { status: "cancelled", failure_code: "owner_reworded" });
    assert.deepEqual(c.ran, []);
    assert.deepEqual(c.sent, [], "no message: the turn answers the words");
    assert.equal(await I.findOpenGate(T, ACC, c.threadId), null);
  });

  it("G5 '0' / 'huỷ' on the card ⇒ cancelled before any step ran, the steps left are skipped", async () => {
    const c = await carded();
    assert.match((await I.handleGateReply(T, ACC, c.threadId, "huỷ", c.deps))!, /^⏹ Dạ, em huỷ việc «Tổng hợp nghiên cứu dinh dưỡng gan thành file Word», chưa chạy bước nào\.$/);
    assert.deepEqual({ ...(await statusOf(c.jobId)) }, { status: "cancelled", failure_code: "owner_cancel" });
    assert.equal((await Js.getSteps(c.jobId)).find((s) => s.step_id === R.ASSEMBLE_STEP)!.status, "skipped");
    const c0 = await carded();
    assert.match((await I.handleGateReply(T, ACC, c0.threadId, "0", c0.deps))!, /^⏹ Dạ, em huỷ việc/);
    assert.deepEqual([c.ran, c0.ran], [[], []]);
  });

  it("G6 no answer in 15 minutes ⇒ the job STOPS and never runs (confirm_expired, no message); asked again it is NOT run — a new card is sent, and only its 'ok' runs the chain (D128-15)", async () => {
    const c = await carded();
    const late = { ...c.deps, now: () => Date.now() + G.START_WAIT_MS + 1000 };
    const gate = Js.stepCheckpointOf((await Js.getSteps(c.jobId)).find((s) => s.step_id === "tim_nghien_cuu")!)!.gate!;
    I.armGateTimers(T, c.jobId, gate, late);
    assert.equal(await until(c.jobId, ["cancelled"]), "cancelled");
    assert.equal((await statusOf(c.jobId)).failure_code, "confirm_expired");
    assert.deepEqual([c.ran, c.sent], [[], []], "stopped quietly, nothing ran");
    const said: string[] = [];
    const tell = { send: async (t: string) => void said.push(t) };
    assert.deepEqual(await St.questReaskExpired(T, c.jobId, tell, { deps: c.deps, principal: { accountId: ACC, userRef: "someone-else" } }), { ok: false, why: "not_owner" });
    assert.deepEqual(await St.questReaskExpired(T, c.jobId, tell, { deps: c.deps, now: () => new Date(Date.now() + St.REVIVE_MAX_MS + 3_600_000) }), { ok: false, why: "too_old" });
    const r = await St.questReaskExpired(T, c.jobId, tell, { deps: c.deps, principal: { accountId: ACC, userRef: OWNER } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^Dạ Boss, em nhận lại việc \*\*«Tổng hợp nghiên cứu dinh dưỡng gan thành file Word»\*\*/);
    assert.match(said[0]!, /👉 Boss nhắn \*\*ok\*\*/);
    assert.equal((await statusOf(r.newJobId)).status, "waiting_approval");
    assert.deepEqual(c.ran, [], "asked again, still not run");
    assert.deepEqual(await St.questReaskExpired(T, r.newJobId, tell, { deps: c.deps }), { ok: false, why: "not_expired" });
    assert.match((await I.handleGateReply(T, ACC, c.threadId, "ok", c.deps))!, /^▶️ Dạ, em chạy liền cả chuỗi/);
    assert.equal(await until(r.newJobId, ["completed_verified", "completed_partial"]), "completed_verified");
    assert.deepEqual(c.ran, ["tim_nghien_cuu", "tao_file_word"]);
  });

  it("G7 a NEW multi-step request replaces the job waiting at its card (Q125-12/15)", async () => {
    const c = await carded();
    const open = await I.findActiveQuestJob(T, ACC, c.threadId);
    assert.equal(open?.jobId, c.jobId);
    await I.replaceQuestJob(open!, c.deps);
    assert.deepEqual({ ...(await statusOf(c.jobId)) }, { status: "cancelled", failure_code: "replaced" });
    assert.ok(c.sent.some((t) => t.startsWith("⏹ Em dừng việc «Tổng hợp nghiên cứu dinh dưỡng gan")), c.sent.join(" | "));
    assert.equal(await I.findActiveQuestJob(T, ACC, c.threadId), null);
  });

  it("G8 job-event@1.2.0 owner_asked / owner_answered are byte-identical to the shared fixture the site tests (job-event.v1.2.json)", () => {
    const f = JSON.parse(fs.readFileSync(path.join(fixtureDir, "job-event.v1.2.json"), "utf8")) as Record<string, Record<string, unknown>>;
    for (const kind of ["owner_asked", "owner_answered"] as const) {
      const want = f[kind]!;
      const tenant = Number(String(want.idempotency_key).split(":")[1]);
      const built = Ev.buildJobEvent(tenant, { job_id: String(want.job_id), owner_user_ref: String(want.owner_user_ref), account_id: String(want.account_id), status: String(want.status) }, Number(want.seq), kind, { ...(want.step_id ? { step_id: String(want.step_id) } : {}), gate: want.gate as never });
      assert.deepEqual(JSON.parse(JSON.stringify(built)), want, kind);
    }
  });
});

// [2026-10-22 01:03 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W0 (D128-2/7/9, K1–K4 of the 11:56 case) — fuzzy option words, the ask cap, the owner's words as data,
// the ledger role, single_tool, cell commands before the job inbox.
describe("PHASE-0.128 W0 — K1–K4 hotfix", () => {
  const LABELS = { options: [{ n: 1, label: "Dùng bản hiện tại, em ghi rõ phần giới hạn (em đề xuất)" }, { n: 2, label: "Anh nhắn thêm thông tin, em sửa tiếp" }, { n: 0, label: "Huỷ việc" }] };

  it("W0-1 (K2) an option named in the owner's own words is that option — information stays information", () => {
    assert.deepEqual(G.classifyGateReply("dùng bảng hiện tại nhé", LABELS), { kind: "pick", n: 1, text: "" });
    assert.deepEqual(G.classifyGateReply("Dùng bản hiện tại đi em", LABELS), { kind: "pick", n: 1, text: "" });
    assert.deepEqual(G.classifyGateReply("anh nhắn thêm, em sửa tiếp nhé", LABELS), { kind: "pick", n: 2, text: "" });
    assert.deepEqual(G.classifyGateReply("huỷ việc này nhé", LABELS), { kind: "cancel" });
    assert.equal(G.classifyGateReply("thu khách hàng , em nhé", LABELS).kind, "info");
    assert.equal(G.classifyGateReply("dùng bản hiện tại nhưng thêm số tiền 2 triệu và tên khách", LABELS).kind, "info", "a real correction is not option 1");
    assert.equal(G.matchOptionLabel("bản này", LABELS.options), null, "one matched word is too little");
  });

  it("W0-2 (K2/K4 → D128-16) a doubt that outlives round 2 never asks: the step keeps its version (rvw:cap, resolved by default), no ask is recorded, the reviewer sees no owner words, the limitation is said at the end", async () => {
    const facts: string[] = [];
    const h = harness({ reviews: ["fix", "fix", "fix", "fix"] });
    const d = { ...h.deps, review: async (i: Parameters<typeof h.deps.review>[0]) => (facts.push(i.facts ?? ""), h.deps.review(i)) };
    const jobId = await startJob(d, String(thread++));
    await R.runQuestJob(T, jobId, d);
    assert.ok(["completed_verified", "completed_partial"].includes(await until(jobId, ["completed_verified", "completed_partial"])));
    assert.deepEqual(h.ran, ["tim_nghien_cuu", "tao_file_word", "tao_file_word"]);
    assert.ok(!h.sent.some((t) => t.startsWith("⏸")), h.sent.join(" | "));
    assert.ok(h.sent.some((t) => /Giới hạn:/.test(t)), "the doubt is stated at the end");
    const ck = Js.stepCheckpointOf((await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!)!;
    assert.equal(ck.gate?.ask_id, "ask_tao_file_word_1");
    assert.deepEqual(ck.gate?.resolved && { n: ck.gate.resolved.n, by: ck.gate.resolved.by }, { n: 1, by: "default" });
    assert.ok(ck.output.evidence_ref.includes("rvw:cap.ask_tao_file_word_1"));
    assert.ok(!facts.some((f) => /Chủ đã trả lời/.test(f)), facts.join(" | "));
    assert.equal(((await R.controlOf(T, jobId))?.asked ?? []).length, 0);
    assert.ok(await mapSays(jobId, /dùng bản hiện tại, ghi giới hạn \(không hỏi giữa chừng/));
  });

  it("W0-3 the cap: once per step, twice per job (pure)", () => {
    const a = (step_id: string, n: number) => ({ step_id, ask_id: `ask_${step_id}_${n}`, q: "Em còn băn khoăn: x", answer: null, n: null });
    assert.equal(G.gateCapped([], "s1"), false);
    assert.equal(G.gateCapped([a("s1", 1)], "s1"), true);
    assert.equal(G.gateCapped([a("s1", 1)], "s2"), false);
    assert.equal(G.gateCapped([a("s1", 1), a("s2", 1)], "s3"), true);
    assert.equal(G.ownerSaidFacts([a("s1", 1)]), "", "no answer ⇒ nothing to say");
    assert.match(G.ownerSaidFacts([{ ...a("s1", 1), answer: "thu khách hàng", n: 2 }]), /^Chủ đã trả lời .*«x» ⇒ thu khách hàng$/);
  });

  it("W0-4 (K1) a ledger step books ONE row — role ledger, no file in its result, a fixed rubric item for it; one-tool groups are not a background job", async () => {
    const C = await import("./quest-chain.js");
    const step = { id: "ghi_so", n: 1, do: "Ghi khoản thu 2 triệu của khách demo B", agent: { group: "ledger", executor: "journal.entry.record" }, product: null } as unknown as Parameters<typeof C.rubricOf>[0];
    assert.equal(C.roleOf(step), "ledger");
    assert.equal(C.roleOf({ ...step, agent: { group: "document", executor: "document.sheet.create" } } as never), "document");
    assert.match(C.resultSpec("ledger"), /KHÔNG tạo tệp/);
    assert.doesNotMatch(C.resultSpec("ledger"), /"file"/);
    assert.ok(C.rubricOf(step, {}).some((r) => r.id === "dung_so"));
    const J = await import("../agent/intake/job-request.js");
    assert.equal(J.singleToolOnly(["ledger"]), true);
    assert.equal(J.singleToolOnly(["ledger", "ledger"]), true);
    assert.equal(J.singleToolOnly(["ledger", "document"]), false);
    assert.equal(J.singleToolOnly([]), false);
  });

  it("W0-5 (K3) commands for the cell are never answers to a job: open / reset the Bảng nhanh, how to use", async () => {
    const { cellCommandOf } = await import("../agent/intake/cell-command.js");
    assert.equal(cellCommandOf("mở lại bảng nhanh cho anh nhé"), "panel");
    assert.equal(cellCommandOf("gửi link bảng nhanh"), "panel");
    assert.equal(cellCommandOf("đổi khoá bảng nhanh"), "panel_key");
    assert.equal(cellCommandOf("hướng dẫn"), "guide");
    assert.equal(cellCommandOf("mở lại twinzalo"), "panel"); // [2026-10-22 11:45 PM Johnny Chu - Chu Hoàng Anh] TZ0-5 — the "Làm mới link" button
    assert.equal(cellCommandOf("gửi link twin zalo"), "panel");
    assert.equal(cellCommandOf("mở bản đồ não"), "panel"); // [2026-10-23 09:42 PM Johnny Chu - Chu Hoàng Anh] the receipts' own hint
    for (const t of ["dùng bảng hiện tại nhé", "thu khách hàng , em nhé", "xong", "bảng nhanh bị lỗi rồi", "hướng dẫn khách thanh toán qua mã QR rồi ghi sổ khoản thu 2 triệu giúp anh với nhé em ơi"]) assert.equal(cellCommandOf(t), null, t);
  });
});

// [2026-10-22 01:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 W1 S128-B7 (GE-2) — the Gate Engine lacks a required field ⇒ ONE question BY THAT FIELD with a suggestion;
// "ok" = the suggestion becomes the field's value, the step runs again with it (not a limitation), the reviewer sees it as data.
describe("PHASE-0.128 W1 — ask by field", () => {
  it("W1-F1 (D128-16) a ledger step that lacks 'người nộp' never asks: ONE extra round fills the field with its SUGGESTED value (said as a suggestion, not the owner's answer); no false limitation", async () => {
    const prompts: string[] = [];
    const h = harness({ reviews: [] });
    let k = 0;
    const deps = {
      ...h.deps,
      runStep: async (i: Parameters<typeof h.deps.runStep>[0]) => {
        if (i.step.id !== "ghi_so") return h.deps.runStep(i);
        k++;
        prompts.push(i.prompt);
        return { ok: true, text: ledgerKq(k === 1 ? ["người nộp"] : []), toolsOk: ["book_record"], toolsFailed: [], toolOutputs: ["ok"], files: [], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } };
      },
    };
    const jobId = await ledgerJob(deps);
    await R.runQuestJob(T, jobId, deps);
    assert.ok(["completed_verified", "completed_partial"].includes(await until(jobId, ["completed_verified", "completed_partial"])));
    assert.equal(prompts.length, 2);
    assert.match(prompts[1]!, /Trường «doi_tuong» còn trống: dùng giá trị đề xuất «Khách lẻ» \(chủ CHƯA xác nhận/);
    assert.ok(!h.sent.some((t) => t.startsWith("⏸")), h.sent.join(" | "));
    assert.ok(!h.sent.some((t) => /Giới hạn:.*người nộp/.test(t)), "a filled field is not a limitation");
    assert.equal(((await R.controlOf(T, jobId))?.asked ?? []).length, 0, "nobody was asked");
    assert.ok(await mapSays(jobId, /Thiếu trường doi_tuong — dùng giá trị đề xuất «Khách lẻ», không hỏi giữa chừng/));
    const traces = await Db.getDb().all<{ trace_json: string }>("SELECT trace_json FROM assistant_job_attempts WHERE job_id = ? AND step_id = 'ghi_so' ORDER BY attempt_no", [jobId]);
    const layers = traces.map((t) => (JSON.parse(t.trace_json) as { gate: { verdict?: string; layers?: { g: string }[] } }).gate);
    assert.deepEqual(layers.map((l) => l.verdict), ["ask_owner_once", "pass"], "every attempt carries its gate-report layers (GE-6)");
    assert.equal(layers[0]!.layers?.length, 5);
    // W2 S128-B11/B13: the accepted research step carries its bridge-log (ready: ghi_so); the assemble checkpoint keeps final-output@1 with <ket_qua_cuoi>
    const rTrace = await Db.getDb().all<{ trace_json: string }>("SELECT trace_json FROM assistant_job_attempts WHERE job_id = ? AND step_id = 'tim_nghien_cuu' ORDER BY attempt_no DESC", [jobId]);
    const br = (JSON.parse(rTrace[0]!.trace_json) as { bridge?: { ready: string[]; data: string | null; checkpoint: string } }).bridge;
    assert.deepEqual([br?.ready, br?.checkpoint], [["ghi_so"], "job:tim_nghien_cuu:1"]);
    assert.match(br?.data ?? "", /^sha256:[0-9a-f]{64}$/);
    const asm = Js.stepCheckpointOf((await Js.getSteps(jobId)).find((s) => s.step_id === R.ASSEMBLE_STEP)!)!;
    const fo = (asm.output.data as { final_output?: { contract: string; schema_id: string; xml: string } }).final_output;
    assert.equal(fo?.contract, "final-output@1.0.0");
    assert.equal(fo?.schema_id, "ledger.write.v1");
    assert.match(fo?.xml ?? "", /^<ket_qua_cuoi schema_id="ledger.write.v1" job="job_[^"]+">\n {2}<du_lieu>\{"row":"22\/10 · thu · 2.000.000"/);
    assert.match(fo?.xml ?? "", /ghi_so ACCEPTED \(G1✓ G2✓ G3✓ G4✓ G5✓\)/);
  });
});

// [2026-10-22 04:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 64 G-2 — the job's token budget stops it at the next step boundary (the running step finishes), said plainly; G-1 the step gets its tool-call limit
describe("PHASE-0.128 doc 64 — token budget + loop limit", () => {
  // [2026-10-23 12:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-FB3 / FB4 (D127-18, doc 59 RF-2…RF-5) — a break no longer ends the job: it WAITS with a continuation and one question
  it("G-2 / G-1 over budget after step 1 ⇒ step 2 never starts (budget_exceeded): the job WAITS with continuation@1 + a `continue` gate naming the tool; 'ok' hands the step to the chat turn, the turn's reply settles it and the job finishes; each step got its max_tool_calls", async () => {
    const h = harness({ reviews: [] });
    const caps: (number | undefined)[] = [];
    const deps = { ...h.deps, tokenBudget: 10, runStep: async (i: Parameters<typeof h.deps.runStep>[0]) => (caps.push(i.maxToolCalls), h.deps.runStep(i)) };
    const threadId = String(thread++);
    const jobId = await startJob(deps, threadId);
    await R.runQuestJob(T, jobId, deps);
    assert.equal(await until(jobId, ["waiting_approval", "completed_partial", "failed"]), "waiting_approval");
    const step2 = (await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!;
    assert.deepEqual([step2.status, step2.error_code], ["waiting_approval", "budget_exceeded"]);
    const ck = Js.stepCheckpointOf(step2)!;
    assert.equal(ck.gate?.kind, "continue");
    assert.deepEqual([ck.continuation?.code, ck.continuation?.reason, ck.continuation?.pending[0]?.tool_hint, ck.continuation?.done.length], ["budget_exceeded", "tech", "document.write.create", 1]);
    assert.ok(ck.continuation!.done[0]!.say.length > 0, "the finished step has something to show (RF-1)");
    assert.ok(h.sent.some((t) => /hết ngân sách token của việc/.test(t) && /1\. Thu gọn kết quả, em làm tiếp ngay bằng document\.write\.create \(em đề xuất\)/.test(t) && /0\. Thôi, gửi phần đã xong/.test(t)), h.sent.join(" | "));
    assert.deepEqual(caps, [8], "only step 1 ran, with the light-step limit");
    // the owner: "ok" ⇒ the step is the chat turn's now; the job waits with no open question
    const r1 = await R.questResolveGate(T, jobId, { n: 1, text: "ok", by: "owner" }, deps);
    assert.equal(r1.state, "continuing");
    assert.equal((await R.controlOf(T, jobId))?.continue_single, "tao_file_word");
    assert.equal((await statusOf(jobId)).status, "waiting_approval");
    assert.equal(Js.stepCheckpointOf((await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!)!.continuation?.resolved?.by, "owner");
    // the chat turn did the step ⇒ settled as accepted by the owner, the DAG goes on to assemble
    const s = await R.continueStepFromTurn(T, jobId, "tao_file_word", { text: "Em đã viết file Word tổng hợp từ 6 nguồn, có trích dẫn.", by: "owner" }, deps);
    assert.equal(s.state, "settled");
    assert.match(s.text, /Bước 2 đã xong trong chat/);
    const fin = await until(jobId, ["completed_verified", "completed_partial", "failed"]);
    assert.ok(["completed_verified", "completed_partial"].includes(fin), fin);
    const step2b = (await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!;
    assert.equal(step2b.status, "completed_verified");
    assert.ok((JSON.parse(step2b.evidence_json) as { ref: string }[]).some((e) => e.ref === "rvw:owner.ask_tao_file_word_2"), step2b.evidence_json);
    assert.equal((await R.controlOf(T, jobId))?.continue_single, undefined);
    assert.equal((await R.continueStepFromTurn(T, jobId, "tao_file_word", { text: "x", by: "owner" }, deps)).state, "none", "settling twice does nothing");
  });

  // [2026-10-23 08:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR9 — owner test 19:47 / 19:51: the same "◐ Việc … xong một phần" sent twice
  it("OR9 a job is finished ONCE: the end message is sent once, a later run / a second finish of the same job sends nothing", async () => {
    const h = harness({ reviews: [] });
    const deps = { ...h.deps, tokenBudget: 10 };
    const jobId = await startJob(deps, String(thread++));
    await R.runQuestJob(T, jobId, deps);
    await until(jobId, ["waiting_approval"]);
    // [2026-10-24 05:08 PM Johnny Chu - Chu Hoàng Anh] D128-17 — the break's result goes out WITH its question (◐ **Việc «…»**); the timeout closes the job without a second one
    await R.questResolveGate(T, jobId, { n: null, text: "", by: "timeout" }, deps);
    await until(jobId, ["completed_partial", "failed"]);
    const heads = () => h.sent.filter((t) => /^(?:✅ Xong việc|◐ (?:\*\*)?Việc|✖ Việc) «/.test(t)).length;
    for (let k = 0; k < 50 && heads() === 0; k++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(heads(), 1, h.sent.join(" | "));
    await R.runQuestJob(T, jobId, deps);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(heads(), 1, "a run after the end sends nothing");
  });

  // [2026-10-23 08:19 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR10 — owner 19:59: no Quest Map link; rule: a link when the job is taken AND when the file is sent
  it("OR10 the Quest Map link: a start link that failed is retried at the next step boundary until it goes out (no step message needed); the delivered work always comes with a fresh link", async () => {
    const h = harness({ reviews: [] });
    let calls = 0;
    const deps = { ...h.deps, sendLink: async () => ++calls >= 2 };
    const jobId = await startJob(deps, String(thread++));
    await R.saveControl(T, jobId, (c) => ({ ...c, link_pending: true }));
    await R.runQuestJob(T, jobId, deps);
    assert.equal(await until(jobId, ["completed_verified"]), "completed_verified");
    for (let k = 0; k < 50 && calls < 3; k++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls, 3, "step 1 (fails) → step 2 (goes out) → the end; never again once sent");
    assert.equal((await R.controlOf(T, jobId))?.link_pending, undefined, "sent once ⇒ no more retries");
    assert.ok(!h.sent.some((t) => /^✔ Bước/.test(t)), "quiet mid-run (D128-16)");
  });

  it("FB3 (D128-17) the continue gate times out ⇒ closed QUIETLY (continue_expired: the result went out with the question), the step is skipped, the suggestion is NEVER applied; '2' ⇒ owner_new_job", async () => {
    const h = harness({ reviews: [] });
    const deps = { ...h.deps, tokenBudget: 10 };
    const jobId = await startJob(deps, String(thread++));
    await R.runQuestJob(T, jobId, deps);
    assert.equal(await until(jobId, ["waiting_approval"]), "waiting_approval");
    const card = h.sent.filter((t) => t.startsWith("◐ **Việc «"));
    assert.equal(card.length, 1, h.sent.join(" | "));
    assert.match(card[0]!, /\*\*Kết quả em có được:\*\*\n✔ Bước 1: /);
    assert.match(card[0]!, /\*\*Làm tiếp thế nào ạ\?\*\*/);
    // S127-FB6: the Map sees the break (quest-view@1.9 continuation + its continue gate), no rule broken
    const rawC = (await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]))!;
    const view = (await R.questViewOf(T, jobId, R.loadQuest(rawC.contract_json, T)!))!;
    assert.equal(view.contract, "quest-view@1.9.0");
    assert.deepEqual([view.continuation?.step_id, view.continuation?.code, view.continuation?.done, view.continuation?.pending, view.continuation?.resolved, view.gate?.kind], ["tao_file_word", "budget_exceeded", 1, 1, null, "continue"]);
    assert.deepEqual(Q.questViewProblems(view), []);
    assert.deepEqual(Q.questViewProblems({ ...view, gate: undefined }), ["continuation_without_gate"]);
    // S127-FB5: a new job may continue this one; the Map's "1" cannot run a chat turn — it says where to say ok, the gate stays open
    const cont = await I.findContinuable(T, ACC, String(thread - 1), Date.now());
    assert.equal(cont?.jobId, jobId);
    assert.match((await I.answerGateFromMap(T, jobId, view.gate!.ask_id, 1, "", deps)) ?? "", /nhắn «ok» trong Zalo/);
    assert.ok(await I.findOpenGate(T, ACC, String(thread - 1)), "still open after the Map's 1");
    const sentAtBreak = h.sent.length;
    const r = await R.questResolveGate(T, jobId, { n: null, text: "", by: "timeout" }, deps);
    assert.deepEqual(r, { state: "ended", text: "" });
    assert.ok(["completed_partial", "failed"].includes(await until(jobId, ["completed_partial", "failed"])));
    await new Promise((res) => setTimeout(res, 50));
    assert.deepEqual(h.sent.slice(sentAtBreak), [], "no second result, no 'Hết giờ chờ'");
    const row = (await Js.getSteps(jobId)).find((s) => s.step_id === "tao_file_word")!;
    assert.deepEqual([row.status, row.error_code], ["skipped", "continue_expired"]);
    assert.equal(Js.stepCheckpointOf(row)!.continuation?.resolved?.by, "timeout");
    assert.equal((await R.controlOf(T, jobId))?.continue_single, undefined, "a timeout never hands the step to a chat turn");
    assert.equal((await I.findContinuable(T, ACC, String(thread - 1), Date.now()))?.jobId, jobId, "timed out ⇒ still reusable by a new job inside the window (RF-7)");
    assert.equal(await I.findContinuable(T, ACC, String(thread - 1), Date.now() + 26 * 3_600_000), null, "…but not after it");
    // S127-FB5: a NEW multi-step request while the step waits ⇒ superseded (partial, products kept), not cancelled
    const jobId3 = await startJob(deps, String(thread++));
    await R.runQuestJob(T, jobId3, deps);
    await until(jobId3, ["waiting_approval"]);
    const sentBefore = h.sent.length;
    assert.ok(await I.replaceQuestJob({ tenantId: T, jobId: jobId3, goal: "x" }, deps));
    assert.ok(["completed_partial", "failed"].includes(await until(jobId3, ["completed_partial", "failed", "cancelled"])));
    const row3 = (await Js.getSteps(jobId3)).find((s) => s.step_id === "tao_file_word")!;
    assert.deepEqual([row3.status, row3.error_code, Js.stepCheckpointOf(row3)!.continuation?.resolved?.by], ["skipped", "superseded", "superseded"]);
    assert.ok(h.sent.slice(sentBefore).length <= 1, h.sent.slice(sentBefore).join(" | "));
    const viewC = (await R.questViewOf(T, jobId3, R.loadQuest((await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId3]))!.contract_json, T)!))!;
    assert.deepEqual([viewC.contract, viewC.continuation?.resolved?.by, viewC.gate], ["quest-view@1.9.0", "superseded", undefined]);
    assert.deepEqual(Q.questViewProblems(viewC), []);
    const jobId2 = await startJob(deps, String(thread++));
    await R.runQuestJob(T, jobId2, deps);
    await until(jobId2, ["waiting_approval"]);
    const r2 = await R.questResolveGate(T, jobId2, { n: 2, text: "", by: "owner" }, deps);
    assert.equal(r2.state, "ended");
    assert.match(r2.text, /^Dạ\. Boss nhắn việc mới cho em/);
    await until(jobId2, ["completed_partial", "failed"]);
    assert.equal((await Js.getSteps(jobId2)).find((s) => s.step_id === "tao_file_word")!.error_code, "owner_new_job");
  });
});

// [2026-10-22 11:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-GE9 — a MONEY step (R3, or schema side effect money) never applies the suggestion by itself:
// its gates have no default, the message and the reminder say so, the deadline STOPS the job (owner_timeout) and past the ask cap it stops (money_needs_owner).
describe("PHASE-0.128 GE-9 — money is never decided by a timeout", () => {
  it("GE9-1 money gates have no default; the text says the job stops at the deadline; a normal gate is unchanged", async () => {
    const step = { id: "chi_tien", n: 2, do: "Chi 18,5 triệu marketing", agent: { group: "ledger", executor: "journal.entry.record", purpose: "step", max_steps: 6, timeout_s: 180 }, in: [], depends_on: [], risk: "R3", approval: "owner", review: false, acceptance: ["approval"] } as never;
    const now = new Date("2026-10-22T05:00:00Z");
    const rg = G.reviewGate({ step, review: undefined, n: 1, to: "Hoàng Anh", now, money: true });
    const fg = G.fieldGate({ step, field: "so_tien", question: "Số tiền chi?", suggest: "18.500.000", n: 1, to: "Hoàng Anh", now, money: true });
    assert.equal(rg.default, null);
    assert.equal(fg.default, null);
    assert.equal(G.reviewGate({ step, review: undefined, n: 1, to: "", now }).default, G.GATE_ACCEPT, "not money ⇒ unchanged");
    const plan = { goal: "Duyệt chi marketing", steps: [step, step] } as never;
    const txt = G.gateText(plan, step, rg, (s) => s);
    assert.match(txt, /liên quan tiền nên em KHÔNG tự làm/);
    assert.match(txt, /quá giờ em dừng việc, không tự duyệt\.$/);
    assert.doesNotMatch(txt, /quá giờ em làm theo đề xuất/);
    assert.match(G.gateReminderText(rg), /em sẽ DỪNG việc này — khoản tiền em không tự duyệt/);
    assert.ok(Q.gateSchema.safeParse(rg).success && Q.gateSchema.safeParse(fg).success, "default null is inside the gate contract");
    const R2 = await import("./quest-runner.js");
    assert.equal(R2.isMoneyStep(step as never), true);
    assert.equal(R2.isMoneyStep({ ...(step as object), risk: "R1" } as never), false);
  });

  // [2026-10-24 05:15 PM Johnny Chu - Chu Hoàng Anh] D128-16 — no mid-run gate is left to time out; the money rule that stays: a doubt on money is never kept "by default", the job stops.
  // (a money step lacking a FIELD cannot reach the field branch in a quest today: G5 waits for an approval first — R3 executors are never planned, D128-19 batches approvals)
  it("GE9-2 (D128-16) a MONEY step still in doubt after round 2 is never kept by default: it stops (money_needs_owner), said once, nothing accepted, no question left open", async () => {
    const prompts: string[] = [];
    const h = harness({ reviews: ["fix", "fix"] });
    const deps = {
      ...h.deps,
      runStep: async (i: Parameters<typeof h.deps.runStep>[0]) => {
        if (i.step.id !== "ghi_so") return h.deps.runStep(i);
        prompts.push(i.prompt);
        return { ok: true, text: ledgerKq([]), toolsOk: ["book_record"], toolsFailed: [], toolOutputs: ["ok"], files: [], usage: { tokens_in: 10, tokens_out: 5, ms: 5 } };
      },
    };
    const jobId = await ledgerJob(deps);
    // the planner never offers an R3 executor to a quest — the money flag (and a review) is set on the stored contract, what the runner reads
    const raw = (await Db.getDb().get<{ contract_json: string }>("SELECT contract_json FROM assistant_jobs WHERE job_id = ?", [jobId]))!;
    const c = JSON.parse(raw.contract_json) as { inputs: { plan: { steps: { id: string; risk: string; review: boolean }[] } } };
    Object.assign(c.inputs.plan.steps.find((s) => s.id === "ghi_so")!, { risk: "R3", review: true });
    await Db.getDb().run("UPDATE assistant_jobs SET contract_json = ? WHERE job_id = ?", [JSON.stringify(c), jobId]);
    assert.equal(R.isMoneyStep(R.loadQuest(JSON.stringify(c), T)!.plan.steps.find((s) => s.id === "ghi_so")!), true);
    await R.runQuestJob(T, jobId, deps);
    const st = await until(jobId, ["completed_partial", "failed", "completed_verified"]);
    assert.notEqual(st, "completed_verified");
    assert.equal(prompts.length, 2, "fixed once, never a third time");
    const row = (await Js.getSteps(jobId)).find((s) => s.step_id === "ghi_so")!;
    assert.deepEqual([row.status, row.error_code], ["failed", "money_needs_owner"]);
    assert.equal(h.sent.filter((t) => /khoản tiền này cần Boss duyệt trực tiếp, em không tự duyệt/.test(t)).length, 1, h.sent.join(" | "));
    assert.ok(!h.sent.some((t) => t.startsWith("⏸") || /em dùng bản hiện tại|dùng giá trị đề xuất/.test(t)), "never the accept sentence, never a mid-run question");
    assert.equal(await I.findOpenGate(T, ACC, String(thread - 1)), null);
  });
});
