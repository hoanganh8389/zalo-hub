/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54/B55/B56 — W-R3: search (query · extract · crawl), video (generate · faceswap · kling-vto + status), PiAPI
// (faceswap · kling-vto · image-task + status) qua cổng cell: auth/tenant, ánh xạ lỗi 402/422/429/503/502/403/404/409, nhà cung cấp giả, hàng sổ `tool` (đúng một hàng, danh tính
// cổng, đơn vị), luồng bất đồng bộ tạo → hỏi trạng thái, tenant khác bị từ chối, idempotency (kể cả sau khởi động lại - DB), không tính tiền hai lần, không log nội dung / khoá.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../../contracts/checksum.js";
import { bootWpTest, CELL_SECRET, hdr, outboxRows, settle, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

type Json = Record<string, any>;
const KEY = 123;
const KEY2 = 124;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let gw: typeof import("../gateway.js");
let common: typeof import("./common.js");
let piapiClient: typeof import("./piapi-client.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let schema: typeof import("../../brain-core/entitlement/schema.js");
let settings: typeof import("../../config/settings-cache.js");
let toolSettings: typeof import("../../config/runtime-tool-settings.js");
let media: typeof import("../../config/runtime-platform-media-settings.js");
let db: typeof import("../../db/index.js");
let seqT = 0;

type Call = { url: string; method: string; headers: Headers; body: Json };
const calls: Call[] = [];
let handler: (c: Call) => Response | Promise<Response> = () => Response.json({});

const TAVILY_KEY = "tvly-secret-key-0001";
const PIAPI_KEY = "piapi-secret-key-0001";
const OR_VIDEO_KEY = "sk-or-v1-video-secret-0001";

async function snapshot(key: number, over: Json = {}): Promise<void> {
  await store.deleteSnapshot(key);
  const s = schema.tenantSnapshotSchema.parse({
    contract: schema.PROVIDER_PLANE_CONTRACT, key_id: key, allowed: true, model_policy: { mode: "all" }, budget: { state: "ok", remaining_usd: 10 },
    key: { hash: "h", domain: "tenant.example" }, updated_at: new Date(Date.UTC(2026, 9, 13, 0, 2, 0) + ++seqT * 1000).toISOString().replace(/.d{3}Z$/, "Z"), expires_at: "2099-01-01T00:00:00Z", ...over,
  });
  await store.putSnapshot(s);
  await store.getSnapshot(key);
}

const post = (p: string, body: unknown, extra: Record<string, string> = {}, key: number | string = KEY) =>
  ctx.app.request(`/wp/llm/v1/${p}`, { method: "POST", headers: hdr(key, extra), body: typeof body === "string" ? body : JSON.stringify(body) });
const get = (p: string, key: number | string = KEY) => ctx.app.request(`/wp/llm/v1/${p}`, { headers: hdr(key) });
const j = async (r: Response): Promise<Json> => (await r.json()) as Json;

let baseSeq = 0;
const toolRows = () => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'tool' AND seq > ? ORDER BY seq", [KEY, baseSeq]);
const okToolRows = async () => (await toolRows()).filter((r) => Number(r.is_error) === 0);
const taskRow = (id: string) => db.getDb().get<Json>("SELECT * FROM gateway_tasks WHERE task_id = ?", [id]);

const tavilyOk = (extra: Json = {}): Response => Response.json({ query: "q", answer: "<b>Trả lời</b>", results: [{ url: "https://a.example/x", title: "<i>A</i>", content: "Nội dung <b>A</b>", score: 0.9, published_date: "2026-10-01", raw_content: "RAW" }], response_time: 0.4, ...extra });
const piapiCreated = (id = "task-0001"): Response => Response.json({ code: 200, data: { task_id: id, status: "pending" } });
const piapiTask = (status: string, output: Json = {}, extra: Json = {}): Response => Response.json({ code: 200, data: { task_id: "task-0001", status, output, ...extra } });

before(async () => {
  ctx = await bootWpTest({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_API_KEY: "sk-or-v1-secret-platform-key-0001", LLM_MODEL: "cell/default-model" });
  gw = await import("../gateway.js");
  common = await import("./common.js");
  piapiClient = await import("./piapi-client.js");
  store = await import("../../brain-core/entitlement/store.js");
  schema = await import("../../brain-core/entitlement/schema.js");
  settings = await import("../../config/settings-cache.js");
  toolSettings = await import("../../config/runtime-tool-settings.js");
  media = await import("../../config/runtime-platform-media-settings.js");
  db = await import("../../db/index.js");
  common.setOpsFetchForTest((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    let body: Json = {};
    try {
      body = JSON.parse(String(init?.body ?? "{}")) as Json;
    } catch {
      /* GET */
    }
    const c: Call = { url: String(input), method: init?.method ?? "GET", headers: new Headers(init?.headers), body };
    calls.push(c);
    return handler(c);
  }) as typeof fetch);
});
after(async () => {
  common.setOpsFetchForTest(undefined);
  await ctx.close();
});
beforeEach(async () => {
  calls.length = 0;
  handler = () => Response.json({});
  gw.resetGatewayState();
  await settings.deleteSetting("llm_gateway_tenant_concurrency");
  await toolSettings.updateSearchSettings({ tavilyApiKeyClearAll: true });
  await piapiClient.setPiapiApiKey("");
  await media.clearPlatformVideoSettings();
  await db.getDb().run("DELETE FROM gateway_tasks");
  await snapshot(KEY);
  await snapshot(KEY2);
  baseSeq = Number((await db.getDb().get<Json>("SELECT COALESCE(MAX(seq), 0) AS m FROM token_ledger WHERE tenant_id = ?", [KEY]))?.m ?? 0);
});

const withTavily = () => toolSettings.updateSearchSettings({ tavilyApiKey: TAVILY_KEY });
const withPiapi = () => piapiClient.setPiapiApiKey(PIAPI_KEY);

describe("auth + tenant + capabilities (W-R3)", () => {
  it("mọi route R3: không Bearer ⇒ 401; thiếu X-BizCity-Key-Id ⇒ 401", async () => {
    const paths = ["search/query", "search/search", "search/extract", "search/crawl", "video/generate", "video/faceswap", "video/kling-vto", "piapi/faceswap", "piapi/kling-vto", "piapi/image-task"];
    for (const p of paths) {
      assert.equal((await ctx.app.request(`/wp/llm/v1/${p}`, { method: "POST", body: "{}" })).status, 401, p);
      const h = hdr(KEY) as Record<string, string>;
      delete h["x-bizcity-key-id"];
      assert.equal((await ctx.app.request(`/wp/llm/v1/${p}`, { method: "POST", headers: h, body: "{}" })).status, 401, p);
    }
    for (const p of ["video/status/x", "piapi/status/x", "video/models"]) assert.equal((await ctx.app.request(`/wp/llm/v1/${p}`)).status, 401, p);
  });

  it("capabilities: thêm search / video / piapi; sẵn sàng false khi chưa có khoá; true khi có; khớp fixture r3; không lộ khoá", async () => {
    const read = async () => {
      const r = await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } });
      const text = await r.text();
      assert.ok(!text.includes(TAVILY_KEY) && !text.includes(PIAPI_KEY) && !text.includes(OR_VIDEO_KEY) && !text.includes("api.piapi.ai"));
      return JSON.parse(text) as Json;
    };
    let b = await read();
    const f = fx("cell-llm.capabilities.r3").response.body as Json;
    for (const a of ["search", "video", "piapi"]) assert.equal(b.areas[a], true, a);
    assert.deepEqual(Object.keys(b.ready).filter((k) => ["search", "video", "piapi"].includes(k)).sort(), Object.keys(f.ready).sort());
    assert.deepEqual(Object.fromEntries(Object.entries(b.ops).filter(([k]) => !["astrology", "tts", "music"].includes(k))), f.ops); // [2026-10-13 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a thêm khoá ops.astrology (cộng thêm); R3 chỉ so phần của R3 // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3 — W-R5 thêm ops.tts / ops.music
    assert.deepEqual(Object.keys(b.video_providers).sort(), Object.keys(f.video_providers).sort());
    assert.equal(b.areas.chat, true, "khoá wave 1 giữ nguyên");
    assert.deepEqual([b.ready.search, b.ready.video, b.ready.piapi], [false, false, false]);
    await withTavily();
    b = await read();
    assert.deepEqual([b.ready.search, b.ready.video, b.ready.piapi], [true, false, false]);
    await withPiapi();
    b = await read();
    assert.deepEqual([b.ready.search, b.ready.video, b.ready.piapi], [true, true, true]);
    assert.deepEqual(b.video_providers, { piapi: true, openrouter: false });
    await piapiClient.setPiapiApiKey("");
    await media.updatePlatformVideoSettings({ model: "bytedance/seedance-2.0-mini", apiKey: OR_VIDEO_KEY });
    b = await read();
    assert.deepEqual([b.ready.video, b.ready.piapi], [true, false], "video sẵn sàng bằng OpenRouter, piapi vẫn không");
    assert.deepEqual(b.video_providers, { piapi: false, openrouter: true });
  });
});

