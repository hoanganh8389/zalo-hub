/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C2 — /api/tuning/context: config GET/PATCH (range, readOnly, preserve ≤ max, number override),
// turns list (paging, q, thread, tenant/number match), detail + read-only rebuild, preview without side effects (jobs / turns / messages counted), eval S1–S6, 401.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let app: Hono;
let sessionCookie: string;
const PASSWORD = "mat-khau-turn-context-132";
const ACC = "acc-tc-132";
const ACC_B = "acc-tc-133";
const ids: number[] = [];

type Err = { error: { code: string; message: string; hint: string; help_code: string } };
const authed = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { "content-type": "application/json", ...init.headers, cookie: sessionCookie } });
const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

function diag(i: number, over: Record<string, unknown> = {}) {
  return { contract: "turn-context@1.0.0", turn_id: `tr_${String(i).padStart(4, "0")}`, built_at: "2026-10-24T03:00:00+07:00", message_count: 12, truncated: i % 3 === 0, job_count: i % 2, jobs_complete: true, ref_count: 1, refs: ["TL-7215@v2"], source_checks: [{ source: "history", status: "ok", ms: 3 }], token_estimate: 900, build_ms: 12, policy_version: "1", route: i % 2 ? "direct:read_document" : "chat", valid: true, ...over };
}

before(async () => {
  dataDir = setupTestEnv({ DASHBOARD_PASSWORD: PASSWORD });
  const { buildDashboardApp } = await import("../dashboard-server.js");
  app = buildDashboardApp();
  const login = await app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }), headers: { "content-type": "application/json" } });
  sessionCookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const { createAccount } = await import("../../config/account-store.js");
  await createAccount({ id: ACC, label: "Số test TC", tenantId: 132 });
  await createAccount({ id: ACC_B, label: "Số khác", tenantId: 133 });
  const { getDb } = await import("../../db/index.js");
  const db = getDb();
  for (let i = 1; i <= 7; i++) {
    await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (132, ?, ?, 'message', ?, ?)", [ACC, i <= 5 ? "th-1111" : "th-2222", `2026-10-24T0${i % 10}:00:00.000Z`, JSON.stringify({ reply_kind: "text", turn_context: diag(i) })]);
  }
  await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (132, ?, 'th-1111', 'message', '2026-10-24T09:00:00.000Z', ?)", [ACC, JSON.stringify({ reply_kind: "text" })]);
  await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (133, ?, 'th-9999', 'message', '2026-10-24T09:00:00.000Z', ?)", [ACC_B, JSON.stringify({ turn_context: diag(99) })]);
  for (const r of await db.all<{ id: number }>("SELECT id FROM agent_turns WHERE account_id = ? AND meta LIKE '%turn_context%' ORDER BY id", [ACC])) ids.push(Number(r.id));
});

