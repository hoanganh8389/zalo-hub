import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mcpDir } from "../../../contracts/checksum.js";
import { after, before, describe, it } from "node:test";
import { bootWpTest, createTenantAccount, expectJson, hdr, type WpTestContext } from "../wp-test-harness.js";
import { s81Fixture } from "../../brain-core/s81-fixture.js";

/**
 * PHASE-0.81 route-level (Hono `app.request`) cho các hợp đồng mới của cell, đọc CHUNG fixture `contracts/fixtures/s81/`
 * với Hub/site: C-1 (A2.3), C-2 (A8.1), C-6 (A8.3), C-10 (A6.7), C-7 (A4.2/A4.3), C-5 (A5.1/A5.2/A5.5).
 */

type Fx = { request: { method: string; path: string; headers: Record<string, string>; body: Record<string, unknown> }; response: { status: number; body: Record<string, unknown> } } & Record<string, unknown>;
const fx = (n: string) => s81Fixture<Fx>(n);

let ctx: WpTestContext;
const auth = { authorization: "Bearer test-cell-secret", "content-type": "application/json" };

before(async () => {
  ctx = await bootWpTest();
});
after(async () => {
  await ctx.close();
});

async function send(f: Fx, overrides: { headers?: Record<string, string>; body?: unknown; path?: string } = {}) {
  const headers = overrides.headers ?? { ...hdr(Number(f.request.headers["X-BizCity-Key-Id"] ?? 0) || 123) };
  return ctx.app.request(overrides.path ?? f.request.path, {
    method: f.request.method,
    headers,
    ...(f.request.method === "GET" || f.request.method === "DELETE" ? {} : { body: JSON.stringify(overrides.body ?? f.request.body) }),
  });
}

describe("C-1 /wp/tenants/:key/entitlement (A2.3)", () => {
  it("PUT mới ⇒ applied; PUT stale ⇒ applied:false; GET trả bản giữ; DELETE ⇒ deleted; GET sau đó 404 snapshot_missing", async () => {
    const put = fx("tenant-snapshot.put");
    assert.deepEqual(await expectJson(await send(put), 200), put.response.body);
    const stale = fx("tenant-snapshot.put.stale");
    assert.deepEqual(await expectJson(await send(stale), 200), stale.response.body);
    const got = await expectJson<Record<string, unknown>>(await send(fx("tenant-snapshot.get")), 200);
    const want = fx("tenant-snapshot.get").response.body;
    assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort());
    assert.deepEqual(got.snapshot, want.snapshot);
    assert.deepEqual(await expectJson(await send(fx("tenant-snapshot.delete")), 200), { ok: true, deleted: true });
    const miss = await expectJson<Record<string, unknown>>(await send(fx("tenant-snapshot.get")), 404);
    assert.equal(miss.code, "snapshot_missing");
    for (const k of ["message", "hint", "help_code"]) assert.ok(typeof miss[k] === "string");
  });

  it("header khác :key ⇒ 403 tenant_mismatch; thân sai ⇒ 400 invalid_snapshot; thiếu secret ⇒ 401", async () => {
    const put = fx("tenant-snapshot.put");
    const mis = await expectJson<Record<string, unknown>>(await send(put, { headers: hdr(124) }), 403);
    assert.equal(mis.code, "tenant_mismatch");
    const bad = await expectJson<Record<string, unknown>>(await send(put, { body: { ...put.request.body, model_policy: { mode: "whatever" } } }), 400);
    assert.equal(bad.code, "invalid_snapshot");
    const bodyKeyKhac = await expectJson<Record<string, unknown>>(await send(put, { body: { ...put.request.body, key_id: 999 } }), 400);
    assert.equal(bodyKeyKhac.code, "invalid_snapshot");
    const noAuth = await ctx.app.request(put.request.path, { method: "PUT", headers: { "x-bizcity-key-id": "123" }, body: "{}" });
    assert.equal(noAuth.status, 401);
  });
});

