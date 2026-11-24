/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:04 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 (doc 50 §9 "Tra phạm vi") — /api/tuning/context/support/scope/:id + /support/scope-day: 401, 400, six steps,
// candidates with parts + result, pass-B reads joined to the picks (read / outside / unread), block tokens, <Scope> from a live snapshot, no phone in the payload, day summary.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let app: Hono;
let cookie: string;
const PASSWORD = "mat-khau-tra-pham-vi-134";
const ACC = "acc-scope-0";
const TH = "th-scope-1";
const ids: Record<string, number> = {};
// a fixed local day (BOT_TIMEZONE +07): 12:00 and 12:30 local, two days ago — the "one hour ago" fixture crossed midnight at 00:04 AM
const DAY = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const authed = (p: string) => app.request(p, { headers: { cookie } });
const PHONE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}/;

const diag = (over: Record<string, unknown> = {}) => ({
  contract: "turn-context@1.0.0",
  turn_id: "tr_s",
  built_at: new Date().toISOString(),
  message_count: 20,
  truncated: false,
  job_count: 1,
  jobs_complete: true,
  ref_count: 4,
  refs: ["TL-7301@v1", "SO-12", "JB-188", "TL-6990@v2"],
  source_checks: [
    { source: "history", status: "ok", ms: 3 },
    { source: "journal", status: "ok", ms: 41 },
    { source: "job_ledger", status: "ok", ms: 6 },
  ],
  token_estimate: 4500,
  build_ms: 212,
  policy_version: "1",
  route: "direct:read_document",
  valid: true,
  doc_ref: "TL-7301",
  ambiguous: false,
  open_job_refs: ["JB-188"],
  stale_count: 0,
  expired_count: 0,
  tc_route: "direct:read_document",
  tc_prefer: "read_document",
  route_why: "single_with_document",
  scope: {
    contract: "scope-resolver@1",
    intent: "document",
    candidates: 4,
    selected: ["TL-7301@v1", "SO-12", "JB-188"],
    threshold: 40,
    limit: 3,
    above: 3,
    top: [
      { ref: "TL-7301@v1", kind: "document", score: 89, parts: [90, 30, 100, 100, 100], why: ["ref:focus_doc", "intent:document"] },
      { ref: "SO-12", kind: "sheet", score: 58, parts: [50, 0, 60, 50, 80], why: ["ref:in_window", "time:recent"] },
      { ref: "JB-188", kind: "job", score: 52, parts: [30, 100, 20, 50, 40], why: ["ref:open_job", "job:live"] },
      { ref: "TL-6990@v2", kind: "document", score: 38, parts: [50, 0, 100, 50, 40], why: ["ref:in_window"] },
    ],
  },
  block_tokens: { recent: 2600, jobs: 900, pending: 0, references: 300, scope: 400, session: 300, total: 4500 },
  ...over,
});

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { createAccount } = await import("../../config/account-store.js");
  await createAccount({ id: ACC, label: "Số của Boss 0562 608 899", tenantId: 0 });
  const { getDb } = await import("../../db/index.js");
  const db = getDb();
  const at = `${DAY}T05:00:00.000Z`;
  const snapshot = `<TurnContext><References count="4" />\n<Scope contract="scope-resolver@1" pass="A" intent="document"><Pick ref="TL-7301@v1" kind="document" score="89" why="ref:focus_doc" /></Scope>\n</TurnContext>`;
  const meta = { reply_kind: "text", turn_context: diag({ snapshot, snapshot_until: new Date(Date.now() + 3_600_000).toISOString() }) };
  await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, input_tokens, meta) VALUES (0, ?, ?, 'message', ?, 173000, ?)", [ACC, TH, at, JSON.stringify(meta)]);
  ids.a = Number((await db.get<{ id: number }>("SELECT MAX(id) AS id FROM agent_turns"))!.id);
  await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (0, ?, ?, 'user', ?, ?)", [ACC, TH, "lấy ảnh hôm qua đăng lại, gọi 0912 345 678", new Date(Date.parse(at) + 1000).toISOString()]);
  await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (0, ?, ?, 'assistant', ?, ?)", [ACC, TH, "Dạ em đã soạn nháp", new Date(Date.parse(at) + 2000).toISOString()]);
  const calls = [
    { name: "twinsheet.rows", input: JSON.stringify({ ref: "SO-12" }) },
    { name: "vault.get", input: JSON.stringify({ ref: "TL-999" }) },
  ];
  await db.run("INSERT INTO agent_steps (tenant_id, account_id, turn_id, step_number, attempt, text, tool_calls, tool_results, tool_errors) VALUES (0, ?, ?, 1, 1, '', ?, '[]', '[]')", [ACC, ids.a, JSON.stringify(calls)]);
  // a turn with no Scope (nothing to pick): listed, 0 → 0
  const metaB = { turn_context: diag({ turn_id: "tr_b", scope: undefined, refs: [], doc_ref: null }) };
  await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, input_tokens, meta) VALUES (0, ?, ?, 'message', ?, 80000, ?)", [ACC, TH, `${DAY}T05:30:00.000Z`, JSON.stringify(metaB)]);
  ids.b = Number((await db.get<{ id: number }>("SELECT MAX(id) AS id FROM agent_turns"))!.id);
});
after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/tuning/context/support/scope (S134-C6)", () => {
  it("401 without login, 400 bad id / bad date, 404 unknown turn", async () => {
    assert.equal((await app.request(`/api/tuning/context/support/scope/${ids.a}`)).status, 401);
    assert.equal((await app.request("/api/tuning/context/support/scope-day")).status, 401);
    assert.equal((await authed("/api/tuning/context/support/scope/abc")).status, 400);
    assert.equal((await authed("/api/tuning/context/support/scope-day?date=hom-nay")).status, 400);
    assert.equal((await authed("/api/tuning/context/support/scope/999999")).status, 404);
  });

  it("one turn: six steps, candidates with parts + result, pass B joined to the picks, tokens, <Scope> xml, no phone", async () => {
    const res = await authed(`/api/tuning/context/support/scope/${ids.a}`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(PHONE.test(text), false, "no phone number in the payload");
    const j = JSON.parse(text);
    assert.deepEqual(Object.keys(j.steps), ["turn_context", "journal", "scope", "pass_b", "context", "answer"]);
    assert.equal(j.steps.turn_context.messages, 20);
    assert.equal(j.steps.journal.ms, 41);
    assert.deepEqual([j.steps.scope.candidates, j.steps.scope.above, j.steps.scope.selected], [4, 3, 3]);
    // router read TL-7301 (doc_ref) + model read SO-12 and TL-999 ⇒ 2 of 3 picks read, TL-999 outside, JB-188 unread
    assert.equal(j.steps.pass_b.read_selected, 2);
    assert.deepEqual(j.steps.pass_b.outside, ["TL-999"]);
    assert.deepEqual(j.steps.pass_b.unread, ["JB-188"]);
    assert.deepEqual(
      j.candidates.map((c: { result: string }) => c.result),
      ["selected_read", "selected_read", "selected", "below"],
    );
    assert.equal(j.candidates[0].parts.length, 5);
    assert.deepEqual(
      j.reads.map((r: { name: string; source: string }) => `${r.name}:${r.source}`),
      ["read_document:vault", "twinsheet.rows:sheet", "vault.get:vault"],
    );
    assert.equal(j.reads[0].ms, null, "per-tool time is not recorded — null, never guessed");
    assert.equal(j.tokens.scope, 400);
    assert.deepEqual(j.steps.context, { tc_tokens: 4500, turn_tokens: 173000 });
    assert.match(j.scope_xml, /^<Scope contract="scope-resolver@1"[\s\S]*<\/Scope>$/);
  });

  it("day list: both turns, the scoped one with read / outside counts; summary rates", async () => {
    type Day = { items: { turn_id: number; candidates: number; selected: number; read_selected: number; outside: number }[]; summary: { with_scope: number; read_selected_rate: number | null; outside_turns: number } };
    const j = (await (await authed(`/api/tuning/context/support/scope-day?tenant=0&date=${DAY}`)).json()) as Day;
    const a = j.items.find((x) => x.turn_id === ids.a);
    const b = j.items.find((x) => x.turn_id === ids.b);
    assert.ok(a && b);
    assert.deepEqual([a.candidates, a.selected, a.read_selected, a.outside], [4, 3, 2, 1]);
    assert.deepEqual([b.candidates, b.selected], [0, 0]);
    assert.equal(j.summary.with_scope, 1);
    assert.equal(j.summary.read_selected_rate, 0.667);
    assert.equal(j.summary.outside_turns, 1);
  });
});

