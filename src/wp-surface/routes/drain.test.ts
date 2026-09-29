import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { bootWpTest, createTenantAccount, expectJson, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/** 1c-9 · drain → export (bọc cookie bằng transfer key) → import, không QR lại. */

let ctx: WpTestContext;
let app: Hono<WpEnv>;
let id: string;
const KEY = randomBytes(32).toString("hex");
const CREDS = { cookie: { a: 1, list: ["x"] }, imei: "imei-1", userAgent: "ua-1" };

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  id = await createTenantAccount(app, 111, "Chuyển cell", "acc-drain");
  const cred = await import("../../zalo/zalo-credential-store.js");
  cred.saveCredentials(id, CREDS);
  const store = await import("../../config/account-store.js");
  await store.updateAccount(id, { mode: "hybrid", ownerUserId: "777", disabledTools: ["save_memory"], zaloUid: "uid-1", groupRequireMention: false });
  const { setAccountTuning } = await import("../../config/runtime-tuning-settings.js");
  await setAccountTuning(id, 111, "MANUAL_REPLY_PAUSE_MINUTES", 12);
  const agents = await import("../../config/agent-store.js");
  await agents.updateAgent("t111:default", { persona: "Persona chuyển", faq: [{ q: "q", a: "a" }], modelName: "gpt-x", modelProvider: "openai-compatible", maxSteps: 4 });
  const threads = await import("../../conversation/thread-store.js");
  const history = await import("../../conversation/history-store.js");
  const memory = await import("../../conversation/memory-store.js");
  const contacts = await import("../../conversation/contact-store.js");
  await threads.recordThreadActivity({ accountId: id, threadId: "5005", threadType: 0, displayName: "Khách", lastSenderName: "Khách" });
  await history.appendMessage(id, "5005", { role: "user", content: "tin cũ" });
  await memory.saveMemoryFact({ accountId: id, subjectId: "k", content: "fact cũ", learnedInThreadId: "5005", learnedInGroup: false });
  await contacts.recordContactActivity(id, "5005", "Khách");
  ctx.fake.setApi(id, {});
});

after(async () => {
  await ctx.close();
});

const exportReq = (accountId: string, key?: string, keyId = 111) =>
  app.request(`/wp/accounts/${accountId}/export`, { headers: hdr(keyId, key ? { "x-bizcity-transfer-key": key } : {}) });

let pkg: Record<string, unknown>;