after(async () => {
  const { closeDatabase } = await import("../../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("/api/tuning/context (S132-C2)", () => {
  it("chưa đăng nhập ⇒ 401 ở mọi route", async () => {
    for (const p of ["/api/tuning/context/config", "/api/tuning/context/turns", "/api/tuning/context/scope"]) assert.equal((await app.request(p)).status, 401, p);
    assert.equal((await app.request("/api/tuning/context/preview", { method: "POST", body: "{}" })).status, 401);
  });

  it("GET config: 10 khoá, nguồn mặc định, chẩn đoán chỉ đọc, bất biến file", async () => {
    const r = await authed("/api/tuning/context/config");
    assert.equal(r.status, 200);
    const j = (await r.json()) as { scope: string; items: { key: string; source: string; read_only: boolean; value: unknown }[]; invariants: { include_file_content: boolean } };
    assert.equal(j.scope, "tenant_default");
    assert.equal(j.items.length, 10); // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 + S132-S5: + TURN_CONTEXT_REVIVE_H, TURN_CONTEXT_SNAPSHOT_H
    assert.ok(j.items.every((i) => i.source === "tenant default"));
    assert.equal(j.items.find((i) => i.key === "TURN_CONTEXT_DIAG_REDACT")?.read_only, true);
    assert.equal(j.invariants.include_file_content, false);
    assert.equal((await authed("/api/tuning/context/config?account=khong-co")).status, 404);
  });

  it("PATCH config: chỉ đọc bị từ chối, ngoài khoảng bị từ chối, preserve > max bị từ chối, khoá lạ bị từ chối — đều có 4 trường", async () => {
    const patch = (body: unknown) => authed("/api/tuning/context/config", { method: "PATCH", body: JSON.stringify(body) });
    const cases: [unknown, string][] = [
      [{ values: { TURN_CONTEXT_DIAG_REDACT: false } }, "key_read_only"],
      [{ values: { TURN_CONTEXT_MAX_RECENT: 99 } }, "value_out_of_range"],
      [{ values: { TURN_CONTEXT_PRESERVE_LATEST: 15, TURN_CONTEXT_MAX_RECENT: 10 } }, "cross_rule"],
      [{ values: { LLM_TURN_TIMEOUT_MS: 1000 } }, "key_unknown"],
      [{ account: ACC, values: { TURN_CONTEXT_PRESERVE_LATEST: 20, TURN_CONTEXT_MAX_RECENT: 8 } }, "cross_rule"],
    ];
    for (const [body, code] of cases) {
      const r = await patch(body);
      assert.equal(r.status, 400, code);
      const j = (await r.json()) as Err;
      assert.equal(j.error.code, code);
      assert.equal(j.error.help_code, "turn_context");
      assert.ok(j.error.message && j.error.hint);
    }
  });

  it("PATCH config: validate_only không ghi; ghi đè theo số rồi gỡ đè (null)", async () => {
    const patch = (body: unknown) => authed("/api/tuning/context/config", { method: "PATCH", body: JSON.stringify(body) });
    const v = await patch({ account: ACC, values: { TURN_CONTEXT_MAX_RECENT: 12 }, validate_only: true });
    assert.equal(v.status, 200);
    const vj = (await v.json()) as { items: { key: string; value: number; source: string }[] };
    assert.equal(vj.items.find((i) => i.key === "TURN_CONTEXT_MAX_RECENT")?.source, "tenant default", "validate_only never writes");
    const w = await patch({ account: ACC, values: { TURN_CONTEXT_MAX_RECENT: 12 } });
    assert.equal(w.status, 200);
    const g = (await (await authed(`/api/tuning/context/config?account=${ACC}`)).json()) as { scope: string; items: { key: string; value: number; source: string; cell_value: number; updated_at: string | null }[] };
    const mr = g.items.find((i) => i.key === "TURN_CONTEXT_MAX_RECENT")!;
    assert.equal(g.scope, "number");
    assert.equal(mr.value, 12);
    assert.equal(mr.source, "number override");
    assert.ok(mr.updated_at && /^\d{4}-/.test(mr.updated_at));
    assert.notEqual(mr.cell_value, 12);
    // the cell default is untouched; the other number is untouched
    const cell = (await (await authed("/api/tuning/context/config")).json()) as { items: { key: string; value: number }[] };
    assert.notEqual(cell.items.find((i) => i.key === "TURN_CONTEXT_MAX_RECENT")?.value, 12);
    const b = (await (await authed(`/api/tuning/context/config?account=${ACC_B}`)).json()) as { items: { key: string; source: string }[] };
    assert.ok(b.items.every((i) => i.source === "tenant default"));
    const del = await patch({ account: ACC, values: { TURN_CONTEXT_MAX_RECENT: null } });
    assert.equal(((await del.json()) as { items: { key: string; source: string }[] }).items.find((i) => i.key === "TURN_CONTEXT_MAX_RECENT")?.source, "tenant default");
  });

  it("GET turns: chỉ lượt có turn_context, mới nhất trước, phân trang, lọc thread / q, đếm", async () => {
    const r = await authed(`/api/tuning/context/turns?tenant=132&account=${ACC}&limit=3&offset=0`);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { total: number; items: { turn_db_id: number; turn_id: string; account_label: string; thread_label: string; route: string }[]; counters: { turns: number; direct: number; file_content_bytes: number }; threads: { thread_id: string; turns: number }[] };
    assert.equal(j.total, 7);
    assert.equal(j.items.length, 3);
    assert.deepEqual(j.items.map((i) => i.turn_db_id), [...ids].reverse().slice(0, 3));
    assert.equal(j.counters.file_content_bytes, 0);
    assert.equal(j.counters.direct, 4);
    assert.deepEqual(j.threads.map((t) => [t.thread_id, t.turns]), [["th-1111", 5], ["th-2222", 2]]);
    assert.equal(j.items[0]!.thread_label, "…2222");
    const p2 = (await (await authed(`/api/tuning/context/turns?account=${ACC}&limit=3&offset=6`)).json()) as { items: unknown[] };
    assert.equal(p2.items.length, 1);
    const th = (await (await authed(`/api/tuning/context/turns?account=${ACC}&thread=th-2222`)).json()) as { total: number };
    assert.equal(th.total, 2);
    const q = (await (await authed(`/api/tuning/context/turns?account=${ACC}&q=tr_0004`)).json()) as { total: number; items: { turn_id: string }[] };
    assert.equal(q.total, 1);
    assert.equal(q.items[0]!.turn_id, "tr_0004");
    // another tenant's turns never show in this tenant's list
    const t132 = (await (await authed("/api/tuning/context/turns?tenant=132")).json()) as { items: { tenant_id: number }[] };
    assert.ok(t132.items.every((i) => i.tenant_id === 132));
  });

  it("GET turns: số không thuộc tenant ⇒ 404 account_not_in_tenant; tenant lạ ⇒ 404; thời gian sai ⇒ 400", async () => {
    const a = await authed(`/api/tuning/context/turns?tenant=132&account=${ACC_B}`);
    assert.equal(a.status, 404);
    assert.equal(((await a.json()) as Err).error.code, "account_not_in_tenant");
    assert.equal(((await (await authed("/api/tuning/context/turns?tenant=777")).json()) as Err).error.code, "tenant_not_found");
    assert.equal((await authed("/api/tuning/context/turns?from=hom-qua")).status, 400);
  });

  it("GET turns/:id: chẩn đoán + XML tái dựng chỉ đọc, đã che, có nhãn thời điểm; lượt không có chẩn đoán ⇒ 404", async () => {
    const r = await authed(`/api/tuning/context/turns/${ids[0]}`);
    assert.equal(r.status, 200);
    const j = (await r.json()) as { item: { turn_id: string; refs: string[] }; xml_redacted: string; rebuild: { ok: boolean; label?: string; validation?: { valid: boolean } } };
    assert.equal(j.item.turn_id, "tr_0001");
    assert.deepEqual(j.item.refs, ["TL-7215@v2"]);
    assert.equal(j.rebuild.ok, true, JSON.stringify(j.rebuild));
    assert.ok(j.rebuild.label?.startsWith("tái dựng lúc "));
    assert.ok(j.xml_redacted.includes("<TurnContext") && j.xml_redacted.includes("</TurnContext>"));
    assert.equal(j.rebuild.validation?.valid, true);
    assert.ok(!/https?:\/\//.test(j.xml_redacted) && !/\b[a-f0-9]{64}\b/.test(j.xml_redacted));
    const { getDb } = await import("../../db/index.js");
    const plain = await getDb().get<{ id: number }>("SELECT id FROM agent_turns WHERE meta NOT LIKE '%turn_context%' LIMIT 1");
    const m = await authed(`/api/tuning/context/turns/${plain!.id}`);
    assert.equal(m.status, 404);
    assert.equal(((await m.json()) as Err).error.code, "turn_context_missing");
    assert.equal((await authed("/api/tuning/context/turns/999999")).status, 404);
  });

  it("POST preview: không tạo job, không tạo lượt, không tạo tin, không ghi meta", async () => {
    const { getDb } = await import("../../db/index.js");
    const db = getDb();
    const count = async () => ({
      jobs: Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assistant_jobs"))?.n ?? 0),
      turns: Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_turns"))?.n ?? 0),
      messages: Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM messages"))?.n ?? 0),
      meta: String((await db.get<{ meta: string }>("SELECT meta FROM agent_turns WHERE id = ?", [ids[0]]))?.meta ?? ""),
    });
    const before = await count();
    const r = await authed("/api/tuning/context/preview", json({ tenantId: 132, accountId: ACC, threadId: "th-1111" }));
    assert.equal(r.status, 200);
    const j = (await r.json()) as { xml_redacted: string; diag: { route: string }; validation: { valid: boolean } };
    assert.equal(j.diag.route, "preview");
    assert.equal(j.validation.valid, true);
    const r2 = await authed("/api/tuning/context/preview", json({ turnDbId: ids[1] }));
    assert.equal(r2.status, 200);
    assert.deepEqual(await count(), before);
  });

  it("POST preview: số khác tenant ⇒ 404 account_not_in_tenant; thread sai ⇒ 400; thiếu trường ⇒ 400", async () => {
    const a = await authed("/api/tuning/context/preview", json({ tenantId: 132, accountId: ACC_B, threadId: "th-9999" }));
    assert.equal(a.status, 404);
    assert.equal(((await a.json()) as Err).error.code, "account_not_in_tenant");
    const t = await authed("/api/tuning/context/preview", json({ tenantId: 132, accountId: ACC, threadId: "bad thread/../x" }));
    assert.equal(t.status, 400);
    assert.equal(((await t.json()) as Err).error.code, "thread_invalid");
    assert.equal((await authed("/api/tuning/context/preview", json({ accountId: ACC }))).status, 400);
  });

  it("POST eval: S4–S6 pass bằng fixture, S1–S3 runtime_only, case lạ ⇒ 400", async () => {
    for (const id of ["S4", "S5", "S6"]) {
      const r = await authed("/api/tuning/context/eval", json({ case: id }));
      assert.equal(r.status, 200);
      const j = (await r.json()) as { result: { status: string; checks: { name: string; pass: boolean; actual: string }[] } };
      assert.equal(j.result.status, "pass", `${id}: ${JSON.stringify(j.result.checks.filter((c) => !c.pass))}`);
      assert.ok(j.result.checks.length >= 4);
    }
    for (const id of ["S1", "S2", "S3"]) {
      const j = (await (await authed("/api/tuning/context/eval", json({ case: id }))).json()) as { result: { status: string } };
      assert.equal(j.result.status, "runtime_only");
    }
    assert.equal((await authed("/api/tuning/context/eval", json({ case: "S9" }))).status, 400);
  });

  it("GET scope: tenant + số, nhãn số của tenant đã che", async () => {
    const j = (await (await authed("/api/tuning/context/scope")).json()) as { tenants: { tenant_id: number; accounts: { account_id: string; label: string }[] }[] };
    const t = j.tenants.find((x) => x.tenant_id === 132)!;
    assert.equal(t.accounts[0]!.account_id, ACC);
    assert.ok(!t.accounts[0]!.label.includes("Số test TC"), "tenant number labels are redacted (DASHBOARD_TENANT_REDACT)");
  });
});

// [2026-10-24 09:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-W6 — POST /xml-real: password + pledge on every use, neutral denial, 5 failures / 15 min / IP, tenant numbers stay hidden
describe("/api/tuning/context/xml-real (S132-W6)", () => {
  const ACC_0 = "acc-tc-0";
  let turn0 = 0;
  const post = (body: unknown) => authed("/api/tuning/context/xml-real", json(body));
  type Denied = { error: { code: string; message: string; hint: string; help_code: string }; xml?: unknown };

  before(async () => {
    const { createAccount } = await import("../../config/account-store.js");
    await createAccount({ id: ACC_0, label: "Số cell", tenantId: 0 });
    const { getDb } = await import("../../db/index.js");
    const db = getDb();
    await db.run("INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at, meta) VALUES (0, ?, 'th-0000', 'message', '2026-10-24T09:00:00.000Z', ?)", [ACC_0, JSON.stringify({ turn_context: diag(50) })]);
    turn0 = Number((await db.get<{ id: number }>("SELECT id FROM agent_turns WHERE account_id = ?", [ACC_0]))!.id);
    (await import("./turn-context-routes.js")).resetXmlRealLimiter();
  });

  it("preview và turns/:id KHÔNG bao giờ có trường xml thật", async () => {
    const p = (await (await authed("/api/tuning/context/preview", json({ turnDbId: turn0 }))).json()) as Record<string, unknown>;
    assert.ok(!("xml" in p) && typeof p.xml_redacted === "string");
    const t = (await (await authed(`/api/tuning/context/turns/${turn0}`)).json()) as Record<string, unknown>;
    assert.ok(!("xml" in t) && typeof t.xml_redacted === "string");
  });

  it("sai mật khẩu hoặc chưa cam kết ⇒ cùng lỗi 4 trường, không có xml", async () => {
    const a = await post({ kind: "view", turn_id: turn0, password: "sai-mat-khau", pledge: true });
    const b = await post({ kind: "view", turn_id: turn0, password: PASSWORD, pledge: false });
    for (const r of [a, b]) {
      assert.equal(r.status, 403);
      const j = (await r.json()) as Denied;
      assert.equal(j.error.code, "xml_real_denied");
      assert.equal(j.error.message, "Mật khẩu không đúng hoặc chưa cam kết.");
      assert.ok(j.error.hint && j.error.help_code === "turn_context");
      assert.ok(!("xml" in j));
    }
  });

  it("đúng mật khẩu + cam kết ⇒ có xml (view / copy / export); số của tenant + đúng mật khẩu + cam kết ⇒ CÓ xml (chủ quyết 2026-10-24); thiếu một trong hai ⇒ không", async () => {
    const { realXmlLogLine } = await import("./turn-context-routes.js");
    for (const kind of ["view", "copy", "export"]) {
      const r = await post({ kind, turn_id: turn0, password: PASSWORD, pledge: true });
      assert.equal(r.status, 200, kind);
      const j = (await r.json()) as { xml: string };
      assert.ok(j.xml.includes("<TurnContext") && j.xml.includes("</TurnContext>"));
    }
    const line = realXmlLogLine({ kind: "copy", ip: "1.2.3.4", account: ACC_0, tenant: 0, turnId: turn0 });
    assert.deepEqual(Object.keys(line).sort(), ["account", "at", "event", "ip", "kind", "tenant", "turn_id", "who"]);
    assert.equal(line.event, "turn_context_xml_real");
    assert.ok(!JSON.stringify(line).includes(PASSWORD));
    // 09:46 PM S132-W6b — tenant number: real XML once password + pledge pass, nothing otherwise
    const t = await post({ kind: "view", turn_id: ids[0], password: PASSWORD, pledge: true });
    assert.equal(t.status, 200);
    assert.ok(((await t.json()) as { xml: string }).xml.includes("<TurnContext"));
    for (const bad of [{ password: "sai", pledge: true }, { password: PASSWORD, pledge: false }]) {
      const d = await post({ kind: "view", turn_id: ids[0], ...bad });
      assert.equal(d.status, 403);
      assert.ok(!("xml" in ((await d.json()) as object)));
    }
    (await import("./turn-context-routes.js")).resetXmlRealLimiter();
  });

  it("lần sai thứ 6 trong 15 phút ⇒ 429 cùng 4 trường (kể cả khi đúng mật khẩu)", async () => {
    (await import("./turn-context-routes.js")).resetXmlRealLimiter();
    for (let i = 0; i < 5; i++) assert.equal((await post({ kind: "view", turn_id: turn0, password: `sai-${i}`, pledge: true })).status, 403);
    const r = await post({ kind: "view", turn_id: turn0, password: PASSWORD, pledge: true });
    assert.equal(r.status, 429);
    const j = (await r.json()) as Denied;
    assert.equal(j.error.code, "xml_real_denied");
    assert.ok(!("xml" in j));
    (await import("./turn-context-routes.js")).resetXmlRealLimiter();
  });
});