describe("C-2 /wp/platform/config (A8.1)", () => {
  it("PUT v17 ⇒ applied; PUT v16 ⇒ stale, giữ 17; GET trả bản giữ; không cần header tenant", async () => {
    const put = fx("platform-config.put");
    const r1 = await ctx.app.request("/wp/platform/config", { method: "PUT", headers: auth, body: JSON.stringify(put.request.body) });
    assert.deepEqual(await expectJson(r1, 200), put.response.body);
    const r2 = await ctx.app.request("/wp/platform/config", { method: "PUT", headers: auth, body: JSON.stringify({ ...put.request.body, version: 16 }) });
    assert.deepEqual(await expectJson(r2, 200), (put.response_stale as { body: unknown }).body);
    const g = await expectJson<Record<string, unknown>>(await ctx.app.request("/wp/platform/config", { headers: auth }), 200);
    assert.equal(g.version, 17);
    assert.deepEqual(g.purposes, put.request.body.purposes);
    const bad = await ctx.app.request("/wp/platform/config", { method: "PUT", headers: auth, body: JSON.stringify({ version: 18 }) });
    assert.equal(bad.status, 400);
  });

  it("kéo lúc khởi động: GET <HUB>/zalo-hub/platform-config, lỗi thì giữ bản đã lưu", async () => {
    const { pullPlatformConfig, platformConfigVersion } = await import("../../brain-core/platform/config-store.js");
    const pull = fx("platform-config.pull");
    let url = "";
    const ok = await pullPlatformConfig({ fetch: (async (u: string) => ((url = String(u)), Response.json({ ...pull.response.body, version: 20 }))) as unknown as typeof fetch });
    assert.equal(ok, "applied");
    assert.equal(url, "http://127.0.0.1:1/wp-json/bizcity/v1/zalo-hub/platform-config");
    const err = await pullPlatformConfig({ fetch: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch });
    assert.equal(err, "error");
    assert.equal(platformConfigVersion(), 20);
  });
});

describe("C-6 /wp/providers/health (A8.3)", () => {
  it("khớp khoá của fixture, không có khoá thật", async () => {
    const b = await expectJson<Record<string, unknown>>(await ctx.app.request("/wp/providers/health", { headers: auth }), 200);
    const want = fx("providers-health").response.body;
    // PHASE-0.88 L3-5: `mcp` is additive - its shape is the `health_block` of mcp/capabilities.manifest.json
    assert.deepEqual(Object.keys(b).filter((k) => k !== "mcp").sort(), Object.keys(want).sort());
    const mcpWant = (JSON.parse(fs.readFileSync(path.join(mcpDir(), "capabilities.manifest.json"), "utf8")) as { health_block: { mcp: Record<string, unknown> } }).health_block.mcp;
    assert.deepEqual(Object.keys(b.mcp as Record<string, unknown>).sort(), Object.keys(mcpWant).sort());
    const providers = b.providers as Record<string, unknown>[];
    assert.deepEqual(providers.map((p) => p.id), ["openrouter", "tavily"]);
    for (const p of providers) assert.deepEqual(Object.keys(p).sort(), Object.keys((want.providers as Record<string, unknown>[])[0]!).sort());
    assert.equal(b.platform_config_version, 20);
    assert.doesNotMatch(JSON.stringify(b), /test-key/, "LLM_API_KEY của test không bao giờ ra JSON");
  });
});

describe("C-11 /wp/llm/v1/models (A8.5)", () => {
  it("cell-wide (không header tenant); cell chưa cấu hình OpenRouter ⇒ 503 provider_not_configured theo khuôn R-ERROR-UX", async () => {
    const r = await expectJson<Record<string, unknown>>(await ctx.app.request("/wp/llm/v1/models", { headers: auth }), 503);
    const want = (fx("llm-models").errors as Record<string, { body: Record<string, unknown> }>).provider_not_configured!.body;
    for (const k of ["ok", "code", "message", "hint", "help_code"]) assert.equal(r[k], want[k], k);
    const noAuth = await ctx.app.request("/wp/llm/v1/models");
    assert.equal(noAuth.status, 401);
  });
});

