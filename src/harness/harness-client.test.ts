/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B2 — runner OpenClaw qua HTTP loopback (fetch giả): phiên theo việc, JSON kết quả kiểm zod, timeout ⇒ capped, 0 thử lại
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let store: typeof import("./harness-job-store.js");
let client: typeof import("./harness-client.js");
let result: typeof import("./harness-result.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({ HARNESS_ENABLED: "true" });
  store = await import("./harness-job-store.js");
  client = await import("./harness-client.js");
  result = await import("./harness-result.js");
  database = await import("../conversation/database.js");
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const ANALYSIS = {
  status: "done",
  kind: "analysis@1",
  result: { summary: "Doanh số tuần giảm 18 %, chủ yếu nhóm ống thép.", causes: [{ cause: "Hết hàng 3 mã bán chạy", confidence: 0.8, evidence_idx: [0, 1] }, { cause: "Giá đối thủ giảm", confidence: 0.4, evidence_idx: [] }], recommendations: [{ action: "Báo kho nhập 3 mã", proposal_idx: 0 }] },
  evidence: [{ uri: "bizcity://pack/sales", quote: "OT-16 stock 3", tool: "sales.summary" }, { uri: "bizcity://product/OT-20", quote: "stock 0", tool: "inventory.check" }],
  proposal: [{ kind: "tool_call", ref: "staff.notify", why: "báo kho" }],
  candidate_skill: { name: "doc-sut-giam-doanh-so", description: "Đọc sụt giảm doanh số theo nhóm hàng, kiểm tồn kho trước khi kết luận.", body_md: "## Khi nào dùng\nChủ hỏi vì sao doanh số giảm.\n## Các bước\n1. sales.summary theo nhóm\n2. inventory.check 5 mã bán chạy" },
  usage: { steps: 6, tool_calls: 4 },
};

function fakeFetch(reply: (url: string, init: RequestInit) => Response | Promise<Response>): { fetch: typeof fetch; calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] } {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ url: String(input), headers, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    return reply(String(input), init ?? {});
  }) as typeof fetch;
  return { fetch: f, calls };
}
const chat = (content: string, status = 200) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { status, headers: { "content-type": "application/json" } });

describe("harness-result (harness-job@1 §3.2/§3.3)", () => {
  it("tách JSON trong code fence, kiểm analysis@1, evidence_idx phải trỏ vào evidence thật", () => {
    const ok = result.parseHarnessResult("Đây là kết quả:\n```json\n" + JSON.stringify(ANALYSIS) + "\n```", "analysis@1");
    assert.equal(ok.ok, true);
    const bad = result.parseHarnessResult(JSON.stringify({ ...ANALYSIS, evidence: [] }), "analysis@1");
    assert.equal(bad.ok, false);
    assert.equal(!bad.ok && bad.status, "partial");
    const wrongKind = result.parseHarnessResult(JSON.stringify({ ...ANALYSIS, kind: "draft@1" }), "analysis@1");
    assert.equal(!wrongKind.ok && wrongKind.reason.includes("mong analysis@1"), true);
    const notJson = result.parseHarnessResult("Mình chưa tìm được gì.", "analysis@1");
    assert.equal(!notJson.ok && notJson.status, "failed");
    const refused = result.parseHarnessResult(JSON.stringify({ status: "refused", reason: "không có tool" }), "analysis@1");
    assert.equal(!refused.ok && refused.status, "refused");
  });
  it("equivalence@1 và draft@1", () => {
    const eq = result.parseHarnessResult(JSON.stringify({ kind: "equivalence@1", result: { query_item: "SKU-X", candidates: [{ sku: "OT-16", name: "Ống thép 16", confidence: 0.7, spec_match: [{ spec: "đường kính", ours: "16", theirs: "16", ok: true }], evidence_idx: [0] }], handling: "hỏi nhà cung cấp" }, evidence: [{ uri: "https://example.test/catalog" }] }), "equivalence@1");
    assert.equal(eq.ok, true);
    const dr = result.parseHarnessResult(JSON.stringify({ kind: "draft@1", result: { title: "KM cuối tuần", body_md: "# Giảm 10 %" } }), "draft@1");
    assert.equal(dr.ok, true);
    assert.equal(dr.ok && (dr.envelope.result as { needs_confirm: boolean }).needs_confirm, true);
  });

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] đo thật trên VPS: model (openai/gpt-5.6-luna) trả `status` sai 4 chữ hợp lệ, luôn ra
  // schema_invalid dù gọi đúng tool + có kết quả. Chốt bằng unit: synonym được chấp nhận; chuỗi lạ KHÔNG bị nuốt (vẫn báo lỗi thật).
  it("normalizeHarnessStatus: chuẩn hoá từ đồng nghĩa model hay trả, chuỗi lạ vẫn rớt xuống Zod", () => {
    for (const [raw, want] of [["success", "done"], ["OK", "done"], ["Completed", "done"], ["in-progress", "partial"], ["partial_success", "partial"], ["Error", "failed"], ["Failure", "failed"], ["Declined", "refused"], ["out of scope", "refused"]] as const) {
      assert.equal(result.normalizeHarnessStatus(raw), want, raw);
    }
    assert.equal(result.normalizeHarnessStatus("xyz_khong_ro_nghia"), "xyz_khong_ro_nghia", "chuỗi lạ giữ nguyên để Zod tự báo lỗi");
    assert.equal(result.normalizeHarnessStatus(42), 42, "không phải chuỗi thì giữ nguyên");
  });

  it("đo thật VPS 2026-10-11: model trả status='success' (openai/gpt-5.6-luna, sales.summary ok) ⇒ giờ phải done, không còn schema_invalid", () => {
    const r = result.parseHarnessResult(JSON.stringify({ status: "success", kind: "analysis@1", result: { summary: "Doanh số giảm do hết hàng.", causes: [], recommendations: [] }, evidence: [{ uri: "bizcity://pack/sales", tool: "sales.summary" }] }), "analysis@1");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.ok && r.envelope.status, "done");
  });

  it("status vô nghĩa thật sự vẫn báo schema_invalid (không nuốt lỗi thật)", () => {
    const r = result.parseHarnessResult(JSON.stringify({ status: "needs_human_review", kind: "analysis@1", result: { summary: "x", causes: [], recommendations: [] } }), "analysis@1");
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, "partial");
  });
});

