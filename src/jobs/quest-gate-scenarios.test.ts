import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../wp-surface/wp-test-harness.js";

// [2026-10-22 04:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B16 — the six Gate Engine scenarios END TO END through the real runner (fake step turns,
// no model): what the owner actually sees when a worker slips. Lệch có ghi (40 S128-B16): the checklist named evals/eval-cases-gate.ts, but the gates are CODE —
// a real model adds nothing to "does G2 catch a tool outside the slice"; the real-model share is gate_first_pass_rate on live traffic (ops-day). Unit cases of
// each layer stay in gate/gate-engine.test.ts (E1–E7); these check the ROAD around them (fix round, field question, warning kept, job outcome).
//   S1 schema slip ⇒ G1 data_missing ⇒ one targeted fix round ⇒ verified
//   S2 a tool outside the step's slice ⇒ G2 warn (shadow, W1) with the tool name ⇒ the job goes on, the warning is in the trace
//   S3 a source without DOI / link ⇒ G3 source_without_link ⇒ fix round
//   S4 a ledger row missing a required field ⇒ G4 asks the owner ONE field question (suggestion first) ⇒ the job waits
//   S5 the same write twice in one step (retry / fix round) ⇒ ONE row: the key is job:step (book_record, D128-8)
//   S6 R2 with no draft ⇒ the step stops honestly (covered by quest-runner Q1-R4 + gate E6 — not repeated)

let ctx: WpTestContext;
let R: typeof import("./quest-runner.js");
let St: typeof import("./quest-start.js");
let Js: typeof import("./job-store.js");
let Rv: typeof import("./quest-review.js");
let Ex: typeof import("../executors/executor-registry.js");
let Db: typeof import("../db/index.js");

const OWNER = "8f2c1a7d9b3e4f60a1b2c3d4e5f60718293a4b5c6d7e8f9012345678abcdef0c";
const T = 4481;
const ACC = "100051";
let thread = 4183920051000;

before(async () => {
  ctx = await bootWpTest({});
  R = await import("./quest-runner.js");
  St = await import("./quest-start.js");
  Js = await import("./job-store.js");
  Rv = await import("./quest-review.js");
  Ex = await import("../executors/executor-registry.js");
  Db = await import("../db/index.js");
});
after(async () => ctx.close());

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const KQ = (summary: string, data: unknown) => `${summary}\n<ket_qua>${JSON.stringify({ summary, data })}</ket_qua>`;
const SOURCES = (n: number) => ({ sources: Array.from({ length: n }, (_, k) => ({ title: `Bài ${k + 1}`, year: "2025", doi: `10.1/g${k}`, finding: "kq" })) });
const RESEARCH = {
  goal: "Tìm nghiên cứu rồi viết file Word",
  steps: [
    { id: "tim", do: "Tìm 2 nghiên cứu mới về dinh dưỡng gan", executor: "research.paper.search", out: "nguon" },
    { id: "viet", do: "Viết file Word tổng hợp", executor: "document.write.create", in: ["nguon"], out: "file", depends_on: ["tim"] },
  ],
  assemble: { do: "Gửi file Word", deliver: "file" },
};
const LEDGER = {
  goal: "Ghi khoản thu vào sổ rồi viết báo cáo ngắn",
  steps: [
    { id: "ghi_so", do: "Ghi khoản thu 2 triệu vào sổ thu chi", executor: "journal.entry.record", out: "dong_so" },
    { id: "bao_cao", do: "Viết file Word báo cáo khoản vừa ghi", executor: "document.write.create", in: ["dong_so"], out: "file", depends_on: ["ghi_so"] },
  ],
  assemble: { do: "Gửi báo cáo", deliver: "file" },
};
type StepFn = (i: import("./quest-runner.js").StepRunInput) => import("./quest-runner.js").StepRunResult;
const ok = (over: Partial<import("./quest-runner.js").StepRunResult> = {}): import("./quest-runner.js").StepRunResult => ({ ok: true, text: "Xong.", toolsOk: ["search_scholar"], toolsFailed: [], toolOutputs: ["kết quả công cụ"], files: [], usage: { tokens_in: 1, tokens_out: 1, ms: 1 }, ...over });
const word = (k: string) => ok({ text: KQ("Bản Word", { file: "bao-cao.docx", sections: ["Mở đầu"] }), toolsOk: ["create_word_document"], files: [{ outputId: `co_${k.repeat(24)}`, mediaId: `cm_${k.repeat(24)}`, name: "bao-cao.docx", mime: DOCX, family: `fv_gate0000000${k}`, v: 1 }] });

