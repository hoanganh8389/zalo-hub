// @axis twin-agent-axis@1 seam SEAM-2
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { Hono } from "hono";
import { taaDir } from "../../../contracts/checksum.js";
import { bootWpTest, createTenantAccount, hdr, json, type WpTestContext } from "../wp-test-harness.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.90 S90-W2/W3 (R-CONTACT-ID, Q90-1): a tenant with NO Zalo number reaches the agent through its web home account.
 *   PUT /wp/web-home        the site's owner/staff block (no Zalo UID) is stored, the `wp` rows are linked to the person
 *   web turn w/o account_id answers on the web home; the owner is proven by that block (S90-A5); the cell keeps the history
 *   memory                  an owner's facts follow them across channels; a customer's never do (R-CID-9)
 */

type Json = Record<string, any>;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let app: Hono<WpEnv>;
const KEY = 31; // web-only tenant
const KEY_NUM = 32; // tenant with a number
const SITE = "inst_7f3a";
const person = fx("bundle.owner_agent.person").account.owner_agent;
const PERSON_ID: string = person.principal.person_id;
const OWNER_HASH: string = person.principal.user_hash;

const put = (body: unknown, key = KEY) => app.request("/wp/web-home", { method: "PUT", headers: hdr(key), body: JSON.stringify(body) });
const webBlock = () => ({
  enabled: true,
  principal: { user_hash: OWNER_HASH, modes: ["notebook", "sales"], person_id: PERSON_ID, bindings: [{ platform: "wp", channel_ref: SITE, platform_uid: "1" }] },
});

before(async () => {
  ctx = await bootWpTest();
  app = ctx.app;
  await createTenantAccount(app, KEY_NUM, "Shop Có Số", "100321");
});

after(async () => {
  await ctx.close();
});

const envelope = (over: Json = {}): Json => {
  const body = structuredClone(fx("turn.twinchat").request.body);
  delete body.account_id;
  body.principal = { ...body.principal, wp_user_id: 1 };
  return { ...body, tenant: { key_id: KEY }, contact: { platform: "wp", channel_ref: SITE, platform_uid: "1" }, ...over };
};

const fakeRun = (seen: Json[]) =>
  (async (p: Json) => {
    seen.push({ history: (p.history ?? []).map((h: Json) => h.content), account: p.account.id, axis: p.axis });
    return { text: "Đã rõ.", usage: { inputTokens: 5, outputTokens: 3, totalTokens: 8, steps: 1, model: "m", costUsd: 0 }, replyKind: "agent" };
  }) as never;