describe("drain → export", () => {
  it("export trước khi drain ⇒ 409 not_draining", async () => {
    const res = await exportReq(id, KEY);
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "not_draining");
  });

  it("drain: dừng listener, draining=1 + enabled=0, xả outbox, audit", async () => {
    const res = await app.request(`/wp/accounts/${id}/drain`, { method: "POST", headers: hdr(111) });
    assert.equal(res.status, 200);
    const body = await json(res);
    assert.equal(body.ok, true);
    assert.equal(body.account_id, id);
    assert.equal(body.draining, true);
    assert.equal(body.pending_outbox, 0);
    assert.equal(body.dead_outbox, 0);
    assert.ok(ctx.fake.callsOf("stopAccount").some((c) => c.args[0] === id));
    assert.equal(ctx.fake.running.has(id), false);
    const store = await import("../../config/account-store.js");
    const acc = (await store.getAccount(id))!;
    assert.equal(acc.draining, true);
    assert.equal(acc.enabled, false);
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "account.drain" && e.accountId === id));
    // đang drain ⇒ không QR lại được
    assert.equal((await app.request(`/wp/accounts/${id}/qr`, { method: "POST", headers: hdr(111) })).status, 409);
  });

  it("export thiếu/sai transfer key ⇒ 400 transfer_key_required", async () => {
    for (const k of [undefined, "abc", "z".repeat(64), KEY.slice(0, 63)]) {
      const res = await exportReq(id, k);
      assert.equal(res.status, 400, String(k));
      assert.equal((await json(res)).code, "transfer_key_required");
    }
  });

  it("export: gói account + agent + bảng não, cookie bọc bằng transfer key (giải được, không phải khoá tenant)", async () => {
    pkg = await expectJson(await exportReq(id, KEY), 200);
    assert.equal(pkg.format, "zalo-hub-account-export");
    assert.equal(pkg.version, 1);
    assert.equal(pkg.contract, "zalo-hub-bridge/1.0");
    assert.equal(pkg.key_id, 111);
    const account = pkg.account as Record<string, unknown>;
    assert.equal(account.id, id);
    assert.equal(account.label, "Chuyển cell");
    assert.equal(account.mode, "hybrid");
    assert.equal(account.ownerUserId, "777");
    assert.equal(account.zaloUid, "uid-1");
    assert.deepEqual(account.disabledTools, ["save_memory"]);
    assert.deepEqual(account.settings, { tuning_MANUAL_REPLY_PAUSE_MINUTES: "12" });
    for (const k of ["tenantId", "status", "draining", "enabled"]) assert.ok(!(k in account), `account không được mang ${k}`);
    const agent = pkg.agent as Record<string, unknown>;
    assert.equal(agent.agentRef, "default");
    assert.equal(agent.persona, "Persona chuyển");
    assert.deepEqual(agent.faq, [{ q: "q", a: "a" }]);
    assert.equal(agent.modelName, "gpt-x");
    assert.equal(agent.maxSteps, 4);
    const tables = pkg.tables as Record<string, Record<string, unknown>[]>;
    assert.equal(tables.threads!.length, 1);
    assert.equal(tables.messages!.length, 1);
    assert.equal(tables.memories!.length, 1);
    assert.equal(tables.contacts!.length, 1);
    assert.deepEqual(tables.scheduled_jobs, []);

    // cookie: giải bằng transfer key ⇒ đúng creds; khoá tenant KHÔNG mở được
    const crypto = await import("node:crypto");
    const blob = Buffer.from(String(pkg.credentials_b64), "base64");
    const decrypt = (key: Buffer) => {
      const d = crypto.createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
      d.setAuthTag(blob.subarray(12, 28));
      return Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString("utf8");
    };
    assert.deepEqual(JSON.parse(decrypt(Buffer.from(KEY, "hex"))), CREDS);
    const { tenantKeyBuffer } = await import("../../config/tenant-cipher.js");
    assert.throws(() => decrypt(tenantKeyBuffer(111)));
    const { listAudit } = await import("../../tenant/audit-log.js");
    assert.ok((await listAudit(111)).some((e) => e.action === "account.export"));
  });

  it("export account chưa từng đăng nhập ⇒ 409 no_credentials", async () => {
    const trong = await createTenantAccount(app, 111, "trống", "acc-drain-trong");
    await app.request(`/wp/accounts/${trong}/drain`, { method: "POST", headers: hdr(111) });
    const res = await exportReq(trong, KEY);
    assert.equal(res.status, 409);
    assert.equal((await json(res)).code, "no_credentials");
  });
});

