/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18 — agent-config@1: defaults = the constants before, number > cell > env, locks, the
// runtime readers (parallel, idle hours, owner wait) follow the layers, the "plan" purpose reads the old "planner" box.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

const PASSWORD = "mat-khau-cfg-123";
const ACC = "100777";
let dataDir: string;
let app: Hono;
let cookie: string;
let database: typeof import("../../conversation/database.js");
type Json = Record<string, any>;
const call = async (method: string, p: string, body?: unknown): Promise<{ status: number; body: Json }> => {
  const r = await app.request(p, { method, headers: { cookie, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as Json };
};

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD, BOT_TIMEZONE: "UTC" });
  delete process.env.QUEST_PARALLEL;
  delete process.env.SESSION_IDLE_HOURS;
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  database = await import("../../conversation/database.js");
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  await (await import("../../config/account-store.js")).createAccount({ id: ACC, label: "Số cấu hình", tenantId: 41 });
});
after(async () => {
  delete process.env.SESSION_IDLE_HOURS;
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.127 S127-B18 agent-config@1", () => {
  it("defaults: parallel 1 (D127-11, S127-B19) · deadline 900 · wait 15 · idle 6 = the constants the code had; review rounds / plan steps locked", async () => {
    const r = await call("GET", "/api/agent-config");
    assert.equal(r.status, 200);
    assert.equal(r.body.cell.contract, "agent-config@1.0.0");
    assert.deepEqual(r.body.cell.limits, { deadline_s: 900, parallel: 1, owner_wait_min: 15, review_rounds: 2, plan_max_steps: 8, staff_quest: false });
    assert.equal(r.body.cell.memory.session_idle_hours, 6);
    assert.equal(r.body.cell.origin["limits.parallel"], "default");
    assert.ok(r.body.cell.locks["limits.review_rounds"]);
    assert.ok(r.body.numbers.some((n: Json) => n.account_id === ACC));
    assert.ok("plan" in r.body.cell.purposes && "review" in r.body.cell.purposes, "the two names the job really asks for");
  });

  it("number > cell > default: PUT cell then identity; the runtime readers follow; null removes the override", async () => {
    const R = await import("../../jobs/quest-runner.js");
    const G = await import("../../agent/intake/session-gate.js");
    assert.equal((await call("PUT", "/api/agent-config", { layer: "cell", key: "QUEST_PARALLEL", value: 4 })).status, 200);
    let n = (await call("GET", `/api/agent-config?account=${ACC}`)).body.numbers[0];
    assert.deepEqual([n.limits.parallel, n.origin["limits.parallel"]], [4, "cell"]);
    const put = await call("PUT", "/api/agent-config", { layer: "identity", account: ACC, key: "QUEST_PARALLEL", value: 2 });
    assert.equal(put.status, 200);
    assert.deepEqual([put.body.config.limits.parallel, put.body.config.origin["limits.parallel"]], [2, "identity"]);
    assert.equal(R.questParallel(ACC), 2, "the wave of this number");
    assert.equal(R.questParallel(), 4, "the cell value for others");
    await call("PUT", "/api/agent-config", { layer: "identity", account: ACC, key: "SESSION_IDLE_HOURS", value: 2 });
    assert.equal(G.sessionIdleHours(ACC), 2);
    assert.equal(G.sessionIdleHours(), 6);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "identity", account: ACC, key: "QUEST_PARALLEL", value: null })).body.config.limits.parallel, 4, "back to the cell value");
    await call("PUT", "/api/agent-config", { layer: "cell", key: "QUEST_PARALLEL", value: null });
    assert.equal(R.questParallel(), 1, "back to the default (D127-11)");
  });

  it("refused: out of range 400 · tenant layer / fixed limit 409 · unknown key 400 · identity without number 404 · bad body 400", async () => {
    assert.deepEqual([(await call("PUT", "/api/agent-config", { layer: "cell", key: "QUEST_PARALLEL", value: 9 })).body.code], ["out_of_range"]);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "tenant", key: "QUEST_PARALLEL", value: 2 })).status, 409);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "cell", key: "review_rounds", value: 3 })).status, 409);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "cell", key: "HISTORY_CONTEXT_LIMIT", value: 5 })).body.code, "unknown_key");
    assert.equal((await call("PUT", "/api/agent-config", { layer: "identity", key: "QUEST_PARALLEL", value: 2 })).status, 404);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "cell", key: "QUEST_PARALLEL", value: "2" })).status, 400);
    assert.equal((await call("GET", "/api/agent-config?account=nope!")).status, 400);
    assert.equal((await call("GET", "/api/agent-config?account=999999")).status, 404);
  });

  it("env layer: a live value is clamped (49 h ⇒ 48), garbage is skipped; the owner wait sets the gate's expiry", async () => {
    const C = await import("../../config/agent-config.js");
    process.env.SESSION_IDLE_HOURS = "49";
    assert.deepEqual(C.limitWithOrigin("SESSION_IDLE_HOURS", null), { value: 48, origin: "env" });
    process.env.SESSION_IDLE_HOURS = "abc";
    assert.deepEqual(C.limitWithOrigin("SESSION_IDLE_HOURS", null), { value: 6, origin: "default" });
    delete process.env.SESSION_IDLE_HOURS;
    const Gt = await import("../../jobs/quest-gate.js");
    const now = new Date("2026-10-21T16:00:00.000Z");
    const step = { id: "viet_word", n: 1, do: "x", agent: { group: "document", executor: null, purpose: "agent", max_steps: 4, timeout_s: 60 }, in: [], depends_on: [], risk: "R1", approval: "none", review: true, acceptance: [] } as never;
    assert.equal(Gt.reviewGate({ step, review: undefined, n: 1, to: "", now }).expires_at, "2026-10-21T16:15:00.000Z", "default 15 min");
    assert.equal(Gt.reviewGate({ step, review: undefined, n: 1, to: "", now, waitMs: 30 * 60_000 }).expires_at, "2026-10-21T16:30:00.000Z");
  });

  it("purposes: 'plan' empty reads the old 'planner' box (origin alias); its own box wins (origin cell)", async () => {
    const cfg = await import("../../llm-gateway/cell-llm-config.js");
    await cfg.saveCellLlmConfig({ purposes: { planner: { primary: "a/planner-old" } } });
    let p = (await call("GET", "/api/agent-config")).body.cell.purposes;
    assert.deepEqual([p.plan.model, p.plan.origin], ["a/planner-old", "alias"]);
    await cfg.saveCellLlmConfig({ purposes: { planner: { primary: "a/planner-old" }, plan: { primary: "a/plan" } } });
    p = (await call("GET", "/api/agent-config")).body.cell.purposes;
    assert.deepEqual([p.plan.model, p.plan.origin, p.review.origin], ["a/plan", "cell", "default"]);
  });

  // [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] S127-B26
  it("staff_quest: off by default; 1 / 0 / null on the number; 2 refused; the runtime switch follows", async () => {
    const C = await import("../../config/agent-config.js");
    assert.equal(C.staffQuestOn(ACC), false);
    let n = (await call("GET", `/api/agent-config?account=${ACC}`)).body.numbers[0];
    assert.deepEqual([n.limits.staff_quest, n.origin["limits.staff_quest"]], [false, "default"]);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "identity", account: ACC, key: "QUEST_STAFF", value: 1 })).status, 200);
    assert.equal(C.staffQuestOn(ACC), true);
    assert.equal(C.staffQuestOn(null), false, "only that number");
    n = (await call("GET", `/api/agent-config?account=${ACC}`)).body.numbers[0];
    assert.deepEqual([n.limits.staff_quest, n.origin["limits.staff_quest"]], [true, "identity"]);
    assert.equal((await call("PUT", "/api/agent-config", { layer: "identity", account: ACC, key: "QUEST_STAFF", value: 2 })).body.code, "out_of_range");
    await call("PUT", "/api/agent-config", { layer: "identity", account: ACC, key: "QUEST_STAFF", value: null });
    assert.equal(C.staffQuestOn(ACC), false);
  });

  it("needs the dashboard session", async () => {
    assert.equal((await app.request("/api/agent-config")).status, 401);
  });
});