describe("search (B54)", () => {
  const q = (extra: Json = {}) => ({ query: "giá vàng hôm nay", search_depth: "basic", max_results: 5, include_answer: true, ...extra });

  it("chưa có khoá Tavily ⇒ 503 search_not_ready, không gọi nhà cung cấp, không hàng sổ", async () => {
    const r = await post("search/query", q());
    assert.equal(r.status, 503);
    assert.equal((await j(r)).error.code, "search_not_ready");
    assert.equal(calls.length, 0);
    assert.equal((await toolRows()).length, 0);
  });

  it("đường vui: yêu cầu tới Tavily bằng khoá của cell, kết quả cùng hình Hub, MỘT hàng sổ tool web_search 1 query với danh tính cổng, event Hub", async () => {
    await withTavily();
    handler = () => tavilyOk();
    const r = await post("search/query", q({ include_domains: ["vnexpress.net"], topic: "news" }), { "x-bizcity-caller": "twinchat_search", "idempotency-key": "s-1" });
    assert.equal(r.status, 200);
    const b = await j(r);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, "https://api.tavily.com/search");
    assert.equal(calls[0]!.headers.get("authorization"), `Bearer ${TAVILY_KEY}`);
    assert.deepEqual([calls[0]!.body.query, calls[0]!.body.search_depth, calls[0]!.body.max_results, calls[0]!.body.topic, calls[0]!.body.include_answer], ["giá vàng hôm nay", "basic", 5, "news", true]);
    assert.deepEqual(calls[0]!.body.include_domains, ["vnexpress.net"]);
    assert.equal(b.success, true);
    assert.equal(b.query, "giá vàng hôm nay");
    assert.equal(b.answer, "Trả lời", "answer đã bỏ HTML");
    assert.deepEqual(Object.keys(b.results[0]).sort(), ["content", "published_date", "raw_content", "score", "title", "url"]);
    assert.equal(b.results[0].title, "A");
    assert.equal(typeof b.response_time, "number");
    const f = fx("cell-llm.search").response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    assert.deepEqual(Object.keys(b.x_bizcity).sort(), Object.keys(f.x_bizcity).sort());
    const t = await toolRows();
    assert.equal(t.length, 1);
    assert.equal(t[0]!.tool, "web_search");
    assert.equal(t[0]!.tool_kind, "builtin");
    assert.equal(Number(t[0]!.units_e4), 10000);
    assert.equal(t[0]!.platform, "gateway");
    assert.equal(t[0]!.account_id, `web-${KEY}`);
    assert.equal(t[0]!.actor_role, "system");
    assert.equal(t[0]!.surface, "gateway:twinchat_search");
    assert.equal(b.x_bizcity.ledger_seq, Number(t[0]!.seq));
    assert.deepEqual(b.x_bizcity.units, { unit: "query", units: 1 });
    assert.equal(b.x_bizcity.tool, "web_search");
    assert.equal(b.x_bizcity.provider, "tavily");
    assert.deepEqual(b.x_bizcity.billed_usage, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    await settle();
    const ev = (await outboxRows()).find((x) => x.event === "tool_usage" && x.payload.tool === "web_search");
    assert.ok(ev);
    assert.equal(ev!.payload.units, 1);
    assert.equal(ev!.payload.unit, "query");
    assert.equal(ev!.payload.provider_cost_usd, null, "cell không bịa giá vốn: Tavily không báo USD");
  });

  it("alias search/search giống query; idempotency: lần hai không gọi nhà cung cấp, không hàng sổ mới", async () => {
    await withTavily();
    handler = () => tavilyOk();
    const a = await j(await post("search/search", q(), { "idempotency-key": "s-2" }));
    const b = await j(await post("search/search", q(), { "idempotency-key": "s-2" }));
    assert.deepEqual(b, a);
    assert.equal(calls.length, 1);
    assert.equal((await toolRows()).length, 1);
  });

  it("422: thiếu query, query quá dài, không có URL hợp lệ (extract), thiếu url (crawl), body không phải object", async () => {
    await withTavily();
    for (const [p, body] of [["search/query", {}], ["search/query", { query: "x".repeat(1001) }], ["search/extract", { urls: ["javascript:alert(1)", "ftp://x"] }], ["search/extract", {}], ["search/crawl", {}], ["search/query", "[]"]] as [string, unknown][]) {
      const r = await post(p, body);
      assert.equal(r.status, 422, p);
      assert.equal((await j(r)).error.code, "invalid_request");
    }
    assert.equal(calls.length, 0);
    assert.equal((await toolRows()).length, 0);
  });

  it("402 budget_exhausted TRƯỚC khi gọi nhà cung cấp", async () => {
    await withTavily();
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } });
    const r = await post("search/query", q());
    assert.equal(r.status, 402);
    assert.equal((await j(r)).error.code, "budget_exhausted");
    assert.equal(calls.length, 0);
  });

  it("ánh xạ lỗi nhà cung cấp: 500 ⇒ 502, 429 ⇒ 429 provider_busy + Retry-After, 401 ⇒ 503 provider_not_ready; KHÔNG tính tiền, chỉ hàng lỗi units 0; thử lại cùng khoá vẫn tính được", async () => {
    await withTavily();
    handler = () => new Response(JSON.stringify({ detail: { error: "boom tvly-secret-key-0001" } }), { status: 500 });
    let r = await post("search/query", q(), { "idempotency-key": "s-3" });
    assert.equal(r.status, 502);
    const eb = await j(r);
    assert.equal(eb.error.code, "provider_error");
    assert.ok(!JSON.stringify(eb).includes(TAVILY_KEY), "thông điệp lỗi không lộ khoá");
    handler = () => new Response("{}", { status: 429 });
    r = await post("search/query", q());
    assert.equal(r.status, 429);
    assert.equal((await j(r)).error.code, "provider_busy");
    assert.ok(r.headers.get("retry-after"));
    handler = () => new Response("{}", { status: 401 });
    r = await post("search/query", q());
    assert.equal(r.status, 503);
    assert.equal((await j(r)).error.code, "provider_not_ready");
    assert.equal((await okToolRows()).length, 0, "lỗi không tính tiền");
    assert.ok((await toolRows()).every((x) => Number(x.units_e4) === 0 && Number(x.is_error) === 1));
    handler = () => tavilyOk();
    r = await post("search/query", q(), { "idempotency-key": "s-3" });
    assert.equal(r.status, 200);
    assert.equal((await okToolRows()).length, 1, "lần thành công sau lỗi cùng khoá vẫn có hàng tính tiền");
  });

  it("nhiều khoá Tavily: khoá đầu 401 ⇒ xoay sang khoá kế; trần đồng thời mỗi tenant ⇒ 429 cell_busy", async () => {
    await toolSettings.updateSearchSettings({ tavilyApiKey: "tvly-first-key-0001" });
    await toolSettings.updateSearchSettings({ tavilyApiKey: "tvly-second-key-0002" });
    handler = (c) => (c.headers.get("authorization") === "Bearer tvly-first-key-0001" ? new Response("{}", { status: 401 }) : tavilyOk());
    assert.equal((await post("search/query", q())).status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.headers.get("authorization"), "Bearer tvly-second-key-0002");
    calls.length = 0;
    await settings.writeSetting("llm_gateway_tenant_concurrency", "1");
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    handler = async () => (await gate, tavilyOk());
    const first = post("search/query", q({ query: "một" }));
    await new Promise((r) => setTimeout(r, 40));
    const second = await post("search/query", q({ query: "hai" }));
    assert.equal(second.status, 429);
    assert.equal((await j(second)).error.code, "cell_busy");
    release();
    assert.equal((await first).status, 200);
  });

  it("extract: credit nhà cung cấp báo ⇒ units = credit, thiếu ⇒ 1; crawl: một hàng web_crawl; URL đầu vào đã lọc", async () => {
    await withTavily();
    handler = () => Response.json({ results: [{ url: "https://a.example", raw_content: "A" }], usage: { credits: 2 } });
    let b = await j(await post("search/extract", { urls: ["https://a.example", "nope", "https://b.example"] }));
    assert.deepEqual(calls[0]!.body.urls, ["https://a.example/", "https://b.example/"]);
    assert.deepEqual(b.results, [{ url: "https://a.example", raw_content: "A" }]);
    assert.deepEqual(b.x_bizcity.units, { unit: "credit", units: 2 });
    handler = () => Response.json({ results: [{ url: "https://c.example", title: "C", raw_content: "body", favicon: "https://c.example/f.ico" }] });
    b = await j(await post("search/crawl", { url: "https://c.example", limit: 99, max_depth: 2 }));
    assert.equal(calls[1]!.url, "https://api.tavily.com/crawl");
    assert.equal(calls[1]!.body.limit, 50);
    assert.equal(calls[1]!.body.max_depth, 2);
    assert.deepEqual(Object.keys(b.results[0]).sort(), ["favicon", "raw_content", "title", "url"]);
    const t = await toolRows();
    assert.deepEqual(t.map((x) => [x.tool, Number(x.units_e4)]), [["web_extract", 20000], ["web_crawl", 10000]]);
  });
});