// [2026-10-25 01:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C8 ("Dán mã lượt", S136-M4b) — the site prints substr(sha256(trace id), 0, 12); the cell finds the turn by it inside the window
describe("/support/scope-by-hash (S134-C8)", () => {
  it("the recipe is sha256 first 12 hex of the trace id; a pasted code is normalised", async () => {
    const { turnHashOf, normalizeTurnHash } = await import("../turn-context-support.js");
    assert.equal(turnHashOf("tr_s"), (await import("node:crypto")).createHash("sha256").update("tr_s", "utf8").digest("hex").slice(0, 12));
    assert.equal(turnHashOf("tr_s").length, 12);
    const h = turnHashOf("tr_s");
    assert.equal(normalizeTurnHash(`  ${h.toUpperCase()} `), h);
    assert.equal(normalizeTurnHash(`turn_hash=${h}`), h);
    assert.equal(normalizeTurnHash("zzzzzzzzzzzz"), null);
    assert.equal(normalizeTurnHash("abc"), null);
    assert.equal(normalizeTurnHash(""), null);
  });
  it("401 without login, 400 bad code, 404 unknown code with the 4 error fields", async () => {
    assert.equal((await app.request("/api/tuning/context/support/scope-by-hash?hash=000000000000")).status, 401);
    const bad = await authed("/api/tuning/context/support/scope-by-hash?hash=xyz");
    assert.equal(bad.status, 400);
    const e = ((await bad.json()) as { error: { code: string; message: string; hint: string; help_code: string } }).error;
    assert.deepEqual(Object.keys(e).sort(), ["code", "help_code", "hint", "message"]);
    const none = await authed("/api/tuning/context/support/scope-by-hash?hash=000000000000");
    assert.equal(none.status, 404);
    assert.equal(((await none.json()) as { error: { code: string } }).error.code, "turn_not_found");
  });
  it("a known code ⇒ the turn id, tenant and number; the turn of another tenant is not found; the id opens the same turn", async () => {
    const { turnHashOf } = await import("../turn-context-support.js");
    const a = (await (await authed(`/api/tuning/context/support/scope-by-hash?hash=${turnHashOf("tr_s")}`)).json()) as { turn_id: number; tenant_id: number; account_id: string };
    assert.equal(a.turn_id, ids.a);
    assert.equal(a.tenant_id, 0);
    assert.equal(a.account_id, ACC);
    const b = (await (await authed(`/api/tuning/context/support/scope-by-hash?hash=${turnHashOf("tr_b")}&tenant=0`)).json()) as { turn_id: number };
    assert.equal(b.turn_id, ids.b, "two turns, two codes");
    const wrong = await authed(`/api/tuning/context/support/scope-by-hash?hash=${turnHashOf("tr_s")}&tenant=999`);
    assert.ok(wrong.status === 404 || wrong.status === 400, "another tenant never finds it: " + wrong.status);
    assert.equal((await authed(`/api/tuning/context/support/scope/${a.turn_id}`)).status, 200);
  });
});