describe("C-5 bundle 1.1 (A5.1/A5.2/A5.5) + C-7 overview/trace (A4.2/A4.3) + C-10 invalidate (A6.7)", () => {
  it("config-bundle.v11: agent có binding notebook, tuning mới áp, giờ trực tắt ⇒ null, mode manual", async () => {
    await createTenantAccount(ctx.app, 123, "Bot bán hàng", "100123");
    const f = fx("config-bundle.v11");
    const res = await expectJson<Record<string, unknown>>(await send(f), 200);
    assert.deepEqual(res, f.response.body);
    const { getBinding } = await import("../../brain-core/knowledge/store.js");
    assert.deepEqual(await getBinding(123, "guru:2"), { guruRef: "guru:2", notebookIds: [77], versions: { "77": "v-3f9a1c" } });
    const { getAccount } = await import("../../config/account-store.js");
    const a = (await getAccount("100123"))!;
    assert.equal(a.mode, "manual");
    assert.equal(a.officeHours, null);
    assert.equal(a.agentId, "t123:guru:2");
    const { getTuningForAccount } = await import("../../config/runtime-tuning-settings.js");
    assert.equal(getTuningForAccount("100123", "LLM_MAX_STEPS"), 6);
    assert.equal(getTuningForAccount("100123", "LLM_TURN_TIMEOUT_MS"), 60_000);
    assert.equal(getTuningForAccount("100123", "LLM_REASONING_EFFORT"), "low");
  });

  it("config-bundle.v11.hybrid: mode hybrid ⇒ lưu manual + cảnh báo hybrid_mapped_manual", async () => {
    const f = fx("config-bundle.v11.hybrid");
    const res = await expectJson<Record<string, unknown>>(await send(f), 200);
    assert.deepEqual(res, f.response.body);
  });

  it("brain overview trả trạng thái cấu hình (fixture keys) - không văn bản persona", async () => {
    await send(fx("tenant-snapshot.put"));
    const b = await expectJson<Record<string, unknown>>(await ctx.app.request("/wp/brain/overview?account_id=100123", { headers: hdr(123) }), 200);
    const want = fx("brain-overview.v11").response.body;
    for (const k of ["config_version", "agent_ref", "agent_id", "persona_chars", "persona_source", "snapshot", "platform_config_version"]) assert.ok(k in b, `thiếu ${k}`);
    assert.equal(b.config_version, 44);
    assert.equal(b.agent_ref, "guru:2");
    assert.equal(b.agent_id, "t123:guru:2");
    assert.equal(typeof b.persona_chars, "number");
    assert.deepEqual(Object.keys(b.snapshot as object).sort(), Object.keys(want.snapshot as object).sort());
    const acc0 = (b.accounts as Record<string, unknown>[])[0]!;
    for (const k of ["agent_ref", "agent_id", "persona_chars", "persona_source"]) assert.ok(k in acc0);
    assert.doesNotMatch(JSON.stringify(b), /Xưng em, gọi khách/, "không lộ văn bản persona");
  });

  it("/brain/traces/:turn trả thêm trường C-7 từ agent_turns.meta", async () => {
    const { openAgentTurn } = await import("../../conversation/usage-store.js");
    const { saveTurnMeta } = await import("../../brain-core/trace/turn-meta.js");
    const turnId = await openAgentTurn("100123", "8123456789");
    const want = fx("trace-turn.v11").response.body;
    await saveTurnMeta(turnId, { reply_kind: "agent", denied: "", guru: want.guru, context: want.context, knowledge: want.knowledge, llm: want.llm, spans: want.spans } as never);
    const b = await expectJson<Record<string, unknown>>(await ctx.app.request(`/wp/brain/traces/${turnId}`, { headers: hdr(123) }), 200);
    assert.deepEqual(Object.keys(b).sort(), Object.keys(want).sort());
    for (const k of ["guru", "context", "knowledge", "llm", "spans"]) assert.deepEqual(b[k], want[k]);
  });

  it("C-10 invalidate: bỏ cache profile của ref, lần gọi sau đi Hub; key khác header ⇒ 403", async () => {
    const g = await import("../guru-context-client.js");
    let calls = 0;
    const profile = { contract: "bizcity-guru-context/1.2", guru: { ref: "guru:2", etag: "e1" }, instruction: { source: "guru", text: "x" } };
    const f = (async () => (calls++, Response.json(profile))) as unknown as typeof fetch;
    await g.getGuruProfile(123, "100123", "guru:2", { fetch: f });
    await g.getGuruProfile(123, "100123", "guru:2", { fetch: f });
    assert.equal(calls, 1, "trong TTL dùng cache");
    const inv = fx("guru-invalidate");
    const r = await expectJson<Record<string, unknown>>(await send(inv), 202);
    assert.deepEqual(r, inv.response.body);
    await g.getGuruProfile(123, "100123", "guru:2", { fetch: f });
    assert.equal(calls, 2, "sau invalidate phải gọi lại Hub");
    const mis = await ctx.app.request(inv.request.path, { method: "POST", headers: hdr(124), body: JSON.stringify(inv.request.body) });
    assert.equal(mis.status, 403);
    const { stopKnowledgeSync } = await import("../../brain-core/knowledge/sync.js");
    stopKnowledgeSync();
  });

  it("A6.6: xoá tenant ⇒ 0 dòng notebook/chunk/binding + snapshot", async () => {
    const store = await import("../../brain-core/knowledge/store.js");
    await store.replaceNotebookChunks(123, 77, [{ chunk_id: "77:1", source_id: 1, source_title: "t", text: "abc", hash: "", updated_at: "" }]);
    await store.markNotebookSynced(123, { notebookId: 77, guruRef: "guru:2", title: "t", version: "v" });
    const exp = await expectJson<Record<string, any>>(await ctx.app.request("/wp/tenants/123/export", { headers: hdr(123) }), 200);
    assert.equal(exp.knowledge.notebooks.length, 1);
    assert.equal("chunks" in exp.knowledge, false, "mặc định không kèm chunk");
    const del = await expectJson<Record<string, any>>(await ctx.app.request("/wp/tenants/123", { method: "DELETE", headers: hdr(123) }), 200);
    assert.equal(del.deleted.knowledge_chunks, 1);
    assert.equal(del.deleted.tenant_entitlements, 1);
    assert.equal((await store.listLocalNotebooks(123)).length, 0);
    assert.equal((await store.listBindings(123)).length, 0);
  });
});