describe("import", () => {
  /** `key: null` = không gửi header (undefined sẽ rơi về mặc định KEY) */
  const importReq = (body: unknown, key: string | null = KEY, keyId = 111) =>
    app.request("/wp/accounts/import", { method: "POST", headers: hdr(keyId, key ? { "x-bizcity-transfer-key": key } : {}), body: JSON.stringify(body) });

  it("thiếu transfer key ⇒ 400; gói sai ⇒ 400 invalid_param; id đã có ⇒ 409", async () => {
    assert.ok(pkg, "cần gói export từ test trước");
    assert.equal((await json(await importReq(pkg, null))).code, "transfer_key_required");
    assert.equal((await json(await importReq({ format: "khac" }))).code, "invalid_param");
    const trung = await importReq(pkg);
    assert.equal(trung.status, 409);
    assert.equal((await json(trung)).code, "account_exists");
  });

  it("transfer key khác lúc export ⇒ 400 transfer_key_invalid, KHÔNG tạo account dở dang", async () => {
    await app.request(`/wp/accounts/${id}`, { method: "DELETE", headers: hdr(111) });
    const store = await import("../../config/account-store.js");
    assert.equal(await store.getAccount(id), null);
    // Xoá account giữ lại history/contacts để tra cứu (1c-5) - ở đây giả lập cell ĐÍCH trống
    const { getDb } = await import("../../db/index.js");
    for (const tb of ["threads", "contacts", "messages", "memories", "agent_turns"]) await getDb().run(`DELETE FROM ${tb} WHERE account_id = ?`, [id]);
    assert.equal((await store.getAccount(id)), null);
    const body = await expectJson(await importReq(pkg, randomBytes(32).toString("hex")), 400);
    assert.equal(body.code, "transfer_key_invalid");
    assert.equal(await store.getAccount(id), null);
  });

  it("vòng đi-về: import cùng key ⇒ account + agent + não + cookie khôi phục, runtime startAccount", async () => {
    const body = await expectJson<{ ok: boolean; account_id: string; imported: Record<string, number>; running: boolean; warning?: string }>(await importReq(pkg), 200);
    assert.equal(body.account_id, id);
    assert.deepEqual(body.imported, { threads: 1, contacts: 1, memories: 1, messages: 1, scheduled_jobs: 0 });
    assert.equal(body.warning, undefined);
    assert.ok(ctx.fake.callsOf("startAccount").some((c) => c.args[0] === id));

    const store = await import("../../config/account-store.js");
    const acc = (await store.getAccount(id))!;
    assert.equal(acc.tenantId, 111);
    assert.equal(acc.label, "Chuyển cell");
    assert.equal(acc.mode, "hybrid");
    assert.equal(acc.ownerUserId, "777");
    assert.equal(acc.zaloUid, "uid-1");
    assert.equal(acc.groupRequireMention, false);
    assert.deepEqual(acc.disabledTools, ["save_memory"]);
    assert.equal(acc.enabled, true);
    assert.equal(acc.draining, false);
    assert.equal(acc.status, "expired", "cell đích chờ listener gắn mới thành connected");
    assert.equal(acc.agentId, "t111:default");
    const { getTuningForAccount } = await import("../../config/runtime-tuning-settings.js");
    assert.equal(getTuningForAccount(id, "MANUAL_REPLY_PAUSE_MINUTES"), 12);

    const cred = await import("../../zalo/zalo-credential-store.js");
    assert.deepEqual(cred.loadCredentials(id), CREDS);

    const threads = await import("../../conversation/thread-store.js");
    assert.equal((await threads.listThreads({ accountId: id, query: "" })).length, 1);
    const history = await import("../../conversation/history-store.js");
    assert.deepEqual((await history.listMessagesPaged(id, "5005", { limit: 10 })).map((m) => m.content), ["tin cũ"]);
    const memory = await import("../../conversation/memory-store.js");
    assert.deepEqual((await memory.listMemories({ accountId: id })).map((m) => m.content), ["fact cũ"]);
    const { listAudit } = await import("../../tenant/audit-log.js");
    const au = (await listAudit(111)).find((e) => e.action === "account.import");
    assert.ok(au);
    assert.equal(JSON.parse(au!.detail).imported.threads, 1);
  });

  it("import gói không agent, sang tenant khác ⇒ tạo agent mặc định của tenant đó; startAccount lỗi ⇒ warning", async () => {
    const goi = { ...pkg, account: { ...(pkg.account as object), id: "acc-drain-333" }, agent: null, tables: {} };
    ctx.fake.runtime.startAccount = async () => {
      throw new Error("chưa có mạng");
    };
    const body = await expectJson<{ imported: Record<string, number>; running: boolean; warning?: string }>(await importReq(goi, KEY, 333), 200);
    assert.deepEqual(body.imported, { threads: 0, contacts: 0, memories: 0, messages: 0, scheduled_jobs: 0 });
    assert.match(String(body.warning), /chưa có mạng/);
    assert.equal(body.running, false);
    const store = await import("../../config/account-store.js");
    const acc = (await store.getAccount("acc-drain-333"))!;
    assert.equal(acc.tenantId, 333);
    assert.equal(acc.agentId, "t333:default");
    const agents = await import("../../config/agent-store.js");
    assert.ok(await agents.getAgent("t333:default"));
    const cred = await import("../../zalo/zalo-credential-store.js");
    assert.deepEqual(cred.loadCredentials("acc-drain-333"), CREDS, "cookie mã hoá lại bằng khoá tenant 333");
  });
});