describe("video (B55)", () => {
  const gen = (extra: Json = {}) => ({ prompt: "Cảnh biển lúc hoàng hôn", model: "kling/v1-5/pro", duration: 10, aspect_ratio: "16:9", ...extra });

  it("chưa cấu hình nhà cung cấp ⇒ 503 video_not_ready; model lạ ⇒ 422 unknown_model; thiếu prompt ⇒ 422", async () => {
    let r = await post("video/generate", gen());
    assert.equal(r.status, 503);
    assert.equal((await j(r)).error.code, "video_not_ready");
    await withPiapi();
    r = await post("video/generate", gen({ model: "khong-co/model" }));
    assert.equal(r.status, 422);
    assert.equal((await j(r)).error.code, "unknown_model");
    r = await post("video/generate", { model: "kling/v1-5/pro" });
    assert.equal(r.status, 422);
    r = await post("video/generate", gen({ image_url: "https://x.example/a.png", model: "runway/gen3-turbo" }));
    assert.equal(r.status, 422, "model không hỗ trợ ảnh→video");
    assert.equal(calls.length, 0);
    assert.equal((await toolRows()).length, 0);
  });

  it("tạo (202) → hỏi trạng thái: processing → completed + video_url; chỉ MỘT hàng sổ video_generate (2 đoạn 5 s); poll không tính tiền", async () => {
    await withPiapi();
    handler = (c) => (c.method === "POST" ? piapiCreated("task-vid-1") : piapiTask("processing", {}, { progress: 40 }));
    const r = await post("video/generate", gen(), { "x-bizcity-caller": "video_kling", "idempotency-key": "v-1" });
    assert.equal(r.status, 202);
    const b = await j(r);
    assert.equal(calls[0]!.url, "https://api.piapi.ai/api/v1/task");
    assert.equal(calls[0]!.headers.get("x-api-key"), PIAPI_KEY);
    assert.deepEqual([calls[0]!.body.task_type, calls[0]!.body.input.prompt, calls[0]!.body.input.duration, calls[0]!.body.input.aspect_ratio], ["kling_video_pro_1.5", "Cảnh biển lúc hoàng hôn", 10, "16:9"]);
    assert.deepEqual([b.success, b.task_id, b.status, b.model, b.provider, b.idempotency_replayed], [true, "task-vid-1", "pending", "kling/v1-5/pro", "piapi", false]);
    const f = fx("cell-llm.video").response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    assert.deepEqual(Object.keys(b.x_bizcity).sort(), Object.keys(f.x_bizcity).sort());
    const t = await toolRows();
    assert.equal(t.length, 1);
    assert.deepEqual([t[0]!.tool, t[0]!.tool_kind, Number(t[0]!.units_e4), t[0]!.platform, t[0]!.account_id, t[0]!.actor_role, t[0]!.surface], ["video_generate", "builtin", 20000, "gateway", `web-${KEY}`, "system", "gateway:video_kling"]);
    assert.deepEqual(b.x_bizcity.units, { unit: "segment", units: 2 });
    assert.equal(b.x_bizcity.ledger_seq, Number(t[0]!.seq));
    const row = (await taskRow("task-vid-1"))!;
    assert.deepEqual([Number(row.tenant_id), row.provider, row.model, Number(row.billed), Number(row.ledger_seq)], [KEY, "piapi", "kling/v1-5/pro", 1, Number(t[0]!.seq)]);
    assert.ok(!JSON.stringify(row).includes("hoàng hôn") && !JSON.stringify(row).includes(PIAPI_KEY), "bảng tác vụ không lưu prompt / khoá");

    const s1 = await j(await get("video/status/task-vid-1"));
    assert.deepEqual([s1.success, s1.task_id, s1.status, s1.progress, s1.video_url, s1.error], [true, "task-vid-1", "processing", 40, "", ""]);
    assert.equal(calls[1]!.url, "https://api.piapi.ai/api/v1/task/task-vid-1");
    handler = () => piapiTask("completed", { video_url: "https://cdn.piapi.ai/v.mp4" });
    const s2 = await j(await get("video/status/task-vid-1"));
    assert.deepEqual([s2.status, s2.video_url, s2.x_bizcity.billed, s2.x_bizcity.units], ["completed", "https://cdn.piapi.ai/v.mp4", true, { unit: "segment", units: 2 }]);
    const fs2 = fx("cell-llm.video").flow.status_completed.body as Json;
    assert.deepEqual(Object.keys(s2).sort(), Object.keys(fs2).sort());
    assert.equal((await toolRows()).length, 1, "poll không tính tiền");
    assert.equal((await taskRow("task-vid-1"))!.status, "completed");
    await settle();
    const evs = (await outboxRows()).filter((x) => x.event === "tool_usage" && x.payload.tool === "video_generate");
    assert.equal(evs.length, 1);
    assert.equal(evs[0]!.payload.units, 2);
  });

  it("tác vụ thất bại ở nhà cung cấp: status failed + error; vẫn billed (không hoàn - không reversal)", async () => {
    await withPiapi();
    handler = (c) => (c.method === "POST" ? piapiCreated("task-vid-2") : piapiTask("failed", {}, { error: { message: "NSFW content tvly-secret-key-0001" } }));
    await post("video/generate", gen({ duration: undefined }));
    const s = await j(await get("video/status/task-vid-2"));
    assert.equal(s.status, "failed");
    assert.match(s.error, /NSFW/);
    assert.ok(!s.error.includes(TAVILY_KEY));
    assert.equal(s.x_bizcity.billed, true);
    const t = await okToolRows();
    assert.equal(t.length, 1);
    assert.equal(Number(t[0]!.units_e4), 10000, "không duration ⇒ 1 đoạn 5 s");
    assert.equal((await db.getDb().all<Json>("SELECT 1 FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'reversal'", [KEY])).length, 0);
  });

  it("tenant khác hỏi trạng thái ⇒ 403 permission_denied; id lạ ⇒ 404 task_not_found; id sai dạng ⇒ 422", async () => {
    await withPiapi();
    handler = () => piapiCreated("task-vid-3");
    await post("video/generate", gen());
    calls.length = 0;
    const r = await get("video/status/task-vid-3", KEY2);
    assert.equal(r.status, 403);
    assert.equal((await j(r)).error.code, "permission_denied");
    assert.equal((await get("video/status/khong-co")).status, 404);
    assert.equal((await j(await get("piapi/status/khong-co"))).error.code, "task_not_found");
    assert.equal((await get("video/status/bad%20id%21")).status, 422);
    assert.equal(calls.length, 0, "không có lần gọi nhà cung cấp cho tác vụ người khác / lạ");
    assert.equal((await get("piapi/status/task-vid-3", KEY2)).status, 403);
  });

  it("idempotency: cùng khoá ⇒ 200 replay, nhà cung cấp gọi một lần, một hàng sổ; sau khi cell khởi động lại (mất RAM) vẫn replay từ gateway_tasks; khác thân ⇒ 409", async () => {
    await withPiapi();
    handler = () => piapiCreated("task-vid-4");
    const a = await j(await post("video/generate", gen(), { "idempotency-key": "v-4" }));
    const r2 = await post("video/generate", gen(), { "idempotency-key": "v-4" });
    assert.equal(r2.status, 200);
    const b = await j(r2);
    assert.equal(b.idempotency_replayed, true);
    assert.equal(b.task_id, a.task_id);
    gw.resetGatewayState(); // mô phỏng khởi động lại
    const r3 = await post("video/generate", gen(), { "x-idempotency-key": "v-4" });
    assert.equal(r3.status, 200);
    assert.equal((await j(r3)).task_id, "task-vid-4");
    assert.equal(calls.length, 1, "nhà cung cấp chỉ được gọi một lần");
    assert.equal((await okToolRows()).length, 1, "không tính tiền hai lần");
    const r4 = await post("video/generate", gen({ prompt: "khác hẳn" }), { "idempotency-key": "v-4" });
    assert.equal(r4.status, 409);
    assert.equal((await j(r4)).error.code, "idempotency_conflict");
    assert.equal(calls.length, 1);
  });

  it("lỗi nhà cung cấp lúc tạo: 429 ⇒ 429, 500 ⇒ 502; không tính tiền, không ghi gateway_tasks; 402 trước khi gọi", async () => {
    await withPiapi();
    handler = () => new Response("{}", { status: 429 });
    assert.equal((await post("video/generate", gen())).status, 429);
    handler = () => new Response(JSON.stringify({ message: "upstream down" }), { status: 500 });
    const r = await post("video/generate", gen());
    assert.equal(r.status, 502);
    assert.equal((await j(r)).error.code, "provider_error");
    assert.equal((await okToolRows()).length, 0);
    assert.equal(Number((await db.getDb().get<Json>("SELECT COUNT(*) AS n FROM gateway_tasks"))!.n), 0);
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } });
    calls.length = 0;
    assert.equal((await post("video/generate", gen())).status, 402);
    assert.equal(calls.length, 0);
  });

  it("nhà cung cấp OpenRouter: model đã cấu hình ⇒ POST /videos, status completed trả unsigned_urls; khoá dùng của cell", async () => {
    await media.updatePlatformVideoSettings({ model: "bytedance/seedance-2.0-mini", apiKey: OR_VIDEO_KEY });
    handler = (c) => (c.method === "POST" ? Response.json({ id: "or-job-1", status: "pending" }) : Response.json({ id: "or-job-1", status: "completed", unsigned_urls: ["https://or.example/v.mp4"] }));
    const r = await post("video/generate", { prompt: "Mèo nhảy", duration: 6, aspect_ratio: "9:16", with_audio: true });
    assert.equal(r.status, 202);
    const b = await j(r);
    assert.equal(b.provider, "openrouter");
    assert.equal(b.model, "bytedance/seedance-2.0-mini");
    assert.equal(calls[0]!.url, "https://openrouter.ai/api/v1/videos");
    assert.equal(calls[0]!.headers.get("authorization"), `Bearer ${OR_VIDEO_KEY}`);
    assert.deepEqual([calls[0]!.body.model, calls[0]!.body.duration, calls[0]!.body.aspect_ratio, calls[0]!.body.generate_audio], ["bytedance/seedance-2.0-mini", 6, "9:16", true]);
    const s = await j(await get("video/status/or-job-1"));
    assert.deepEqual([s.status, s.video_url], ["completed", "https://or.example/v.mp4"]);
    assert.deepEqual((await okToolRows()).map((x) => [x.tool, Number(x.units_e4)]), [["video_generate", 20000]]);
  });

  it("video/faceswap + video/kling-vto dùng chung lõi PiAPI: tool piapi_faceswap / piapi_kling_vto 1 task; video/models liệt kê model theo nhà cung cấp sẵn sàng", async () => {
    await withPiapi();
    handler = (c) => piapiCreated(c.body.task_type === "face-swap" ? "task-fs-1" : "task-vto-1");
    assert.equal((await post("video/faceswap", { swap_image: "https://x.example/a.jpg", target_image: "https://x.example/b.jpg" })).status, 202);
    assert.deepEqual([calls[0]!.body.model, calls[0]!.body.task_type, calls[0]!.body.input], ["Qubico/image-toolkit", "face-swap", { swap_image: "https://x.example/a.jpg", target_image: "https://x.example/b.jpg" }]);
    assert.equal((await post("video/kling-vto", { human_image: "https://x.example/h.jpg", cloth_image: "https://x.example/c.jpg" })).status, 202);
    assert.deepEqual([calls[1]!.body.model, calls[1]!.body.task_type], ["kling", "kolors-virtual-try-on"]);
    assert.deepEqual((await okToolRows()).map((x) => [x.tool, Number(x.units_e4)]), [["piapi_faceswap", 10000], ["piapi_kling_vto", 10000]]);
    assert.equal((await post("video/faceswap", { swap_image: "https://x.example/a.jpg" })).status, 422);
    const m = await j(await get("video/models"));
    assert.equal(m.success, true);
    assert.equal(m.models["kling/v1-5/pro"].provider, "piapi");
    // một tác vụ video/faceswap hỏi được qua cả hai route status (cùng chủ)
    handler = () => piapiTask("completed", { image_url: "https://cdn.piapi.ai/out.png" });
    const s = await j(await get("piapi/status/task-fs-1"));
    assert.equal(s.image_url, "https://cdn.piapi.ai/out.png");
  });
});

