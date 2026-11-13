/**
 * Bizcity Central Brain - test cô lập tenant ĐI QUA runner native (PHASE-0.101 S101-B21, doc 95 §3 H5): hai tenant song song, model giả `ai/test`,
 * lát cắt/gọi tool/usage giả ghi lại tham số, sổ việc thật (SQLite tạm). T-ISO-6 (mạch LLM half-open) là ca của S101-B16.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-11 05:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B16/B21 — new test.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { thanhKetQuaStream, type KetQuaGenerate } from "../agent/streaming-model-test-helper.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./harness-job-store.js");
let native: typeof import("./harness-native-runner.js");
let quota: typeof import("../tenant/tenant-quota.js");
let database: typeof import("../conversation/database.js");

const USAGE = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 50, text: 50, reasoning: 0 } };
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], finishReason: "stop" as const, usage: USAGE, warnings: [] });
const callTool = (name: string, input = "{}", id = "c1") => ({ content: [{ type: "tool-call" as const, toolCallId: id, toolName: name, input }], finishReason: "tool-calls" as const, usage: USAGE, warnings: [] });
const OK_JSON = JSON.stringify({ status: "done", kind: "analysis@1", result: { summary: "Doanh số giảm do hết hàng.", causes: [], recommendations: [] }, evidence: [{ uri: "bizcity://report/sales" }] });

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

async function newJob(tenantId: number, accountId: string) {
  return store.createHarnessJob({ tenantId, accountId, userHash: `${"a".repeat(62)}${String(tenantId).padStart(2, "0")}`, role: "owner", kind: "analysis@1", mode: "dry", ladder: "3" });
}

before(async () => {
  dataDir = setupTestEnv();
  store = await import("./harness-job-store.js");
  native = await import("./harness-native-runner.js");
  quota = await import("../tenant/tenant-quota.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(async () => {
  quota.resetTenantQuota();
  const db = await import("../db/index.js");
  await db.getDb().run("DELETE FROM harness_events", []);
  await db.getDb().run("DELETE FROM harness_jobs", []);
});

describe("T-ISO-6 · mạch LLM của tenant (S101-B16)", () => {
  it("mạch vừa hết thời gian mở: chạy việc harness KHÔNG nhận lượt thăm dò ⇒ lượt chat thật kế tiếp vẫn qua mạch", async () => {
    const T = 21;
    const longAgo = Date.now() - 24 * 3600 * 1000;
    for (let i = 0; i < 10; i++) quota.recordLlmFailure(T, longAgo); // mở mạch ở quá khứ ⇒ giờ đã tới lúc thăm dò
    assert.equal(quota.peekCircuit(T).open, false, "chưa ai thăm dò ⇒ chưa chặn");
    const job = await newJob(T, "acc_t21");
    const { model } = mockModel([() => text(OK_JSON)]);
    await native.makeNativeHarnessRunner({ model: () => model, web: false, skills: async () => [], getAccount: async () => null })(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    assert.equal((await store.getHarnessJob(job.jobId))!.status, "done");
    assert.equal(quota.peekCircuit(T).open, false, "harness không được để mạch kẹt half-open");
    assert.doesNotThrow(() => quota.assertCircuitClosed(T), "lượt chat thật vẫn được làm lượt thăm dò");
  });

  it("mạch đang mở: việc kết thúc failed/tenant_circuit_open, model không bị gọi, không đổi trạng thái mạch", async () => {
    const T = 22;
    for (let i = 0; i < 10; i++) quota.recordLlmFailure(T);
    assert.equal(quota.peekCircuit(T).open, true);
    const job = await newJob(T, "acc_t22");
    const { model, calls } = mockModel([() => text(OK_JSON)]);
    await native.makeNativeHarnessRunner({ model: () => model, web: false, skills: async () => [], getAccount: async () => null })(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    const j = (await store.getHarnessJob(job.jobId))!;
    assert.equal(j.status, "failed");
    assert.equal(j.errorCode, "tenant_circuit_open");
    assert.equal(calls.length, 0, "không gọi model khi mạch mở");
    assert.equal(quota.peekCircuit(T).open, true, "mạch vẫn mở như trước, harness không ghi gì vào mạch");
  });

  it("mạch tenant 22 mở không ảnh hưởng việc của tenant 23", async () => {
    for (let i = 0; i < 10; i++) quota.recordLlmFailure(22);
    const job = await newJob(23, "acc_t23");
    const { model } = mockModel([() => text(OK_JSON)]);
    await native.makeNativeHarnessRunner({ model: () => model, web: false, skills: async () => [], getAccount: async () => null })(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    assert.equal((await store.getHarnessJob(job.jobId))!.status, "done");
  });
});


// [2026-10-11 05:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B21 — T-ISO-1…5: hai tenant chạy SONG SONG qua runner native
describe("T-ISO-1…5 · hai tenant song song qua runner native (S101-B21)", () => {
  const SLICE = [{ name: "sales.summary", description: "Doanh số", inputSchema: { type: "object", properties: {} }, readOnly: true }];

  type Seen = { toolCalls: { job: string; tenant: number; account: string; user: string }[]; models: number[]; usage: { tenant: number; account: string }[]; skillsFor: number[] };
  function deps(seen: Seen, skillByTenant: Record<number, string>) {
    return {
      model: (job: { tenantId: number }) => {
        seen.models.push(job.tenantId);
        return mockModel([() => callTool("sales_summary"), () => text(OK_JSON)]).model;
      },
      web: false,
      slice: async () => SLICE,
      callTool: async (job: { jobId: string; tenantId: number; accountId: string; userHash: string }) => {
        seen.toolCalls.push({ job: job.jobId, tenant: job.tenantId, account: job.accountId, user: job.userHash });
        await new Promise((r) => setTimeout(r, 5)); // xen kẽ hai việc
        return { ok: true as const, result: { structuredContent: { net: job.tenantId } } };
      },
      skills: async (job: { tenantId: number }) => {
        seen.skillsFor.push(job.tenantId);
        return [{ name: skillByTenant[job.tenantId]!, description: "kỹ năng riêng của tenant" }];
      },
      recordUsage: async (u: { tenantId: number; accountId: string }) => {
        seen.usage.push({ tenant: u.tenantId, account: u.accountId });
      },
      getAccount: async () => null,
    };
  }

  it("T-ISO-1/2/3/5: tool, model, usage, skill của mỗi việc đúng tenant/số của nó; token ghi cho cả tenant 0", async () => {
    const seen: Seen = { toolCalls: [], models: [], usage: [], skillsFor: [] };
    const d = deps(seen, { 24: "skill-cua-24", 0: "skill-cua-0" });
    const jA = await newJob(24, "acc_a");
    const jB = await newJob(0, "acc_b");
    const prompts: Record<string, string> = {};
    const capture = (key: string) => ({
      ...d,
      model: (job: { tenantId: number }) => {
        seen.models.push(job.tenantId);
        const m = mockModel([() => callTool("sales_summary"), () => text(OK_JSON)]);
        const orig = m.model.doStream.bind(m.model);
        (m.model as unknown as { doStream: typeof orig }).doStream = async (opts) => {
          prompts[key] ??= JSON.stringify((opts as { prompt?: unknown }).prompt ?? opts);
          return orig(opts);
        };
        return m.model;
      },
    });
    await Promise.all([
      native.makeNativeHarnessRunner(capture("A") as never)(jA, { prompt: "a", fixtures: null, kind: "analysis@1" }),
      native.makeNativeHarnessRunner(capture("B") as never)(jB, { prompt: "b", fixtures: null, kind: "analysis@1" }),
    ]);
    const a = (await store.getHarnessJob(jA.jobId))!;
    const b = (await store.getHarnessJob(jB.jobId))!;
    assert.equal(a.status, "done");
    assert.equal(b.status, "done");
    // T-ISO-1: mỗi lời gọi tool mang đúng việc/tenant/số/principal
    for (const c of seen.toolCalls) {
      const j = c.job === jA.jobId ? jA : jB;
      assert.equal(c.tenant, j.tenantId);
      assert.equal(c.account, j.accountId);
      assert.equal(c.user, j.userHash);
    }
    assert.equal(seen.toolCalls.length, 2);
    // T-ISO-2: model giải theo đúng tenant của từng việc
    assert.deepEqual([...seen.models].sort(), [0, 24]);
    // T-ISO-3: [2026-10-13 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G4) — tenant 0 (chủ cell) cũng vào sổ cái token (recordLlmUsage không đưa lên Hub); trước đây bị chặn ở runner
    assert.deepEqual(seen.usage, [{ tenant: 24, account: "acc_a" }, { tenant: 0, account: "acc_b" }]);
    assert.ok(a.inputTokens > 0 && a.outputTokens > 0, "token tenant 24");
    assert.ok(b.inputTokens > 0 && b.outputTokens > 0, "token tenant 0 ghi như tenant khác");
    const evB = await store.listHarnessEvents(jB.jobId);
    assert.ok(evB.some((e) => e.kind === "llm_step" && e.tokensIn > 0), "token theo bước (S101-B24)");
    // T-ISO-5: prompt của mỗi việc chỉ có skill của tenant mình
    assert.ok(prompts.A!.includes("skill-cua-24") && !prompts.A!.includes("skill-cua-0"));
    assert.ok(prompts.B!.includes("skill-cua-0") && !prompts.B!.includes("skill-cua-24"));
  });

  it("T-ISO-4: tenant 25 dùng hết khe lượt không làm chậm việc của tenant 26", async () => {
    const releases: (() => void)[] = [];
    for (let i = 0; i < 4; i++) releases.push(await quota.acquireTurnSlot(25)); // TENANT_MAX_CONCURRENT_TURNS mặc định 4
    const seen: Seen = { toolCalls: [], models: [], usage: [], skillsFor: [] };
    const d = deps(seen, { 25: "s25", 26: "s26" });
    const j25 = await newJob(25, "acc_25");
    const j26 = await newJob(26, "acc_26");
    const p25 = native.makeNativeHarnessRunner(d as never)(j25, { prompt: "x", fixtures: null, kind: "analysis@1" });
    await native.makeNativeHarnessRunner(d as never)(j26, { prompt: "y", fixtures: null, kind: "analysis@1" });
    assert.equal((await store.getHarnessJob(j26.jobId))!.status, "done", "tenant 26 xong trong khi tenant 25 còn chờ khe");
    assert.equal((await store.getHarnessJob(j25.jobId))!.status, "running", "tenant 25 đang đợi khe của chính nó");
    for (const r of releases) r();
    await p25;
    assert.equal((await store.getHarnessJob(j25.jobId))!.status, "done");
  });
});
