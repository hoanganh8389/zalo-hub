/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B5 — `/api/ops/*`: one planned job with two attempts (trace 058), shapes the selfcheck reads.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-ops-123";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");
type Json = Record<string, any>;
const get = async (p: string): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { headers: { cookie } });
  return { status: r.status, body: (await r.json()) as Json };
};
const DAY = new Date().toISOString().slice(0, 10);

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD, BOT_TIMEZONE: "UTC" });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { getDb } = await import("../../db/index.js");
  const S = await import("../../jobs/job-store.js");
  const A = await import("../../jobs/agentic-contracts.js");
  const db = getDb();
  const t = new Date().toISOString();
  const contract = JSON.stringify({ origin: { account_id: "100001", surface: "zalo_1_1" }, inputs: { plan: { goal: "Gọi 0912345678 rồi tóm tắt", steps: [{ id: "s1", do: "tìm", depends_on: [] }] }, context: { request: "nhờ em gọi 0912345678", requester: "Anh Chu" } } });
  await db.run("INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at) VALUES ('job_route00001', 31, 'u', 'k-route', 'plan:p', 1, '', ?, 'running', 0, ?, ?)", [contract, t, t]);
  await db.run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, updated_at) VALUES ('job_route00001', 's1', 0, 'x', 'read', 'pending', 0, '[]', ?)", [t]);
  for (const n of [1, 2]) {
    const a = await S.beginAttempt("job_route00001", "s1", n);
    await S.finishAttempt(a.idempotency_key, { status: n === 1 ? "failed" : "ok" });
    await S.setAttemptTrace(a.idempotency_key, 500 + n, A.buildTrace({ role: "research", level: 3, minLevel: 3, tags: ["nhiem_vu"], inputChars: 10, model: "m", usage: { in: 100, out: 10, toolCalls: 1 }, ms: 1000, gate: { result: n === 1 ? "fail" : "pass", codes: n === 1 ? ["data_missing"] : [], fixSent: n === 1 } }));
  }
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.127 /api/ops/*", () => {
  it("day: ops-day@1 admin copy of today", async () => {
    const r = await get(`/api/ops/day?date=${DAY}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.contract, "ops-day@1.0.0");
    assert.equal(r.body.metrics.jobs_opened, 1);
    assert.equal(r.body.metrics.gate_first_pass_rate, 0);
    assert.equal((await get("/api/ops/day?date=21-10-2026")).status, 400);
  });

  it("jobs: the job line, phone masked", async () => {
    const r = await get(`/api/ops/jobs?date=${DAY}&tenant=31`);
    assert.equal(r.status, 200);
    assert.equal(r.body.jobs[0].job_id, "job_route00001");
    assert.ok(!JSON.stringify(r.body).includes("0912345678"));
  });

  it("job/:id: every attempt with its trace, no raw phone, requester masked", async () => {
    const r = await get("/api/ops/job/job_route00001");
    assert.equal(r.status, 200);
    assert.equal(r.body.steps[0].trace.length, 2);
    assert.deepEqual(r.body.steps[0].trace.map((x: Json) => [x.attempt, x.turn_id, x.trace.gate.result]), [[1, 501, "fail"], [2, 502, "pass"]]);
    assert.ok(!JSON.stringify(r.body).includes("0912345678"));
    assert.equal(r.body.intake.requester, "N***");
    assert.equal((await get("/api/ops/job/nope")).status, 400);
    assert.equal((await get("/api/ops/job/job_unknown000")).status, 404);
  });

  // [2026-10-23 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U4/U5 — the job tools of mockup §B: budget + stop explained, the per-call table, requests, cancel / retry guards
  it("job/:id S128-U5: budget by step, origin_turn_id (null without a thread), calls only for the job's own turn; requests + clients answer; cancel/retry guards", async () => {
    const r = await get("/api/ops/job/job_route00001");
    assert.equal(r.body.budget.spent, 220); // 2 attempts × (100 in + 10 out)
    assert.equal(r.body.budget.by_step.s1, 220);
    assert.equal(r.body.origin_turn_id, null);
    assert.equal(r.body.stop, null);
    assert.equal((await get("/api/ops/job/job_route00001/calls?turn=999")).status, 404); // not one of the job's turns
    assert.equal((await get("/api/ops/job/job_route00001/calls?turn=501")).status, 200);
    const rq = await get(`/api/ops/requests?date=${DAY}`);
    assert.equal(rq.status, 200);
    assert.equal(typeof rq.body.total, "number");
    assert.equal((await get("/api/ops/requests?date=bad")).status, 400);
    assert.ok(Array.isArray((await get("/api/ops/clients")).body.clients));
    const post = async (p: string, body: Json = {}) => {
      const x = await app.request(p, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: x.status, body: (await x.json()) as Json };
    };
    assert.equal((await post("/api/ops/job/nope/cancel")).status, 400);
    assert.equal((await post("/api/ops/job/job_unknown000/cancel")).status, 404);
    const rt = await post("/api/ops/job/job_route00001/retry", { budget: 10 });
    assert.equal(rt.status, 400);
    assert.equal(rt.body.code, "invalid_param");
    assert.ok(rt.body.hint && rt.body.help_code); // R-ERROR-UX four fields
    assert.equal((await post("/api/ops/job/job_route00001/retry")).body.code, "job_not_finished"); // running job: no retry
  });

  it("scoreboard: 5 capabilities, published = min", async () => {
    const r = await get("/api/ops/scoreboard");
    assert.equal(r.status, 200);
    assert.equal(r.body.contract, "agentic-scoreboard@1.0.0");
    assert.equal(Object.keys(r.body.levels).length, 5);
    assert.equal(r.body.published_level, Math.min(...Object.values(r.body.levels as Record<string, number>)));
    const L = await import("../../ops/ops-level.js"); // [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] S127-B8: the route keeps agentic-scoreboard@1
    assert.deepEqual(L.scoreboardProblems(L.agenticScoreboardSchema.parse(r.body)), []);
  });

  // [2026-10-21 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-U5 — ⑤ Phản hồi & học
  it("feedback: the owners' verdicts on finished jobs, newest first, words masked, the lesson kept; days capped; bad tenant 400", async () => {
    const { getDb } = await import("../../db/index.js");
    const db = getDb();
    const t = new Date().toISOString();
    const contract = JSON.stringify({ origin: { account_id: "100002", surface: "zalo_1_1" }, inputs: { plan: { goal: "Làm file Word dinh dưỡng", steps: [] } } });
    await db.run("INSERT INTO assistant_jobs (job_id, tenant_id, owner_user_ref, idempotency_key, skill_id, skill_version, skill_hash, contract_json, status, event_seq, created_at, updated_at, finished_at) VALUES ('job_route00002', 31, 'u', 'k-route2', 'plan:p', 1, '', ?, 'completed_verified', 3, ?, ?, ?)", [contract, t, t, t]);
    const items = [
      { contract: "feedback@1.0.0", verdict: "down", text: "", at: "2026-10-21T15:00:00.000Z", source: "zalo_reply", lesson: "Việc job_route00002: chủ chê (chưa nói lý do)" },
      { contract: "feedback@1.0.0", verdict: "fix", text: "thiếu bảng, gọi 0912345678", at: "2026-10-21T15:05:00.000Z", source: "map", lesson: "Việc job_route00002: chủ chê — thiếu bảng, gọi 0912345678" },
    ];
    const output = { contract: "step-output@1.1.0", job_id: "job_route00002", step_id: "assemble", attempt: 1, data: { feedback: { open_until: t, items } }, status: "ok", artifact_ref: null, artifact: null, evidence_ref: [], summary: "giao", out_key: null, error_code: null, usage: { tokens_in: 0, tokens_out: 0, ms: 0 }, at: t };
    await db.run("INSERT INTO assistant_job_steps (job_id, step_id, position, executor_id, side_effect, status, attempts, evidence_json, output_json, updated_at) VALUES ('job_route00002', 'assemble', 1, 'model.compose.text', 'read', 'completed_verified', 1, '[]', ?, ?)", [JSON.stringify({ output, reviews: [] }), t]);
    const r = await get("/api/ops/feedback?days=7&tenant=31");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.counts, { up: 0, down: 1, fix: 1, lessons: 2 });
    assert.equal(r.body.score, -1);
    assert.deepEqual(r.body.items.map((x: Json) => [x.verdict, x.source, x.account_id]), [["fix", "map", "100002"], ["down", "zalo_reply", "100002"]]);
    assert.ok(!JSON.stringify(r.body).includes("0912345678"), "phone masked in words and lesson");
    assert.equal(r.body.items[0].goal, "Làm file Word dinh dưỡng");
    assert.equal((await get("/api/ops/feedback?days=999")).body.days, 30);
    assert.equal((await get("/api/ops/feedback?tenant=abc")).status, 400);
    assert.equal((await get("/api/ops/feedback?tenant=31&account=999")).body.total, 0, "account filter");
  });

  // [2026-10-22 01:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B14 (D128-3) — registry-view@1
  it("registry: work kind by code on the real executors (mockup ①); site-only tools say why they are not in the job planner", async () => {
    const G = await import("../../ops/ops-registry.js");
    const r = await get("/api/ops/registry");
    assert.equal(r.status, 200);
    assert.equal(r.body.contract, "registry-view@1.0.0");
    assert.deepEqual(G.registryViewProblems(G.registryViewSchema.parse(r.body)), []);
    const row = (id: string) => (r.body.rows as Json[]).find((x) => x.id === id)!;
    assert.deepEqual(["journal.entry.record", "research.paper.search", "document.write.create", "document.ocr.read", "twinsheet.read", "sheets.values.append"].map((id) => row(id).work_kind), ["executor", "hermes", "hermes", "subagent", "executor", "executor"]);
    assert.deepEqual([row("twinsheet.read").in_quest, row("twinsheet.read").why_not], [false, "mcp_only"], "case 11:56: cell_tools empty ⇒ the planner never sees it");
    assert.equal(row("journal.entry.record").schema_id, "ledger.write.v1");
    assert.equal(row("research.paper.search").schema_id, "research.sources.v1");
    assert.deepEqual([r.body.counts.gate, r.body.counts.evaluation], [1, 1]);
    assert.equal(r.body.sources.mcp_cache, "no_tenant");
    const h = await get("/api/ops/registry?kind=hermes");
    assert.ok((h.body.rows as Json[]).length > 0 && (h.body.rows as Json[]).every((x) => x.work_kind === "hermes"));
    assert.equal((await get("/api/ops/registry?kind=zzz")).status, 400);
    assert.equal((await get("/api/ops/registry?tenant=abc")).status, 400);
    const t = await get("/api/ops/registry?tenant=31");
    assert.equal(t.body.sources.mcp_cache, "empty", "no listing cached ⇒ said, never fetched from the dashboard");
  });

  it("registry: the override in an executor JSON wins; site tools and delegation skills map to their kinds", async () => {
    const G = await import("../../ops/ops-registry.js");
    assert.equal(G.workKindOf({ id: "document.write.create", group: "document", work_kind: "executor" }), "executor");
    assert.equal(G.workKindOf({ id: "order.normalize", group: "ledger" }), "subagent");
    const m = G.mcpRows([{ name: "twinsheet_append", title: "Ghi dòng sổ", readOnly: false, destructive: false, bizcity: { group: "action", deprecatedAliasOf: null } }, { name: "old_tool", title: "", readOnly: true, destructive: false, bizcity: { deprecatedAliasOf: "twinsheet_append" } }]);
    assert.deepEqual(m.map((x) => [x.id, x.risk, x.work_kind, x.why_not]), [["twinsheet_append", "R1", "executor", "mcp_only"]]);
    const s = G.skillRows([{ name: "ghi-so-thu-chi", version: 2, status: "ready", pieces: 3 }, { name: "khong-uy-quyen", version: 1, status: "ready", pieces: 0 }, { name: "dang-dich", version: 1, status: "queued", pieces: 2 }]);
    assert.deepEqual(s.map((x) => [x.id, x.work_kind, x.in_quest, x.why_not]), [["skill:ghi-so-thu-chi@v2", "workflow", true, null], ["skill:dang-dich@v1", "workflow", false, "excluded"]]);
  });

  it("registry-view@1 fixture (s128): valid parses with no problem; each invalid case names its rule", async () => {
    const G = await import("../../ops/ops-registry.js");
    const { s128Dir } = await import("../../../contracts/checksum.js");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const f = JSON.parse(fs.readFileSync(path.join(s128Dir(), "registry-view.v1.json"), "utf8")) as { valid: unknown[]; invalid: { why: string; base: number; patch: Record<string, unknown>; code: string }[] };
    const patch = (base: unknown, p: Record<string, unknown>) => {
      const out = structuredClone(base) as Record<string, unknown>;
      for (const [k, v] of Object.entries(p)) {
        const ks = k.split(".");
        let o = out;
        for (const x of ks.slice(0, -1)) o = o[x] as Record<string, unknown>;
        o[ks[ks.length - 1]!] = v;
      }
      return out;
    };
    for (const v of f.valid) assert.deepEqual(G.registryViewProblems(G.registryViewSchema.parse(v)), []);
    for (const c of f.invalid) assert.ok(G.registryViewProblems(G.registryViewSchema.parse(patch(f.valid[c.base], c.patch))).includes(c.code), c.why);
  });

  // [2026-10-22 04:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U3 / U2
  it("workers: the eight roles of worker-registry@1, steps per role in the window; job/:id carries final_output (masked) when the job has one", async () => {
    const r = await get("/api/ops/workers?days=7");
    assert.equal(r.status, 200);
    assert.equal(r.body.contract, "worker-view@1.0.0");
    assert.deepEqual((r.body.rows as Json[]).map((x) => x.id), ["executor", "extractor", "ledger-writer", "researcher", "writer", "publisher", "notifier", "evaluator"]);
    assert.ok((r.body.rows as Json[]).every((x) => Number.isInteger(x.steps) && x.verified <= x.steps));
    assert.equal((await get("/api/ops/workers?tenant=abc")).status, 400);
    const { getDb } = await import("../../db/index.js");
    const t = new Date().toISOString();
    const ck = { output: { contract: "step-output@1.1.0", job_id: "job_route00002", step_id: "assemble", attempt: 1, data: { final_output: { contract: "final-output@1.0.0", job_id: "job_route00002", schema_id: "document.file.v1", xml: '<ket_qua_cuoi schema_id="document.file.v1">gọi 0912345678</ket_qua_cuoi>', at: t } }, status: "ok", artifact_ref: null, artifact: null, evidence_ref: [], summary: "giao", out_key: null, error_code: null, usage: { tokens_in: 0, tokens_out: 0, ms: 0 }, at: t }, reviews: [] };
    await getDb().run("UPDATE assistant_job_steps SET output_json = ? WHERE job_id = 'job_route00002' AND step_id = 'assemble'", [JSON.stringify(ck)]);
    const j = await get("/api/ops/job/job_route00002");
    assert.equal(j.body.final_output.schema_id, "document.file.v1");
    assert.ok(j.body.final_output.xml.startsWith("<ket_qua_cuoi"));
    assert.equal(j.body.final_output.xml.includes("0912345678"), false, "phone masked");
    assert.equal((await get("/api/ops/job/job_route00001")).body.final_output, null);
  });

  it("needs the dashboard session", async () => {
    const r = await app.request("/api/ops/day");
    assert.equal(r.status, 401);
  });
});