describe("piapi (B56)", () => {
  it("chưa có khoá PiAPI ⇒ 503 piapi_not_ready cho cả ba thao tác", async () => {
    for (const [p, body] of [["piapi/faceswap", { swap_image: "https://x.example/a.jpg", target_image: "https://x.example/b.jpg" }], ["piapi/kling-vto", { human_image: "https://x.example/a.jpg", cloth_image: "https://x.example/b.jpg" }], ["piapi/image-task", { operation: "remove_background", input: { image_url: "https://x.example/a.jpg" } }]] as [string, Json][]) {
      const r = await post(p, body);
      assert.equal(r.status, 503, p);
      assert.equal((await j(r)).error.code, "piapi_not_ready");
    }
    assert.equal(calls.length, 0);
  });

  it("faceswap: 202 + task_id, hàng sổ piapi_faceswap, luồng status; fixture khớp", async () => {
    await withPiapi();
    handler = (c) => (c.method === "POST" ? piapiCreated("task-pi-1") : piapiTask("completed", { image_url: "https://cdn.piapi.ai/o.png" }));
    const r = await post("piapi/faceswap", { swap_image: "https://x.example/a.jpg", target_image: "https://x.example/b.jpg" }, { "x-bizcity-caller": "tool_image", "idempotency-key": "p-1" });
    assert.equal(r.status, 202);
    const b = await j(r);
    const f = fx("cell-llm.piapi").response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    assert.deepEqual([b.task_id, b.status, b.operation], ["task-pi-1", "pending", "faceswap"]);
    const t = await toolRows();
    assert.deepEqual([t.length, t[0]!.tool, Number(t[0]!.units_e4), t[0]!.surface], [1, "piapi_faceswap", 10000, "gateway:tool_image"]);
    assert.deepEqual(b.x_bizcity.units, { unit: "task", units: 1 });
    const s = await j(await get("piapi/status/task-pi-1"));
    assert.deepEqual([s.success, s.status, s.image_url], [true, "completed", "https://cdn.piapi.ai/o.png"]);
    assert.deepEqual(Object.keys(s).sort(), Object.keys(fx("cell-llm.piapi").flow.status_completed.body as Json).sort());
    assert.equal((await toolRows()).length, 1);
    // replay
    const again = await post("piapi/faceswap", { swap_image: "https://x.example/a.jpg", target_image: "https://x.example/b.jpg" }, { "idempotency-key": "p-1" });
    assert.equal(again.status, 200);
    assert.equal((await j(again)).idempotency_replayed, true);
    assert.equal((await toolRows()).length, 1);
  });

  it("image-task remove_background: thân PiAPI đúng, unsupported_operation / invalid_input_image ⇒ 422, rmbg_model được làm sạch", async () => {
    await withPiapi();
    handler = () => piapiCreated("task-img-1");
    const ok = await post("piapi/image-task", { operation: "remove_background", input: { image_url: "https://cdn.example/a.png" }, options: { rmbg_model: "RMBG-1.4" } }, { "idempotency-key": "i-1" });
    assert.equal(ok.status, 202);
    assert.deepEqual([calls[0]!.body.model, calls[0]!.body.task_type, calls[0]!.body.input], ["Qubico/image-toolkit", "background-remove", { image: "https://cdn.example/a.png", rmbg_model: "RMBG-1.4" }]);
    assert.deepEqual((await toolRows()).map((x) => [x.tool, Number(x.units_e4)]), [["piapi_image_task", 10000]]);
    let r = await post("piapi/image-task", { operation: "upscale", input: { image_url: "https://cdn.example/a.png" } });
    assert.deepEqual([r.status, (await j(r)).error.code], [422, "unsupported_operation"]);
    for (const url of ["http://cdn.example/a.png", "https://localhost/a.png", "https://10.0.0.5/a.png", "https://user:pw@cdn.example/a.png", "https://169.254.169.254/x", ""]) {
      r = await post("piapi/image-task", { operation: "remove_background", input: { image_url: url } });
      assert.deepEqual([r.status, (await j(r)).error.code], [422, "invalid_input_image"], url);
    }
    assert.equal(calls.length, 1);
  });

  it("402 trước khi gọi; PiAPI 429 ⇒ 429 provider_busy, 401 ⇒ 503 provider_not_ready, mã 200 kèm code>=400 trong thân ⇒ 502; không tính tiền", async () => {
    await withPiapi();
    const body = { human_image: "https://x.example/h.jpg", cloth_image: "https://x.example/c.jpg" };
    handler = () => new Response("{}", { status: 429 });
    assert.equal((await post("piapi/kling-vto", body)).status, 429);
    handler = () => new Response("{}", { status: 401 });
    assert.equal((await post("piapi/kling-vto", body)).status, 503);
    handler = () => Response.json({ code: 500, message: "internal" });
    assert.equal((await post("piapi/kling-vto", body)).status, 502);
    handler = () => Response.json({ code: 200, data: {} });
    assert.equal((await post("piapi/kling-vto", body)).status, 502, "thiếu task_id");
    assert.equal((await okToolRows()).length, 0);
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } });
    calls.length = 0;
    assert.equal((await post("piapi/kling-vto", body)).status, 402);
    assert.equal(calls.length, 0);
  });

  it("tính bù khi cell sập giữa hai bước: hàng gateway_tasks chưa billed ⇒ lần hỏi trạng thái đầu tính ĐÚNG MỘT lần (hỏi tiếp không nhân đôi)", async () => {
    await withPiapi();
    await (await import("./tasks-store.js")).insertTask({ task_id: "task-heal-1", tenant_id: KEY, area: "piapi", op: "piapi.faceswap", provider: "piapi", model: "face-swap", tool: "piapi_faceswap", unit: "task", units: 1, idem_hash: null, request_hash: "", response_json: "{}", status: "pending", caller: "tool_image" });
    handler = () => piapiTask("processing");
    const a = await j(await get("piapi/status/task-heal-1"));
    assert.equal(a.x_bizcity.billed, true);
    await get("piapi/status/task-heal-1");
    await get("video/status/task-heal-1");
    const t = await okToolRows();
    assert.equal(t.length, 1);
    assert.equal(t[0]!.tool, "piapi_faceswap");
    assert.equal(t[0]!.surface, "gateway:tool_image");
    assert.equal(Number((await taskRow("task-heal-1"))!.billed), 1);
  });
});