describe("buildHarnessPrompt: regression guard (đừng để mất dòng nói rõ 4 giá trị status)", () => {
  it("prompt phải liệt kê đúng 4 giá trị done/partial/failed/refused bằng chữ", async () => {
    const store = await import("./harness-job-store.js");
    const clientMod = await import("./harness-client.js");
    const job = await store.createHarnessJob({ tenantId: 7, accountId: "900001", role: "owner", kind: "analysis@1", mode: "dry" });
    const prompt = clientMod.buildHarnessPrompt(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    for (const v of ['"done"', '"partial"', '"failed"', '"refused"']) assert.ok(prompt.includes(v), `prompt thiếu giá trị ${v}`);
  });
});

describe("harness-client (S101-B2)", () => {
  it("gọi /v1/chat/completions với phiên harness:<job>, user=job_id, token gateway; kết quả done ghi result/evidence/proposal/skill", async () => {
    const job = await store.createHarnessJob({ tenantId: 7, accountId: "100001", userHash: "a".repeat(64), role: "owner", kind: "analysis@1", mode: "dry", caseId: "HT-A1" });
    const fx = fakeFetch(() => chat("```json\n" + JSON.stringify(ANALYSIS) + "\n```"));
    const run = client.makeHarnessRunner({ fetch: fx.fetch, baseUrl: "http://localhost:18789/", token: "gw-token", model: "openclaw/twin-worker" });
    await run(job, { prompt: "Vì sao doanh số tuần này giảm?", fixtures: { "sales.summary": {} }, kind: "analysis@1" });
    assert.equal(fx.calls.length, 1);
    assert.equal(fx.calls[0].url, "http://localhost:18789/v1/chat/completions");
    assert.equal(fx.calls[0].headers["x-openclaw-session-key"], `harness:${job.jobId}`);
    assert.equal(fx.calls[0].headers.authorization, "Bearer gw-token");
    assert.equal(fx.calls[0].body.user, job.jobId);
    assert.equal(fx.calls[0].body.model, "openclaw/twin-worker");
    assert.equal(fx.calls[0].body.stream, false);
    const prompt = String((fx.calls[0].body.messages as { content: string }[])[0].content);
    assert.ok(prompt.includes("harness-job@1.0.0") && prompt.includes(job.jobId) && prompt.includes("Vì sao doanh số"));
    assert.ok(!prompt.includes("a".repeat(64)), "user_hash không vào prompt");
    const j = (await store.getHarnessJob(job.jobId))!;
    assert.equal(j.status, "done");
    assert.equal(j.kind, "analysis@1");
    assert.equal(j.steps, 1);
    assert.equal((j.result as { candidate_skill: { name: string } }).candidate_skill.name, "doc-sut-giam-doanh-so");
    assert.equal((j.result as { evidence: unknown[] }).evidence.length, 2);
  });

  it("JSON sai schema ⇒ partial/schema_invalid, không gọi lại; HTTP 5xx ⇒ failed; 0 thử lại", async () => {
    const j1 = await store.createHarnessJob({ tenantId: 7, accountId: "100001", role: "owner", kind: "analysis@1", mode: "dry" });
    const fx1 = fakeFetch(() => chat(JSON.stringify({ kind: "analysis@1", result: { summary: "x" } })));
    await client.makeHarnessRunner({ fetch: fx1.fetch, baseUrl: "http://localhost:18789" })(j1, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    const r1 = (await store.getHarnessJob(j1.jobId))!;
    assert.equal(r1.status, "partial");
    assert.equal(r1.errorCode, "schema_invalid");
    assert.equal(fx1.calls.length, 1);
    const j2 = await store.createHarnessJob({ tenantId: 7, accountId: "100001", role: "owner", kind: "analysis@1", mode: "live" });
    const fx2 = fakeFetch(() => new Response(JSON.stringify({ error: { message: "boom" } }), { status: 502 }));
    await client.makeHarnessRunner({ fetch: fx2.fetch, baseUrl: "http://localhost:18789" })(j2, { prompt: "p", fixtures: null, kind: "analysis@1" });
    const r2 = (await store.getHarnessJob(j2.jobId))!;
    assert.equal(r2.status, "failed");
    assert.equal(r2.errorCode, "upstream_error");
    assert.equal(fx2.calls.length, 1, "không thử lại");
  });

  it("quá trần thời gian ⇒ capped/timeout; cờ dừng trước khi chạy ⇒ capped/stopped", async () => {
    const j = await store.createHarnessJob({ tenantId: 7, accountId: "100001", role: "owner", kind: "analysis@1", mode: "dry", caps: { timeout_s: 60 } });
    const fx = fakeFetch(async (_u, init) => {
      await new Promise<void>((_res, rej) => init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("timeout"), { name: "TimeoutError" }))));
      return chat("{}");
    });
    // timeout thật tối thiểu 10 s ⇒ dùng caps nhỏ không được; thay vì chờ, giả lập abort ngay bằng fetch ném TimeoutError
    const fxAbort = fakeFetch(() => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); });
    await client.makeHarnessRunner({ fetch: fxAbort.fetch, baseUrl: "http://localhost:18789" })(j, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    const r = (await store.getHarnessJob(j.jobId))!;
    assert.equal(r.status, "capped");
    assert.equal(r.capReason, "timeout");
    void fx;
    const s = await store.createHarnessJob({ tenantId: 7, accountId: "100001", role: "owner", kind: "analysis@1", mode: "dry" });
    await store.requestHarnessStop(s.jobId);
    const fxNone = fakeFetch(() => chat("{}"));
    await client.makeHarnessRunner({ fetch: fxNone.fetch, baseUrl: "http://localhost:18789" })(s, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    assert.equal(fxNone.calls.length, 0, "việc đã dừng không gọi harness");
    assert.equal((await store.getHarnessJob(s.jobId))!.status, "capped");
  });
});