function harness(steps: Record<string, StepFn[]>) {
  const sent: string[] = [];
  const calls: string[] = [];
  const prompts: Record<string, string[]> = {};
  const deps: import("./quest-runner.js").QuestDeps = {
    runStep: async (i) => {
      calls.push(`${i.step.id}#${i.attempt}`);
      (prompts[i.step.id] ??= []).push(i.prompt);
      const fns = steps[i.step.id] ?? [() => ok()];
      return fns[Math.min(i.attempt - 1, fns.length - 1)]!(i);
    },
    review: async (i) => Rv.buildReview(JSON.stringify({ checks: [{ id: "dung_viec", ask: "?", result: "pass", note: "" }], verdict: "pass", fix: null }), { ...i, modelName: "t", now: () => new Date() }),
    contentOf: async () => ({ text: "nội dung" }),
    send: async (_s, t) => (sent.push(t), true),
    sendLink: async () => true,
    journalOfOutputs: async (_s, ids) => Object.fromEntries(ids.map((id, n) => [id, 9400 + n])),
    journalRecord: async () => 9499,
    findDraft: async () => null,
    getDraft: async () => null,
    recentDocs: () => [],
    sleep: async () => {},
    now: () => Date.now(),
  };
  return { deps, sent, calls, prompts };
}

async function run(plan: unknown, h: ReturnType<typeof harness>) {
  process.env.QUEST_PARALLEL = "1";
  const threadId = String(thread++);
  const executors = Ex.loadExecutorRegistry().executors;
  await St.startQuest({ tenantId: T, accountId: ACC, threadId, userRef: OWNER, turnRef: `zh-gate:${threadId}`, text: "việc nhiều bước", recent: [], tasks: [], executors, available: new Set(executors.flatMap((e) => e.cell_tools)), llm: async () => JSON.stringify(plan), modelName: "t", deps: h.deps, autoRun: false });
  const row = await Db.getDb().get<{ job_id: string }>("SELECT job_id FROM assistant_jobs WHERE tenant_id = ? ORDER BY created_at DESC, job_id DESC LIMIT 1", [T]);
  const jobId = row!.job_id;
  await R.runQuestJob(T, jobId, h.deps);
  const st = (await Db.getDb().get<{ status: string }>("SELECT status FROM assistant_jobs WHERE job_id = ?", [jobId]))!.status;
  const layers = async (step: string) => (await Js.attemptTraces(jobId)).filter((a) => a.step_id === step).map((a) => a.trace?.gate.layers ?? []);
  return { jobId, status: st, layers };
}
const at = (ls: readonly { g: string; r: string; code?: string; field?: string }[], g: string) => ls.find((l) => l.g === g);

