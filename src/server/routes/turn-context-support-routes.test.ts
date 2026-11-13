/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S4 (doc 35 "Tra lượt") — /api/tuning/context/support/*: 401, search by phone digits / customer name,
// fail=1, timeline excerpts masked (no phone / email in the payload), a tenant number's text hidden, turn detail with a live vs an expired snapshot, case code, ?full=1, adherence shape.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let app: Hono;
let sessionCookie: string;
const PASSWORD = "mat-khau-tra-luot-132";
const ACC0 = "acc-sp-0"; // cell number (tenant 0): text visible, masked
const ACCT = "acc-sp-132"; // tenant number: text hidden (DASHBOARD_TENANT_REDACT on by default)
const TH = "th-boss-8811";
const turnIds: Record<string, number> = {};
let REF = "";

type Err = { error: { code: string; message: string; hint: string; help_code: string } };
const authed = (path: string) => app.request(path, { headers: { cookie: sessionCookie } });
const PHONE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}/;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

/** a production-shaped diagnostic (every field TurnContextDiag carries) */
function diag(turn: string, over: Record<string, unknown> = {}) {
  return {
    contract: "turn-context@1.0.0",
    turn_id: turn,
    built_at: new Date().toISOString(),
    message_count: 14,
    truncated: false,
    job_count: 1,
    jobs_complete: true,
    ref_count: 1,
    refs: ["TL-7180@v1"],
    source_checks: [
      { source: "history", status: "ok", ms: 2 },
      { source: "job_ledger", status: "ok", ms: 4 },
    ],
    token_estimate: 880,
    build_ms: 9,
    policy_version: "1",
    route: "chat",
    valid: true,
    doc_ref: null,
    ambiguous: false,
    open_job_refs: ["JB-41"],
    stale_count: 0,
    expired_count: 0,
    tc_route: null,
    tc_prefer: null,
    route_why: null,
    ...over,
  };
}
const door = { open: false, why: ["turn_context_direct"], source: "model", kind: "do", conf: 0.86, tasks: 1, tools: 12 };
const inbox = { job_id: "job_41", status: "waiting_owner", live: true, why: "ask_open", idle_min: 3, road: "passed" };

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { createAccount } = await import("../../config/account-store.js");
  await createAccount({ id: ACC0, label: "Số của Boss 0562 608 899", tenantId: 0 });
  await createAccount({ id: ACCT, label: "Số khách 0933 338 528", tenantId: 132 });
  const { getDb } = await import("../../db/index.js");
  const db = getDb();
  await db.run("INSERT INTO threads (account_id, thread_id, thread_type, display_name) VALUES (?, ?, 0, ?)", [ACC0, TH, "Nguyễn Văn Hưng"]);
  REF = (await import("../turn-context-support.js")).threadRef(ACC0, TH);
  const turn = async (key: string, acc: string, tenant: number, thread: string, at: string, meta: Record<string, unknown>, user: string, reply: string, steps: { text: string; calls: string[]; errors: string[] }[] = []) => {
    await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, input_tokens, meta) VALUES (?, ?, ?, 'message', ?, 1200, ?)", [tenant, acc, thread, at, JSON.stringify(meta)]);
    const id = Number((await db.get<{ id: number }>("SELECT MAX(id) AS id FROM agent_turns"))!.id);
    turnIds[key] = id;
    const t = Date.parse(at);
    await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (?, ?, ?, 'user', ?, ?)", [tenant, acc, thread, user, new Date(t + 1000).toISOString()]);
    await db.run("INSERT INTO messages (tenant_id, account_id, thread_id, role, content, created_at) VALUES (?, ?, ?, 'assistant', ?, ?)", [tenant, acc, thread, reply, new Date(t + 2000).toISOString()]);
    let n = 1;
    for (const s of steps)
      await db.run("INSERT INTO agent_steps (tenant_id, account_id, turn_id, step_number, attempt, text, tool_calls, tool_results, tool_errors) VALUES (?, ?, ?, ?, 1, ?, ?, '[]', ?)", [
        tenant,
        acc,
        id,
        n++,
        s.text,
        JSON.stringify(s.calls.map((name) => ({ name, input: "{}" }))),
        JSON.stringify(s.errors.map((name) => ({ name, error: "hết giờ" }))),
      ]);
  };
  // ok turn: a phone + an email in the person's message and in the reply
  await turn("ok", ACC0, 0, TH, iso(3 * 3_600_000), { reply_kind: "text", door, inbox, turn_context: diag("tr_ok") }, "anh gọi 0912 345 678 nhé, mail hung.nguyen@example.vn", "Dạ em gọi 0912345678 ngay ạ", [{ text: "Dạ em gọi 0912345678 ngay ạ", calls: [], errors: [] }]);
  // failed turn: the reply names JB-999 that nobody saw (TCA-5) — live snapshot, one tool failed
  await turn(
    "bad",
    ACC0,
    0,
    TH,
    iso(2 * 3_600_000),
    { reply_kind: "text", door, request: { kind: "single", decision: "single_tool", asked: false, slots_missing: [], intent: { source: "model", conf: 0.86, groups: [] } }, turn_context: diag("tr_bad", { snapshot: "<TurnContext v=\"1\"><Msg>[đã che]</Msg></TurnContext>", snapshot_until: new Date(Date.now() + 3_600_000).toISOString() }) },
    "tình hình việc sao rồi",
    "Việc JB-999 đang chạy ạ",
    [{ text: "", calls: ["journal_get", "read_document"], errors: ["read_document"] }],
  );
  // expired snapshot
  await turn("old", ACC0, 0, TH, iso(1 * 3_600_000), { turn_context: diag("tr_old", { snapshot: "<TurnContext/>", snapshot_until: new Date(Date.now() - 60_000).toISOString() }) }, "ok", "Dạ vâng");
  // a turn without diagnostic (not listed)
  await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (0, ?, ?, 'message', ?, ?)", [ACC0, TH, iso(30 * 60_000), JSON.stringify({ reply_kind: "text" })]);
  turnIds.plain = Number((await db.get<{ id: number }>("SELECT MAX(id) AS id FROM agent_turns"))!.id);
  // tenant number
  await turn("tenant", ACCT, 132, "th-khach-7777", iso(90 * 60_000), { turn_context: diag("tr_t") }, "số tôi 0987 654 321", "Dạ em ghi nhận");
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/tuning/context/support (S132-S4)", () => {
  it("chưa đăng nhập ⇒ 401 ở cả 4 route", async () => {
    for (const p of ["/api/tuning/context/support/search", `/api/tuning/context/support/thread?account=${ACC0}&thread=${TH}`, `/api/tuning/context/support/turn/${turnIds.ok}`, "/api/tuning/context/support/adherence"]) assert.equal((await app.request(p)).status, 401, p);
  });

  it("search: theo chữ số điện thoại (+84 ⇒ 0, bỏ khoảng trắng), nhãn số đã che, đếm lượt trượt", async () => {
    const r = await authed(`/api/tuning/context/support/search?tenant=0&q=${encodeURIComponent("+84 562.608")}`);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { conversations: { account_id: string; account_label: string; thread_ref: string; thread_label: string; turns: number; failed_turns: number; last_at: string }[]; retention_h: number };
    assert.equal(j.conversations.length, 1);
    const c = j.conversations[0]!;
    assert.equal(c.account_id, ACC0);
    assert.equal(c.thread_ref, REF);
    assert.match(c.thread_ref, /^th-[0-9a-f]{12}$/);
    assert.equal(c.turns, 3, "the turn without a diagnostic is not counted");
    assert.equal(c.failed_turns, 1);
    assert.ok(!PHONE.test(c.account_label), c.account_label);
    assert.ok(c.account_label.includes("…899"));
    assert.ok(c.thread_label.includes("Nguyễn Văn Hưng") && c.thread_label.endsWith("…8811"));
    assert.ok(j.retention_h > 0);
    assert.ok(!JSON.stringify(j).includes(TH), "the raw conversation id never leaves (opaque th-<ref>)");
    // the tenant number is outside tenant 0
    const all = (await (await authed("/api/tuning/context/support/search?q=0933338528")).json()) as { conversations: { account_id: string; account_label: string; thread_label: string }[] };
    assert.deepEqual(all.conversations.map((x) => x.account_id), [ACCT]);
    assert.ok(!all.conversations[0]!.account_label.includes("Số khách"), "a tenant number shows only its id tail");
  });

  it("search: theo tên khách (không dấu) và fail=1", async () => {
    const byName = (await (await authed("/api/tuning/context/support/search?tenant=0&q=van%20hung")).json()) as { conversations: { thread_ref: string }[] };
    assert.deepEqual(byName.conversations.map((x) => x.thread_ref), [REF]);
    const none = (await (await authed("/api/tuning/context/support/search?tenant=0&q=khong-ai-ten-nay")).json()) as { conversations: unknown[] };
    assert.equal(none.conversations.length, 0);
    const failOnly = (await (await authed("/api/tuning/context/support/search?fail=1")).json()) as { conversations: { account_id: string; failed_turns: number }[] };
    assert.ok(failOnly.conversations.length >= 1 && failOnly.conversations.every((x) => x.failed_turns > 0));
    assert.ok(!failOnly.conversations.some((x) => x.account_id === ACCT), "the tenant turn has no failed check");
    assert.equal(((await (await authed("/api/tuning/context/support/search?from=hom-qua")).json()) as Err).error.code, "query_invalid");
  });

  it("thread: dòng thời gian cũ ⇒ mới, ý định, TC, tool, chip TCA; tin vào / trả lời đã che SĐT + email", async () => {
    const r = await authed(`/api/tuning/context/support/thread?tenant=0&account=${ACC0}&thread=${REF}`);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(!PHONE.test(body), "no phone number in the timeline payload");
    assert.ok(!EMAIL.test(body), "no email in the timeline payload");
    const j = JSON.parse(body) as { items: { turn_id: number; user_excerpt: string; reply_excerpt: string; intent: { source: string; kind: string; conf: number } | null; tc: { message_count: number; route: string }; tools: string[]; adherence: { score: number; fail_codes: string[] } }[] };
    assert.deepEqual(j.items.map((i) => i.turn_id), [turnIds.ok, turnIds.bad, turnIds.old]);
    const ok = j.items[0]!;
    assert.ok(ok.user_excerpt.includes("***") && ok.user_excerpt.includes("[email]"), ok.user_excerpt);
    assert.ok(ok.user_excerpt.length <= 80);
    assert.deepEqual(ok.intent, { source: "model", kind: "do", conf: 0.86 });
    assert.equal(ok.tc.message_count, 14);
    const bad = j.items[1]!;
    assert.deepEqual(bad.tools, ["journal_get", "read_document"]);
    assert.ok(bad.adherence.fail_codes.includes("TCA-5:unknown_ref"), JSON.stringify(bad.adherence));
    assert.equal(((await (await authed(`/api/tuning/context/support/thread?tenant=132&account=${ACC0}&thread=${TH}`)).json()) as Err).error.code, "account_not_in_tenant");
    assert.equal(((await (await authed(`/api/tuning/context/support/thread?account=${ACC0}&thread=..%2Fx`)).json()) as Err).error.code, "thread_invalid");
    assert.equal(((await (await authed(`/api/tuning/context/support/thread?account=${ACC0}&thread=th-000000000000`)).json()) as Err).error.code, "thread_not_found");
  });

  it("thread: số của doanh nghiệp ⇒ không trả chữ của tin (DASHBOARD_TENANT_REDACT)", async () => {
    const j = (await (await authed(`/api/tuning/context/support/thread?tenant=132&account=${ACCT}&thread=th-khach-7777`)).json()) as { items: { user_excerpt: string | null; reply_excerpt: string | null; content_hidden: boolean }[] };
    assert.equal(j.items.length, 1);
    assert.equal(j.items[0]!.content_hidden, true);
    assert.equal(j.items[0]!.user_excerpt, null);
    assert.equal(j.items[0]!.reply_excerpt, null);
  });

  it("turn/:id: bốn khối, ảnh chụp còn hạn hiện, hết hạn ⇒ null + rebuild_hint, mã ca, tool lỗi", async () => {
    const r = await authed(`/api/tuning/context/support/turn/${turnIds.bad}?tenant=0`);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(!PHONE.test(body) && !EMAIL.test(body), String(body.match(PHONE) ?? body.match(EMAIL)));
    const j = JSON.parse(body) as {
      head: { turn_id: number; input_tokens: number };
      saw: { refs: string[]; snapshot: string | null; open_job_refs: string[] };
      did: { door: { open: boolean }; request: { decision: string }; tools: { name: string; ok: boolean }[] };
      said: { text: string; full: boolean };
      score: { checks: Record<string, string>; fail_codes: string[] };
      case_code: string;
    };
    assert.equal(j.head.input_tokens, 1200);
    assert.ok(j.saw.snapshot?.includes("<TurnContext"));
    assert.deepEqual(j.saw.open_job_refs, ["JB-41"]);
    assert.equal(j.did.door.open, false);
    assert.equal(j.did.request.decision, "single_tool");
    assert.deepEqual(j.did.tools, [
      { name: "journal_get", ok: true, by: "model", refs: [], source: "journal", ms: null }, // [2026-10-25 12:06 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C6 B2: + refs · source · ms
      { name: "read_document", ok: false, by: "model", refs: [], source: "vault", ms: null },
    ]);
    assert.equal(j.said.text, "Việc JB-999 đang chạy ạ");
    assert.equal(j.said.full, false);
    assert.equal(j.score.checks["TCA-5"], "fail");
    assert.match(j.case_code, new RegExp(`^turn=${turnIds.bad};tenant=0;account=${ACC0};at=[^;]+;fail=TCA-5:unknown_ref$`));
    const old = (await (await authed(`/api/tuning/context/support/turn/${turnIds.old}`)).json()) as { saw: { snapshot: string | null; rebuild_hint?: string } };
    assert.equal(old.saw.snapshot, null);
    assert.ok(old.saw.rebuild_hint && old.saw.rebuild_hint.includes("Tái dựng"));
  });

  it("turn/:id: mặc định che SĐT, ?full=1 hiện đầy đủ (số của cell); số doanh nghiệp ⇒ full_blocked 4 trường", async () => {
    const masked = (await (await authed(`/api/tuning/context/support/turn/${turnIds.ok}`)).json()) as { said: { text: string; user: string; full: boolean } };
    assert.ok(!PHONE.test(masked.said.text) && masked.said.text.includes("***"));
    assert.ok(!EMAIL.test(masked.said.user));
    const full = (await (await authed(`/api/tuning/context/support/turn/${turnIds.ok}?full=1`)).json()) as { said: { text: string; user: string; full: boolean } };
    assert.equal(full.said.full, true);
    assert.ok(full.said.text.includes("0912345678"));
    const t = (await (await authed(`/api/tuning/context/support/turn/${turnIds.tenant}?full=1`)).json()) as { said: { full: boolean; content_hidden: boolean; text: string; full_blocked?: { code: string; message: string; hint: string; help_code: string } } };
    assert.equal(t.said.full, false);
    assert.equal(t.said.content_hidden, true);
    assert.ok(!PHONE.test(t.said.text));
    assert.equal(t.said.full_blocked?.code, "full_text_tenant_redacted");
    assert.equal(t.said.full_blocked?.help_code, "turn_context");
    assert.ok(t.said.full_blocked?.message && t.said.full_blocked.hint);
  });

  it("turn/:id: không chẩn đoán ⇒ 404 turn_context_missing; lượt lạ ⇒ 404; sai tenant ⇒ 404 — đều 4 trường", async () => {
    for (const [p, code] of [
      [`/api/tuning/context/support/turn/${turnIds.plain}`, "turn_context_missing"],
      ["/api/tuning/context/support/turn/999999", "turn_not_found"],
      [`/api/tuning/context/support/turn/${turnIds.ok}?tenant=132`, "turn_not_in_tenant"],
    ] as const) {
      const r = await authed(p);
      assert.equal(r.status, 404, p);
      const j = (await r.json()) as Err;
      assert.equal(j.error.code, code);
      assert.equal(j.error.help_code, "turn_context");
      assert.ok(j.error.message && j.error.hint);
    }
    assert.equal((await authed("/api/tuning/context/support/turn/abc")).status, 400);
  });

  it("adherence: tóm tắt, chuỗi theo ngày, theo số, tỷ lệ từng TCA, lượt trượt", async () => {
    const r = await authed("/api/tuning/context/support/adherence?tenant=0&days=7");
    assert.equal(r.status, 200);
    const j = (await r.json()) as {
      days: number;
      summary: { turns: number; scored: number; pass: number; fail: number; rate: number | null; ref_hallucination: number };
      checks: { id: string; pass: number; fail: number; rate: number | null }[];
      series: { day: string; turns: number; rate: number | null }[];
      by_account: { account_id: string; account_label: string; turns: number }[];
      failed: Record<string, { turn_id: number }[]>;
    };
    assert.equal(j.days, 7);
    assert.equal(j.summary.turns, 3);
    assert.equal(j.summary.ref_hallucination, 1);
    assert.ok(j.summary.rate !== null && j.summary.rate < 1);
    assert.equal(j.checks.length, 9); // [2026-10-24 09:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B15: + TCA-9
    assert.deepEqual(j.checks.map((c) => c.id), ["TCA-1", "TCA-2", "TCA-3", "TCA-4", "TCA-5", "TCA-6", "TCA-7", "TCA-8", "TCA-9"]);
    assert.equal(j.checks.find((c) => c.id === "TCA-5")!.fail, 1);
    assert.ok(j.series.length >= 1 && j.series.every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.day)));
    assert.equal(j.series.reduce((n, s) => n + s.turns, 0), 3);
    assert.deepEqual(j.by_account.map((a) => a.account_id), [ACC0]);
    assert.ok(!PHONE.test(j.by_account[0]!.account_label));
    assert.deepEqual(j.failed["TCA-5"]!.map((f) => f.turn_id), [turnIds.bad]);
    assert.equal(((await (await authed("/api/tuning/context/support/adherence?tenant=777")).json()) as Err).error.code, "tenant_not_found");
  });
});