describe("PUT /wp/web-home + web turn without a number (S90-W2)", () => {
  it("cell secret + body: thiếu khoá ⇒ 401; body sai ⇒ 400", async () => {
    assert.equal((await app.request("/wp/web-home", { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await put({ owner_agent: null })).status, 400, "thiếu channel_ref");
  });

  it("lưu khối chủ (không UID Zalo) ⇒ tài khoản nhà web của tenant, tắt, nối dòng wp với person", async () => {
    const res = await put({ channel_ref: SITE, owner_agent: webBlock() });
    assert.equal(res.status, 200);
    const body = await json<Json>(res);
    assert.equal(body.enabled, true);
    assert.ok(body.linked >= 1, "dòng wp được nối");

    const accounts = await import("../../config/account-store.js");
    const home = (await accounts.getAccount(`web-${KEY}`))!;
    assert.equal(home.tenantId, KEY);
    assert.equal(home.enabled, false, "không bao giờ là một số Zalo");
    assert.equal(home.ownerAgent?.principal?.personId, PERSON_ID);
    // the site's default Guru answers the web: tenant agent guru:0 assigned to the home (profile comes through the Hub's web gate)
    const agents = await import("../../config/agent-store.js");
    assert.equal(home.agentId, `t${KEY}:guru:0`);
    const guru = (await agents.getAgent(home.agentId))!;
    assert.deepEqual([guru.tenantId, guru.agentRef], [KEY, "guru:0"]);
    assert.equal((await put({ channel_ref: SITE, owner_agent: webBlock() })).status, 200, "idempotent");

    const contacts = await import("../../conversation/contact-store.js");
    const rows = await contacts.listContactsOfPerson(KEY, PERSON_ID);
    assert.deepEqual(rows.map((r) => [r.platform, r.channelRef, r.platformUid]), [["wp", SITE, "1"]]);
    assert.deepEqual(await contacts.listContactsOfPerson(KEY_NUM, PERSON_ID), [], "tenant khác không thấy person này");
  });

  it("lượt web không account_id: chủ khớp khối ⇒ owner; trả lời trên nhà web; contact + lịch sử ghi tại cell", async () => {
    // the tenant has a valid C-1 snapshot (same gate as Zalo), so the turn really runs
    const schema = await import("../../brain-core/entitlement/schema.js");
    const store = await import("../../brain-core/entitlement/store.js");
    const { s81Body } = await import("../../brain-core/s81-fixture.js");
    await store.putSnapshot(
      schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
    );
    const accounts = await import("../../config/account-store.js");
    const web = await import("../../agent/web-turn.js");
    const history = await import("../../conversation/history-store.js");
    const contacts = await import("../../conversation/contact-store.js");
    const home = (await accounts.getAccount(`web-${KEY}`))!;
    const env = web.webTurnEnvelopeSchema.parse(envelope());
    assert.equal(env.account_id, undefined);

    const seen: Json[] = [];
    const out = await web.runWebTurn(env, home, () => {}, { run: fakeRun(seen) });
    assert.ok(out.ok);
    assert.equal(out.axis.role, "owner", "hash khớp principal của nhà web");
    assert.equal(seen[0]!.account, `web-${KEY}`);
    assert.equal(out.axis.accountId, `web-${KEY}`);
    assert.equal(out.axis.personId, PERSON_ID);
    assert.match(out.axis.contact?.person_ref ?? "", /^p:[0-9a-f]{16}$/);
    assert.doesNotMatch(JSON.stringify(out.axis.contact), new RegExp(PERSON_ID), "ContactOut không chứa person id thô");

    const thread = `web:${env.surface}:${env.session.session_id}`;
    const stored = await history.getRecentMessages(home.id, thread);
    assert.deepEqual(stored.map((m) => m.role), ["user", "assistant"]);
    const row = await contacts.getContactByKey(KEY, { platform: "wp", channelRef: SITE, platformUid: "1" });
    assert.equal(row?.personId, PERSON_ID, "dòng wp giữ person_id sau khi có tin");
    assert.equal(row?.messageCount, 1);

    // second turn of the same session: the cell's window feeds the model (history from the site is empty here)
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse(envelope({ trace_id: "tbr_second_turn_0001" })), home, () => {}, { run: fakeRun(seen) });
    assert.equal(seen[1]!.history.length, 2, "lịch sử do cell giữ");
  });

  it("(dọn snapshot của test lượt)", async () => {
    const store = await import("../../brain-core/entitlement/store.js");
    await store.deleteSnapshot(KEY);
    store.resetSnapshotCache();
  });

  it("hash lạ tự xưng owner trên nhà web ⇒ khách (S90-A5); nhà web chưa có khối ⇒ khách", async () => {
    const web = await import("../../agent/web-turn.js");
    const accounts = await import("../../config/account-store.js");
    const home = (await accounts.getAccount(`web-${KEY}`))!;
    const forged = web.webTurnEnvelopeSchema.parse(envelope({ principal: { kind: "wp_user", ref: "x", wp_user_id: 9, user_hash: "ab".repeat(32) } }));
    assert.equal(web.webAxisOf(forged, KEY, home.ownerAgent).role, "customer");
    const webOnly = await import("../../conversation/web-home-store.js");
    const fresh = await webOnly.ensureWebHomeAccount(KEY_NUM);
    assert.equal(fresh.ownerAgent ?? null, null);
    assert.equal(web.webAxisOf(web.webTurnEnvelopeSchema.parse(envelope()), KEY_NUM, fresh.ownerAgent).role, "customer");
  });

  it("route turn: không account_id và không contact ⇒ 400; có contact ⇒ nhà web (đi tới cổng entitlement, không 404)", async () => {
    const post = (b: Json, key = KEY) => app.request("/wp/twin-agent/turn", { method: "POST", headers: hdr(key), body: JSON.stringify(b) });
    const none = envelope();
    delete none.contact;
    assert.equal((await post(none)).status, 400);
    const res = await post(envelope());
    assert.equal(res.status, 200);
    assert.match(await res.text(), /event: error\ndata: \{[^\n]*"code":"entitlement_denied"/, "tới được cổng C-1 như Zalo");
  });

  it("notebook của Guru web: đọc profile qua Hub, buộc notebook_ids; Guru không bật notebook ⇒ bỏ; tenant có số ⇒ không đụng", async () => {
    const home = await import("../../conversation/web-home-store.js");
    const store = await import("../../brain-core/knowledge/store.js");
    const guru = await import("../guru-context-client.js");
    const profile = (knowledge: string, ids: number[]) => ({
      contract: "bizcity-guru-context/1.2",
      guru: { ref: "guru:0", etag: `e-${knowledge}-${ids.length}` },
      instruction: { source: "guru", text: "Xin chào" },
      scope: { knowledge, notebook_ids: ids },
    });
    const stub = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

    guru.resetGuruContextCache();
    await home.bindWebHomeKnowledge(KEY, `web-${KEY}`, { fetch: stub(profile("base+notebooks", [7, 9, 7])) });
    assert.deepEqual((await store.getBinding(KEY, "guru:0"))?.notebookIds, [7, 9], "trùng bị gộp");

    guru.resetGuruContextCache();
    await home.bindWebHomeKnowledge(KEY, `web-${KEY}`, { fetch: stub(profile("base", [7])) });
    assert.equal(await store.getBinding(KEY, "guru:0"), null, "Guru không bật notebook ⇒ không giữ notebook nào");

    guru.resetGuruContextCache();
    let called = 0;
    await home.bindWebHomeKnowledge(KEY_NUM, `web-${KEY_NUM}`, { fetch: (async () => { called++; return new Response("{}", { status: 500 }); }) as unknown as typeof fetch });
    assert.equal(called, 0, "tenant có số Zalo: binding thuộc bundle, không hỏi profile web");
  });

  it("S109-B5: Guru theo page của kênh Messenger ⇒ gắn notebook CỦA GURU ĐÓ kể cả tenant có số (force), không đụng Guru khác", async () => {
    const home = await import("../../conversation/web-home-store.js");
    const store = await import("../../brain-core/knowledge/store.js");
    const guru = await import("../guru-context-client.js");
    const profile = {
      contract: "bizcity-guru-context/1.2",
      guru: { ref: "guru:12", etag: "e-12" },
      instruction: { source: "guru", text: "Xin chào" },
      scope: { knowledge: "base+notebooks", notebook_ids: [31, 32, 31] },
    };
    const stub = (async () => new Response(JSON.stringify(profile), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    guru.resetGuruContextCache();
    await store.setBinding(KEY_NUM, { guruRef: "guru:0", notebookIds: [5], versions: {} });
    await home.bindWebHomeKnowledge(KEY_NUM, `web-${KEY_NUM}`, { fetch: stub, guruRef: "guru:12", force: true });
    assert.deepEqual((await store.getBinding(KEY_NUM, "guru:12"))?.notebookIds, [31, 32], "notebook của Guru của page, trùng bị gộp");
    assert.deepEqual((await store.getBinding(KEY_NUM, "guru:0"))?.notebookIds, [5], "Guru khác của tenant giữ nguyên");
  });

  it("kết quả phân tích sâu cho nhà web: không có chat Zalo ⇒ xác nhận một lần (site đã ghi vào Event Stream); chủ đổi ⇒ 409; gửi lại ⇒ duplicate", async () => {
    await put({ channel_ref: SITE, owner_agent: webBlock() });
    const post = (body: Json) => app.request("/wp/deep-analysis/result", { method: "POST", headers: hdr(KEY), body: JSON.stringify(body) });
    const base = { account_id: `web-${KEY}`, job_id: "da_0123456789abcdef01234567", ok: true, answer_md: "Kết quả", user_hash: OWNER_HASH };
    const first = await post(base);
    assert.equal(first.status, 200);
    assert.deepEqual(await json<Json>(first), { ok: true, job_id: base.job_id, delivered: false, via: "site" });
    const again = await json<Json>(await post(base));
    assert.equal(again.duplicate, true, "Hub gửi lại ⇒ phát lại phản hồi đầu");
    const changed = await post({ ...base, job_id: "da_fedcba9876543210fedcba98", user_hash: "f".repeat(64) });
    assert.equal(changed.status, 409);
    assert.equal((await json<Json>(changed)).code, "owner_changed");
    assert.equal((await post({ ...base, job_id: "bad" })).status, 400);
  });

  it("clear: owner_agent null ⇒ nhà web không còn chủ", async () => {
    assert.equal((await put({ channel_ref: SITE, owner_agent: null })).status, 200);
    const accounts = await import("../../config/account-store.js");
    assert.equal((await accounts.getAccount(`web-${KEY}`))!.ownerAgent ?? null, null);
  });
});

describe("memory follows the person (S90-W3, R-CID-9)", () => {
  it("fact học trên Zalo của chủ hiện ở lượt web của chủ; khách thì không", async () => {
    const memory = await import("../../conversation/memory-store.js");
    const contacts = await import("../../conversation/contact-store.js");
    const web = await import("../../agent/web-turn.js");
    const accounts = await import("../../config/account-store.js");
    // owner: a Zalo row on the tenant's number + the web row, one person
    const zaloKey = contacts.zaloContactKey("100321", "uid-owner-321");
    await contacts.recordContactActivity("100321", "uid-owner-321", "Chủ");
    const P = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99";
    assert.equal(await contacts.linkContactToPerson("100321", zaloKey, P), true);
    assert.equal(await contacts.linkContactToPerson("100321", { platform: "wp", channelRef: SITE, platformUid: "5" }, P), true);
    await memory.saveMemoryFact({ accountId: "100321", subjectId: "uid-owner-321", content: "Chủ thích giao hàng buổi sáng", learnedInThreadId: "uid-owner-321", learnedInGroup: false });
    await memory.saveMemoryFact({ accountId: "100321", subjectId: "uid-someone-else", content: "Khách khác thích trà", learnedInThreadId: "uid-someone-else", learnedInGroup: false });

    const facts = await memory.getMemoriesOfPerson(KEY_NUM, P);
    assert.deepEqual(facts.map((f) => f.content), ["Chủ thích giao hàng buổi sáng"], "chỉ điều về chính người này");
    assert.deepEqual(await memory.getMemoriesOfPerson(KEY, P), [], "tenant khác không đọc được");
    assert.deepEqual(await memory.getMemoriesOfPerson(KEY_NUM, ""), []);
    assert.ok(accounts && web, "module nạp được");
  });

  it("end-to-end: lượt web của chủ đưa fact học trên Zalo vào prompt; lượt khách trên cùng nhà web thì không", async () => {
    const { MockLanguageModelV4 } = await import("ai/test");
    const { thanhKetQuaStream } = await import("../../agent/streaming-model-test-helper.js");
    const web = await import("../../agent/web-turn.js");
    const accounts = await import("../../config/account-store.js");
    const contacts = await import("../../conversation/contact-store.js");
    const memory = await import("../../conversation/memory-store.js");
    const schema = await import("../../brain-core/entitlement/schema.js");
    const store = await import("../../brain-core/entitlement/store.js");
    const { s81Body } = await import("../../brain-core/s81-fixture.js");
    await store.putSnapshot(
      schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY_NUM, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }),
    );
    const { ownerAgentBundleSchema } = await import("../../config/owner-agent-block.js");
    void ownerAgentBundleSchema;
    // the tenant's web home carries the owner block; the owner's wp row (uid "5") and Zalo row share the person P
    const P = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a99";
    const put2 = await put({ channel_ref: SITE, owner_agent: { enabled: true, principal: { user_hash: OWNER_HASH, modes: ["notebook"], person_id: P, bindings: [{ platform: "wp", channel_ref: SITE, platform_uid: "5" }] } } }, KEY_NUM);
    assert.equal(put2.status, 200);
    assert.equal((await memory.getMemoriesOfPerson(KEY_NUM, P)).length, 1, "fact của chủ (từ Zalo) được nối qua person");

    const prompts: string[] = [];
    const model = () =>
      new MockLanguageModelV4({
        doStream: async (o) => {
          prompts.push(JSON.stringify(o.prompt));
          return thanhKetQuaStream({ content: [{ type: "text", text: "ok" }], finishReason: "stop", usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, warnings: [] } as never);
        },
      });
    const home = (await accounts.getAccount(`web-${KEY_NUM}`))!;
    const base = envelope({ tenant: { key_id: KEY_NUM }, trace_id: "tbr_e2e_owner_000001", session: { session_id: "s-e2e-1" } });
    base.principal = { ...base.principal, wp_user_id: 5 };
    base.contact = { platform: "wp", channel_ref: SITE, platform_uid: "5" };
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse(base), home, () => {}, { resolveModel: model });
    assert.match(prompts.at(-1) ?? "", /Chủ thích giao hàng buổi sáng/, "chủ: fact xuyên kênh vào prompt");

    const cust = structuredClone(base);
    cust.trace_id = "tbr_e2e_cust_0000001";
    cust.session = { session_id: "s-e2e-2" };
    cust.role = "customer";
    cust.principal = { kind: "wp_user", ref: "c", wp_user_id: 77 };
    cust.contact = { platform: "wp", channel_ref: SITE, platform_uid: "77" };
    await web.runWebTurn(web.webTurnEnvelopeSchema.parse(cust), home, () => {}, { resolveModel: model });
    assert.doesNotMatch(prompts.at(-1) ?? "", /Chủ thích giao hàng buổi sáng/, "khách: không có ghi nhớ của chủ");
    assert.ok(await contacts.getContactByKey(KEY_NUM, { platform: "wp", channelRef: SITE, platformUid: "77" }), "khách có dòng contact riêng");
    await store.deleteSnapshot(KEY_NUM);
    store.resetSnapshotCache();
  });
});

// [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 — a file entered the Kho: the site nudges, the cell sweeps that tenant now and says what it will do
describe("PUT /wp/web-home {kho_nudge} (S153-Q7)", () => {
  it("không owner_agent, không kho_nudge ⇒ 400", async () => {
    const r = await put({ channel_ref: SITE });
    assert.equal(r.status, 400);
  });

  it("chỉ kho_nudge ⇒ 200, khối chủ giữ nguyên, trả trạng thái máy đọc", async () => {
    const r0 = await put({ channel_ref: SITE, owner_agent: webBlock() });
    assert.equal(r0.status, 200);
    const r = await put({ channel_ref: SITE, kho_nudge: true });
    assert.equal(r.status, 200);
    const b = (await json(r)) as Json;
    assert.equal(b.ok, true);
    assert.equal(b.kho.sweep, "not_running"); // the test cell runs no sweep: the nudge is remembered only
    assert.equal(b.kho.plan, "snapshot_missing"); // no plan pushed by the Hub for this key
    assert.equal(b.kho.owner, true); // the block of the first PUT is still there
  });

  it("owner_agent + kho_nudge ⇒ cập nhật khối và trả kho", async () => {
    const r = await put({ channel_ref: SITE, owner_agent: webBlock(), kho_nudge: true });
    assert.equal(r.status, 200);
    const b = (await json(r)) as Json;
    assert.equal(b.enabled, true);
    assert.equal(typeof b.kho.sweep, "string");
  });
});