describe("không log nội dung / khoá (W-R3)", () => {
  it("log không chứa query, prompt, URL ảnh, kết quả hay khoá của mọi op", async () => {
    await withTavily();
    await withPiapi();
    const out: string[] = [];
    const so = process.stdout.write.bind(process.stdout);
    const se = process.stderr.write.bind(process.stderr);
    // chỉ bắt chuỗi (log của pino); khung nhị phân của node:test (báo kết quả về tiến trình cha) phải đi tiếp, nếu không các test đang đệm bị nuốt mất
    process.stdout.write = ((s: string | Uint8Array, ...rest: unknown[]) => (typeof s === "string" ? (out.push(s), true) : (so as (...a: unknown[]) => boolean)(s, ...rest))) as typeof process.stdout.write;
    process.stderr.write = ((s: string | Uint8Array, ...rest: unknown[]) => (typeof s === "string" ? (out.push(s), true) : (se as (...a: unknown[]) => boolean)(s, ...rest))) as typeof process.stderr.write;
    try {
      handler = (c) => {
        if (c.url.includes("tavily")) return c.body.query ? new Response("BI-MAT-LOI-TAVILY", { status: 500 }) : tavilyOk();
        return c.method === "POST" ? new Response("BI-MAT-LOI-PIAPI", { status: 500 }) : piapiTask("completed", { video_url: "https://x/BI-MAT-KET-QUA.mp4" });
      };
      await post("search/query", { query: "BI-MAT-CAU-HOI-TIM-KIEM" });
      await post("video/generate", { prompt: "BI-MAT-PROMPT-VIDEO", model: "kling/v1-5/pro" });
      await post("piapi/faceswap", { swap_image: "https://x.example/BI-MAT-ANH.jpg", target_image: "https://x.example/b.jpg" });
      await post("piapi/image-task", { operation: "remove_background", input: { image_url: "https://x.example/BI-MAT-ANH-NEN.png" } });
      await get("video/status/khong-co");
      await settle();
    } finally {
      process.stdout.write = so;
      process.stderr.write = se;
    }
    const all = out.join("");
    for (const secret of ["BI-MAT-CAU-HOI-TIM-KIEM", "BI-MAT-PROMPT-VIDEO", "BI-MAT-ANH", "BI-MAT-KET-QUA"]) assert.ok(!all.includes(secret), `log chứa nội dung: ${secret}`);
    for (const k of [TAVILY_KEY, PIAPI_KEY]) assert.ok(!all.includes(k), "log lộ khoá");
  });
});
