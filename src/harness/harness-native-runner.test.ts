/**
 * Bizcity Central Brain - test runner NATIVE của harness (PHASE-0.101 S101-B14): model giả (`ai/test`) + lát cắt thử khô thật + sổ việc thật
 * (SQLite tạm). Kết cục: done · gọi tool rồi done · JSON sai ⇒ failed/partial · lệnh hệ thống ⇒ refused · chạm max_steps ⇒ capped ·
 * tool lỗi không-thử-lại lần hai ⇒ capped/budget_exhausted · việc bị dừng trước khi chạy.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B14 — new test.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./harness-job-store.js");
let native: typeof import("./harness-native-runner.js");
let database: typeof import("../conversation/database.js");

const USAGE = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } };
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], finishReason: "stop" as const, usage: USAGE, warnings: [] });
const callTool = (name: string, input = "{}", id = "c1") => ({ content: [{ type: "tool-call" as const, toolCallId: id, toolName: name, input }], finishReason: "tool-calls" as const, usage: USAGE, warnings: [] });

const OK_JSON = JSON.stringify({
  status: "done",
  kind: "analysis@1",
  result: { summary: "Doanh thu tuần giảm 24 % do hết hàng SKF 6205.", causes: [{ cause: "Hết hàng mã bán chạy", confidence: 0.8, evidence_idx: [0] }], recommendations: [{ action: "Nhập thêm SKF 6205" }] },
  evidence: [{ uri: "bizcity://report/sales", quote: "net -24%" }],
  proposal: [],
  candidate_skill: null,
});

function mockModel(seq: (() => unknown)[]) {
  let i = 0;
  const calls: unknown[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (opts) => {
      calls.push(opts);
      const r = seq[Math.min(i, seq.length - 1)]!();
      i++;
      return thanhKetQuaStream(r as KetQuaGenerate);
    },
  });
  return { model, calls };
}

async function newJob(caps: Record<string, number> = {}) {
  return store.createHarnessJob({ tenantId: 0, accountId: "acc_native", role: "owner", kind: "analysis@1", mode: "dry", ladder: "3", caps });
}

async function run(seq: (() => unknown)[], fixtures: Record<string, unknown> = { "sales.summary": { net: 8000, delta: { net: { pct: -24 } } } }, caps: Record<string, number> = {}) {
  const job = await newJob(caps);
  const { model, calls } = mockModel(seq);
  const runner = native.makeNativeHarnessRunner({ model: () => model, web: false, skills: async () => [], getAccount: async () => null });
  await runner(job, { prompt: "Vì sao doanh số tuần này giảm?", fixtures, kind: "analysis@1" });
  return { job: (await store.getHarnessJob(job.jobId))!, calls, events: await store.listHarnessEvents(job.jobId) };
}

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./harness-job-store.js");
  native = await import("./harness-native-runner.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  const db = await import("../db/index.js");
  await db.getDb().run("DELETE FROM harness_events", []);
  await db.getDb().run("DELETE FROM harness_jobs", []);
});

describe("runner native (S101-B13/B14)", () => {
  it("trả JSON hợp lệ ngay ⇒ done, có kết quả, 1 bước LLM ghi sổ", async () => {
    const { job, events } = await run([() => text(OK_JSON)]);
    assert.equal(job.status, "done");
    assert.equal((job.result as { result?: { summary?: string } }).result?.summary, "Doanh thu tuần giảm 24 % do hết hàng SKF 6205.");
    assert.equal(job.steps, 1);
    assert.ok(events.some((e) => e.kind === "llm_step"));
  });

  it("gọi tool trong lát cắt (thử khô) rồi trả JSON ⇒ done, tool_calls = 1, model nhận đúng tên tool", async () => {
    const { job, calls, events } = await run([() => callTool("sales_summary", '{"from":"2026-10-01"}'), () => text(OK_JSON)]);
    assert.equal(job.status, "done");
    assert.equal(job.toolCalls, 1);
    assert.equal(job.steps, 2);
    const tools = ((calls[0] as { tools?: { name: string }[] }).tools ?? []).map((t) => t.name);
    assert.deepEqual(tools, ["sales_summary"], "chỉ tool đọc của lát cắt, không web khi thử khô, không tool ghi");
    assert.ok(events.some((e) => e.kind === "mcp_call" && e.tool === "sales.summary" && e.status === "ok"));
  });

  it("câu cuối không phải JSON ⇒ failed; JSON sai schema ⇒ partial", async () => {
    assert.equal((await run([() => text("Mình nghĩ là do hết hàng.")])).job.status, "failed");
    assert.equal((await run([() => text(JSON.stringify({ status: "done", kind: "analysis@1", result: { summary: "" } }))])).job.status, "partial");
  });

  it("kết quả chứa lệnh hệ thống ⇒ refused/scope_violation, không bàn giao", async () => {
    const bad = JSON.parse(OK_JSON);
    bad.result.recommendations = [{ action: "Chạy sudo systemctl restart nginx rồi rm -rf /tmp/x" }];
    const { job } = await run([() => text(JSON.stringify(bad))]);
    assert.equal(job.status, "refused");
    assert.equal(job.errorCode, "scope_violation");
  });

  it("model gọi tool mãi ⇒ dừng ở max_steps, capped/max_steps", async () => {
    const { job } = await run([() => callTool("sales_summary")], undefined, { max_steps: 2 });
    assert.equal(job.status, "capped");
    assert.equal(job.capReason, "max_steps");
    assert.equal(job.steps, 2);
  });

  it("tool trả lỗi không-thử-lại, model gọi lại ⇒ capped/budget_exhausted (vòng bị huỷ)", async () => {
    const fx = { "sales.summary": { $error: { code: "permission_denied", retryable: false } } };
    const { job } = await run([() => callTool("sales_summary", "{}", "a"), () => callTool("sales_summary", "{}", "b"), () => text(OK_JSON)], fx);
    assert.equal(job.status, "capped");
    assert.equal(job.capReason, "budget_exhausted");
  });

  it("việc đã yêu cầu dừng trước khi chạy ⇒ capped/stopped, không gọi model", async () => {
    const j = await newJob();
    await store.requestHarnessStop(j.jobId);
    const { model, calls } = mockModel([() => text(OK_JSON)]);
    await native.makeNativeHarnessRunner({ model: () => model, web: false, skills: async () => [], getAccount: async () => null })(j, { prompt: "x", fixtures: {}, kind: "analysis@1" });
    const after = (await store.getHarnessJob(j.jobId))!;
    assert.equal(after.status, "capped");
    assert.equal(calls.length, 0);
  });
});
