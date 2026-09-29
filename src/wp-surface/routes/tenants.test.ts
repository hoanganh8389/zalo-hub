import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, expectJson, hdr, json, outboxRows, settle, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/** 1c-5 · export (không secret) + xoá tenant (chỉ dòng của tenant đó). */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let a1: string;
let a2: string;
let b1: string;

async function seed(acc: string, thread: string) {
  const threads = await import("../../conversation/thread-store.js");
  const history = await import("../../conversation/history-store.js");
  const usage = await import("../../conversation/usage-store.js");
  const traces = await import("../../agent/agent-trace-store.js");
  const memory = await import("../../conversation/memory-store.js");
  const contacts = await import("../../conversation/contact-store.js");
  const settings = await import("../../config/settings-cache.js");
  const { tenantIdOf } = await import("../../tenant/tenant-registry.js");
  await threads.recordThreadActivity({ accountId: acc, threadId: thread, threadType: 0, displayName: thread, lastSenderName: thread });
  await history.appendMessage(acc, thread, { role: "user", content: `tin của ${acc}` });
  const turn = await usage.openAgentTurn(acc, thread);
  await traces.saveTurnTrace(turn, [{ stepNumber: 1, attempt: 1, text: "t", reasoning: "", toolCalls: [], toolResults: [], toolErrors: [], finishReason: "stop", warnings: [], inputTokens: 1, outputTokens: 1 } as never]);
  await memory.saveMemoryFact({ accountId: acc, subjectId: thread, content: `fact ${acc}`, learnedInThreadId: thread, learnedInGroup: false });
  await contacts.recordContactActivity(acc, thread, thread);
  await settings.writeAccountSetting(acc, tenantIdOf(acc), "tuning_MANUAL_REPLY_PAUSE_MINUTES", "9");
}

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  a1 = await createTenantAccount(app, 111, "111-1", "acc-111-1");
  a2 = await createTenantAccount(app, 111, "111-2", "acc-111-2");
  b1 = await createTenantAccount(app, 222, "222-1", "acc-222-1");
  await seed(a1, "t-a1");
  await seed(a2, "t-a2");
  await seed(b1, "t-b1");
  const agents = await import("../../config/agent-store.js");
  await agents.updateAgent("t111:default", { modelApiKey: "sk-bi-mat-111", apifyToken: "apify-bi-mat", persona: "Persona 111" });
  await agents.updateAgent("t222:default", { modelApiKey: "sk-bi-mat-222" });
  // idempotency + outbox + audit của cả hai tenant
  const idem = await import("../outbound-idempotency-store.js");
  await idem.claimOutbound(111, a1, "k", "h");
  await idem.claimOutbound(222, b1, "k", "h");
});

after(async () => {
  await ctx.close();
});

describe("GET /wp/tenants/:id/export", () => {
  it("id khác tenant header ⇒ 404 tenant_not_found", async () => {
    const res = await app.request("/wp/tenants/111/export", { headers: hdr(222) });
    assert.equal(res.status, 404);
    assert.equal((await json(res)).code, "tenant_not_found");
    assert.equal((await app.request("/wp/tenants/x/export", { headers: hdr(111) })).status, 404);
  });

  it("export toàn bộ dữ liệu tenant, KHÔNG kèm secret, chỉ dòng của tenant", async () => {
    const res = await app.request("/wp/tenants/111/export", { headers: hdr(111) });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(!text.includes("sk-bi-mat"), "lộ model api key");
    assert.ok(!text.includes("apify-bi-mat"), "lộ apify token");
    assert.ok(!text.includes("credentials"), "không kèm cookie");
    const body = JSON.parse(text) as {
      ok: boolean;
      format: string;
      version: number;
      contract: string;
      key_id: number;
      cell_id: string;
      exported_at: string;
      accounts: Record<string, unknown>[];
      agents: Record<string, unknown>[];
      tables: Record<string, Record<string, unknown>[]>;
      audit: { action: string }[];
    };
    assert.equal(body.format, "zalo-hub-tenant-export");
    assert.equal(body.version, 1);
    assert.equal(body.contract, "zalo-hub-bridge/1.0");
    assert.equal(body.key_id, 111);
    assert.equal(body.cell_id, "zh-test-1");
    assert.deepEqual(body.accounts.map((a) => a.id), [a1, a2]);
    assert.deepEqual(body.accounts[0]!.settings, { tuning_MANUAL_REPLY_PAUSE_MINUTES: "9" });
    assert.deepEqual(body.agents.map((a) => a.id), ["t111:default"]);
    for (const k of ["modelApiKey", "apifyToken", "ttsApiKey", "musicApiKey", "videoApiKey", "sttApiKey"]) assert.ok(!(k in body.agents[0]!), `agent còn trường ${k}`);
    assert.equal(body.agents[0]!.persona, "Persona 111");
    for (const table of ["messages", "threads", "contacts", "memories", "agent_turns", "agent_steps", "scheduled_jobs", "scheduled_job_runs", "proactive_send_counters", "flood_kick_log", "image_descriptions", "outbound_idempotency", "batch_journal", "account_settings"]) {
      assert.ok(Array.isArray(body.tables[table]), `thiếu bảng ${table}`);
      for (const row of body.tables[table]!) {
        assert.equal(Number(row.tenant_id), 111, `${table} lẫn tenant khác`);
      }
    }
    assert.equal(body.tables.messages!.length, 2);
    assert.equal(body.tables.threads!.length, 2);
    assert.equal(body.tables.memories!.length, 2);
    assert.equal(body.tables.agent_turns!.length, 2);
    assert.equal(body.tables.outbound_idempotency!.length, 1);
    assert.ok(body.audit.some((e) => e.action === "tenant.export"));
    assert.ok(!text.includes(b1), "lộ account của tenant 222");
  });
});