describe("PHASE-0.128 S128-B16 — Gate Engine scenarios through the runner", () => {
  it("S1 schema slip: a research step with no <ket_qua> data ⇒ G1 data_missing ⇒ ONE fix round names it ⇒ the job is verified", async () => {
    const h = harness({ tim: [() => ok({ text: "Em tìm được vài bài." }), () => ok({ text: KQ("2 nguồn", SOURCES(2)) })], viet: [() => word("a")] });
    const r = await run(RESEARCH, h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    assert.deepEqual(h.calls.filter((c) => c.startsWith("tim")), ["tim#1", "tim#2"]);
    const ls = await r.layers("tim");
    assert.deepEqual([at(ls[0]!, "G1")?.r, at(ls[0]!, "G1")?.code], ["fail", "data_missing"]);
    assert.equal(at(ls[1]!, "G1")?.r, "pass");
  });

  it("S2 a tool outside the step's slice ⇒ G2 warn with the tool's name (shadow in W1 — the registry already drops it at call time); the job goes on", async () => {
    const h = harness({ tim: [() => ok({ text: KQ("2 nguồn", SOURCES(2)), toolsOk: ["search_scholar", "send_to_contact"] })], viet: [() => word("b")] });
    const r = await run(RESEARCH, h);
    assert.equal(r.status, "completed_verified");
    const g2 = at((await r.layers("tim"))[0]!, "G2");
    assert.deepEqual([g2?.r, g2?.code, g2?.field], ["warn", "tool_not_allowed", "send_to_contact"]);
  });

  it("S3 a source with neither DOI nor link ⇒ G3 source_without_link ⇒ the fix round asks for the links ⇒ verified", async () => {
    const bare = { sources: [{ title: "Bài không nguồn", year: "2025", finding: "kq" }] };
    const h = harness({ tim: [() => ok({ text: KQ("1 nguồn", bare) }), () => ok({ text: KQ("1 nguồn", SOURCES(1)) })], viet: [() => word("c")] });
    const r = await run(RESEARCH, h);
    assert.equal(r.status, "completed_verified");
    assert.deepEqual(h.calls.filter((c) => c.startsWith("tim")), ["tim#1", "tim#2"]);
    const g3 = at((await r.layers("tim"))[0]!, "G3");
    assert.deepEqual([g3?.r, g3?.code], ["fail", "source_without_link"]);
    assert.match(h.prompts.tim![1]!, /doi|link|url/i, "the fix names what is missing");
  });

  // [2026-10-24 05:23 PM Johnny Chu - Chu Hoàng Anh] D128-16 (R-ONE-ASK) — was "G4 asks the owner ONE field question, the job waits": no mid-run question any more
  it("S4 a ledger row missing a required field ⇒ G4 names the field + its suggestion; ONE extra round uses the SUGGESTED value (said as unconfirmed) — no question, the chain goes on", async () => {
    const row = { row: "Thu 2.000.000", entry: { ngay: new Date().toISOString().slice(0, 10), loai: "thu", so_tien: 2000000 } };
    const full = { ...row, entry: { ...row.entry, doi_tuong: "Khách lẻ" } };
    const h = harness({ ghi_so: [() => ok({ text: KQ("Ghi khoản thu", row), toolsOk: ["book_record"] }), () => ok({ text: KQ("Ghi khoản thu", full), toolsOk: ["book_record"] })], bao_cao: [() => word("d")] });
    const r = await run(LEDGER, h);
    assert.equal(r.status, "completed_verified", h.sent.join(" | "));
    const g4 = at((await r.layers("ghi_so"))[0]!, "G4");
    assert.deepEqual([g4?.r, g4?.field], ["warn", "doi_tuong"]);
    assert.equal(h.prompts.ghi_so!.length, 2, h.calls.join(" | "));
    assert.match(h.prompts.ghi_so![1]!, /Trường «doi_tuong» còn trống: dùng giá trị đề xuất «Khách lẻ» \(chủ CHƯA xác nhận/);
    const ck = Js.stepCheckpointOf((await Js.getSteps(r.jobId)).find((s) => s.step_id === "ghi_so")!);
    assert.equal(ck?.gate ?? null, null, "no question was opened");
    assert.ok(!h.sent.some((t) => t.startsWith("⏸")), h.sent.join(" | "));
    assert.equal(h.calls.filter((c) => c.startsWith("bao_cao")).length, 1, "the next step ran");
  });
});

describe("PHASE-0.128 S128-B16 S5 — one write per step key (book_record inside a background step, D128-8)", () => {
  it("S5 the same entry written twice in ONE step (fix round / retry, other words) ⇒ the same key job:<job>:<step>:<book> ⇒ one row, the second says it was already there", async () => {
    const mod = await import("../agent/tools/owner-tools/book-record-tool.js");
    const rows = new Map<string, number>();
    const keys: string[] = [];
    const callSite = async (_s: unknown, name: string, args: Record<string, any>) => {
      if (name !== "journal.record") return { ok: true, result: { structuredContent: { success: true, data: {} } } };
      return {
        ok: true,
        result: {
          structuredContent: {
            success: true,
            data: {
              entries: (args.entries as any[]).map((e) => {
                keys.push(String(e.idempotency_key ?? e.source_ref ?? ""));
                const had = rows.get(e.idempotency_key);
                const id = had ?? rows.size + 500;
                rows.set(e.idempotency_key, id);
                return { idempotency_key: e.idempotency_key, entry_id: id, ref_code: `TC-${id}`, status: had ? "exists" : "created" };
              }),
            },
          },
        },
      };
    };
    const axis = { surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: [], userHash: "b".repeat(64), traceId: "t1", tenantId: 9, accountId: "100001", capture: { files: true, remember: true }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0, siteTools: [{ name: "journal.record" }, { name: "journal.void" }], quest: { jobId: "job_gatescenario001", stepId: "ghi_so", allow: ["book_record"], role: "ledger" } } as never;
    const mk = (text: string) => mod.createBookRecordTool({ axis, batch: [{ text }] as never, isolated: false }, { scopeOf: () => ({ keyId: 9 }) as never, callSite: callSite as never });
    const input = { book: "cashbook", entries: [{ type: "income", amount: "2 triệu", counterparty: "Khách lẻ" }] };
    const first = String(await (mk("ghi khoản thu 2 triệu").execute as (i: unknown) => Promise<unknown>)(input));
    const second = String(await (mk("ghi lại khoản thu 2 triệu cho đủ người nộp").execute as (i: unknown) => Promise<unknown>)(input));
    assert.match(first, /^Đã ghi sổ thu chi/);
    assert.match(second, /^Đã ghi trước đó rồi/);
    assert.equal(rows.size, 1, "one row whatever the words of the second round");
    assert.equal(new Set(keys).size, 1);
    // the key is a hash of job:step:book (job:cb_<16 hex>) — the same entry in ANOTHER step of the job is another row (keyed by the step, not by the words)
    const other = mod.createBookRecordTool({ axis: { ...(axis as object), quest: { jobId: "job_gatescenario001", stepId: "ghi_so_2", allow: ["book_record"], role: "ledger" } } as never, batch: [{ text: "ghi khoản thu 2 triệu" }] as never, isolated: false }, { scopeOf: () => ({ keyId: 9 }) as never, callSite: callSite as never });
    assert.match(String(await (other.execute as (i: unknown) => Promise<unknown>)(input)), /^Đã ghi sổ thu chi/);
    assert.equal(rows.size, 2);
    assert.match(keys[0]!, /^job:cb_[0-9a-f]{16}$/);
  });
});