// [2026-10-11 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.101 reflect — runner OpenClaw ghi token vào sổ việc như runner native
describe("harness-client: token từ usage của OpenClaw", () => {
  it("việc done ghi input/output tokens từ usage của /v1/chat/completions", async () => {
    const job = await store.createHarnessJob({ tenantId: 7, accountId: "100001", role: "owner", kind: "analysis@1", mode: "dry" });
    const fx = fakeFetch(() => chat(JSON.stringify(ANALYSIS)));
    await client.makeHarnessRunner({ fetch: fx.fetch, baseUrl: "http://localhost:18789" })(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    const j = (await store.getHarnessJob(job.jobId))!;
    assert.equal(j.status, "done");
    assert.deepEqual([j.inputTokens, j.outputTokens], [100, 50]);
  });
});

// [2026-10-13 07:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B32 (G9) — token OpenClaw vào sổ cái (kể cả tenant 0), lời gọi hỏng ghi is_error
describe("harness-client: ghi sổ cái token (S107-B32)", () => {
  type Rec = Parameters<typeof import("../brain-core/usage/record.js").recordSideCallUsage>[0];
  it("HTTP 200 có usage ⇒ một lần ghi purpose harness_job, đúng tenant/account/token; tenant 0 cũng ghi", async () => {
    for (const tenantId of [7, 0]) {
      const job = await store.createHarnessJob({ tenantId, accountId: "100002", role: "owner", kind: "analysis@1", mode: "dry" });
      const got: Rec[] = [];
      const fx = fakeFetch(() => chat("```json\n" + JSON.stringify(ANALYSIS) + "\n```"));
      await client.makeHarnessRunner({ fetch: fx.fetch, baseUrl: "http://localhost:18789", model: "openclaw/twin-worker", recordUsage: async (i) => { got.push(i); } })(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
      assert.equal(got.length, 1);
      assert.equal(got[0]!.tenantId, tenantId);
      assert.equal(got[0]!.accountId, "100002");
      assert.equal(got[0]!.purpose, "harness_job");
      assert.deepEqual([got[0]!.usage?.prompt_tokens, got[0]!.usage?.completion_tokens, got[0]!.isError], [100, 50, false]);
    }
  });

  it("HTTP 500 ⇒ ghi is_error (không token)", async () => {
    const job = await store.createHarnessJob({ tenantId: 7, accountId: "100003", role: "owner", kind: "analysis@1", mode: "dry" });
    const got: Rec[] = [];
    const fx = fakeFetch(() => new Response("{}", { status: 500 }));
    await client.makeHarnessRunner({ fetch: fx.fetch, baseUrl: "http://localhost:18789", recordUsage: async (i) => { got.push(i); } })(job, { prompt: "p", fixtures: {}, kind: "analysis@1" });
    assert.equal(got.length, 1);
    assert.equal(got[0]!.isError, true);
    assert.equal(got[0]!.usage, null);
  });
});