describe("DELETE /wp/tenants/:id", () => {
  it("id khác ⇒ 404 và không xoá gì", async () => {
    const res = await app.request("/wp/tenants/111", { method: "DELETE", headers: hdr(222) });
    assert.equal(res.status, 404);
    const store = await import("../../config/account-store.js");
    assert.equal((await store.listAccountsOfTenant(111)).length, 2);
  });

  it("xoá đúng tenant: dừng + xoá credentials/media, event tenant_deleted, dòng mọi bảng, agents, tenant=deleted; tenant khác nguyên vẹn", async () => {
    const { dataDir } = await import("../../config/env.js");
    fs.mkdirSync(path.join(dataDir, "media", a1), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "media", a1, "anh.jpg"), "x");
    const cred = await import("../../zalo/zalo-credential-store.js");
    cred.saveCredentials(a1, { cookie: {}, imei: "i", userAgent: "u" });
    cred.saveCredentials(b1, { cookie: {}, imei: "i", userAgent: "u" });
    ctx.fake.setApi(a1, {});
    ctx.posts.length = 0;

    const res = await app.request("/wp/tenants/111", { method: "DELETE", headers: hdr(111) });
    const body = await expectJson<{ ok: boolean; key_id: number; deleted_accounts: string[]; deleted: Record<string, number> }>(res, 200);
    assert.equal(body.key_id, 111);
    assert.deepEqual(body.deleted_accounts, [a1, a2]);
    assert.equal(body.deleted.messages, 2);
    assert.equal(body.deleted.threads, 2);
    assert.equal(body.deleted.memories, 2);
    assert.equal(body.deleted.contacts, 2);
    assert.equal(body.deleted.agent_turns, 2);
    assert.equal(body.deleted.agent_steps, 2);
    assert.equal(body.deleted.account_settings, 2);
    assert.equal(body.deleted.outbound_idempotency, 1);
    assert.equal(body.deleted.agents, 1);

    // runtime + đĩa
    assert.deepEqual(ctx.fake.callsOf("stopAccount").map((c) => c.args[0]), [a1, a2]);
    assert.deepEqual(ctx.fake.callsOf("deleteCredentials").map((c) => c.args[0]), [a1, a2]);
    assert.equal(cred.hasCredentials(a1), false);
    assert.equal(cred.hasCredentials(b1), true, "credentials của tenant khác còn");
    assert.equal(fs.existsSync(path.join(dataDir, "media", a1)), false);

    // DB: tenant 111 sạch, tenant 222 nguyên
    const { getDb } = await import("../../db/index.js");
    const db = getDb();
    for (const table of ["messages", "threads", "contacts", "memories", "agent_turns", "agent_steps", "account_settings", "outbound_idempotency", "audit_log"]) {
      const con = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = 111`);
      if (table !== "audit_log") assert.equal(Number(con?.n), 0, `${table} còn dòng của 111`);
      const khac = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = 222`);
      assert.ok(Number(khac?.n) >= 1, `${table} của 222 bị xoá lây`);
    }
    const store = await import("../../config/account-store.js");
    assert.deepEqual(await store.listAccountsOfTenant(111), []);
    assert.equal((await store.listAccountsOfTenant(222)).length, 1);
    const agents = await import("../../config/agent-store.js");
    assert.equal(await agents.getAgent("t111:default"), null);
    assert.ok(await agents.getAgent("t222:default"));
    const { tenantIdOf } = await import("../../tenant/tenant-registry.js");
    assert.equal(tenantIdOf(a1), 0);
    assert.equal(tenantIdOf(b1), 222);
    const tenants = await import("../../tenant/tenant-store.js");
    assert.equal((await tenants.getTenant(111))?.status, "deleted");
    assert.equal((await tenants.getTenant(222))?.status, "active");

    // event tenant_deleted mang account_id = account đầu tiên; audit tenant.delete
    await settle();
    const ev = (await outboxRows()).find((r) => r.event === "tenant_deleted");
    assert.ok(ev, "thiếu event tenant_deleted");
    assert.equal(ev!.tenant_id, 111);
    assert.equal(ev!.account_id, a1);
    assert.equal(ev!.payload.account_id, a1);
    assert.equal(ev!.payload.key_id, 111);
    assert.deepEqual(ev!.payload.deleted_accounts, [a1, a2]);
    assert.equal(ev!.payload.bridge_instance_id, "zh-test-1");
    const posted = ctx.posts.find((p) => p.event.event === "tenant_deleted");
    assert.ok(posted, "hub-sink giả chưa nhận tenant_deleted");
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "tenant.delete"));
  });

  it("sau khi xoá: mọi request với key_id đó ⇒ 404 tenant_not_found; tenant 222 vẫn hoạt động", async () => {
    for (const [path, method] of [
      ["/wp/accounts", "GET"],
      ["/wp/tenants/me", "GET"],
      ["/wp/tenants/111/export", "GET"],
      ["/wp/accounts", "POST"],
    ]) {
      const res = await app.request(path!, { method, headers: hdr(111), body: method === "POST" ? JSON.stringify({ label: "x" }) : undefined });
      assert.equal(res.status, 404, `${method} ${path}`);
      assert.equal((await json(res)).code, "tenant_not_found");
    }
    const ok = await json<{ accounts: { id: string }[] }>(await app.request("/wp/accounts", { headers: hdr(222) }));
    assert.deepEqual(ok.accounts.map((a) => a.id), [b1]);
  });
});
