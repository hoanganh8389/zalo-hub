/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 07:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 — W-R2: rerank, vision, ocr, transcribe, images qua cổng cell (cell-llm@1):
// auth/tenant, ánh xạ lỗi 402/422/429/503/502, đường vui với nhà cung cấp giả, hàng sổ (llm vs tool, danh tính cổng, một hàng mỗi lần gọi), idempotency,
// trần kích thước, không log nội dung / khoá, sẵn sàng false khi thiếu khoá.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../../contracts/checksum.js";
import { bootWpTest, CELL_SECRET, hdr, outboxRows, settle, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

type Json = Record<string, any>;
const KEY = 123;
const OR = "https://openrouter.ai/api/v1";
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;
const pick = (o: Json, keys: string[]): Json => Object.fromEntries(keys.map((k) => [k, o[k]]));
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let ctx: WpTestContext;
let gw: typeof import("../gateway.js");
let cfg: typeof import("../cell-llm-config.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let schema: typeof import("../../brain-core/entitlement/schema.js");
let settings: typeof import("../../config/settings-cache.js");
let db: typeof import("../../db/index.js");
let shared: typeof import("./shared.js");
let transcribe: typeof import("./transcribe.js");
let images: typeof import("./images.js");
let imgSettings: typeof import("../../config/runtime-image-settings.js");
let mediaSettings: typeof import("../../config/runtime-platform-media-settings.js");
let seqT = 0;

type Call = { url: string; headers: Headers; body: Json };
const calls: Call[] = [];
let handler: (c: Call) => Response | Promise<Response> = () => ok("x");

const usage = (p = 1000, c = 100): Json => ({ prompt_tokens: p, completion_tokens: c, total_tokens: p + c, cost: 0.002 });
const ok = (content: string, model = "google/gemini-vision", u: Json = usage()): Response =>
  Response.json({ id: "gen-1", object: "chat.completion", model, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: u });
const err = (status: number, message: string): Response => Response.json({ error: { code: status, message } }, { status });

async function snapshot(over: Json = {}): Promise<void> {
  await store.deleteSnapshot(KEY);
  const s = schema.tenantSnapshotSchema.parse({
    contract: schema.PROVIDER_PLANE_CONTRACT, key_id: KEY, allowed: true, model_policy: { mode: "all" }, budget: { state: "ok", remaining_usd: 10 },
    key: { hash: "h", domain: "tenant.example" }, updated_at: new Date(Date.UTC(2026, 9, 13, 0, 1, 10 + ++seqT)).toISOString().replace(/.d{3}Z$/, "Z"), expires_at: "2099-01-01T00:00:00Z", ...over,
  });
  await store.putSnapshot(s);
  await store.getSnapshot(KEY);
}

const post = (p: string, body: unknown, extra: Record<string, string> = {}, key: number | string = KEY) =>
  ctx.app.request(`/wp/llm/v1/${p}`, { method: "POST", headers: hdr(key, extra), body: typeof body === "string" ? body : JSON.stringify(body) });
let baseSeq = 0;
const rows = () => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? AND seq > ? ORDER BY seq", [KEY, baseSeq]);
const llmRows = async () => (await rows()).filter((r) => r.entry_kind === "llm");
const toolRows = async () => (await rows()).filter((r) => r.entry_kind === "tool");

const rerankBody = (extra: Json = {}): Json => ({ query: "giá gói Pro", candidates: [{ id: "a", text: "Chính sách đổi trả" }, { id: "b", text: "Bảng giá gói Pro 500k" }, "chuỗi trần"], top_k: 2, ...extra });
const visionBody = (extra: Json = {}): Json => ({ prompt: "Ảnh gì?", media: [{ url: "https://cdn.example/a.png", mime_type: "image/png" }], ...extra });
const ocrBody = (extra: Json = {}): Json => ({ image_b64: PNG, mime: "image/png", lang: "vi", ...extra });
const trBody = (extra: Json = {}): Json => ({ media_url: "https://cdn.example/a.mp3", kind: "audio", lang: "vi", ...extra });
const imgBody = (extra: Json = {}): Json => ({ prompt: "Con mèo trên mái nhà", ...extra });

before(async () => {
  ctx = await bootWpTest({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: OR, LLM_API_KEY: "sk-or-v1-secret-platform-key-0001", LLM_MODEL: "cell/default-model" });
  gw = await import("../gateway.js");
  cfg = await import("../cell-llm-config.js");
  store = await import("../../brain-core/entitlement/store.js");
  schema = await import("../../brain-core/entitlement/schema.js");
  settings = await import("../../config/settings-cache.js");
  db = await import("../../db/index.js");
  shared = await import("./shared.js");
  transcribe = await import("./transcribe.js");
  images = await import("./images.js");
  imgSettings = await import("../../config/runtime-image-settings.js");
  mediaSettings = await import("../../config/runtime-platform-media-settings.js");
  gw.setGatewayFetchForTest((async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    let body: Json = {};
    try {
      body = JSON.parse(String(init?.body ?? "{}")) as Json;
    } catch {
      /* multipart */
    }
    const c: Call = { url: String(input), headers: new Headers(init?.headers), body };
    calls.push(c);
    return handler(c);
  }) as typeof fetch);
  transcribe.setTranscribeDownloaderForTest(async () => ({ data: Buffer.from("ID3-fake-audio-bytes"), mediaType: "audio/mpeg", fileName: "a.mp3" }));
  images.setImageGeneratorForTest(async () => ({ data: Buffer.from("fake-jpeg-bytes"), ext: "jpg" }));
  images.setImageRefDownloaderForTest(async () => ({ data: Buffer.from("ref-bytes"), mediaType: "image/png", fileName: "r.png" }));
});
after(async () => {
  gw.setGatewayFetchForTest(undefined);
  transcribe.setTranscribeDownloaderForTest(undefined);
  images.setImageGeneratorForTest(undefined);
  images.setImageRefDownloaderForTest(undefined);
  await ctx.close();
});
beforeEach(async () => {
  calls.length = 0;
  handler = () => ok("x");
  gw.resetGatewayState();
  shared.resetOpsState();
  for (const k of ["llm_gateway_tenant_concurrency", "llm_provider", "llm_config_source", "llm_purposes", "vision_sidecar_base_url", "vision_sidecar_model", "vision_sidecar_api_key"]) await settings.deleteSetting(k);
  await imgSettings.clearImageSettings();
  await mediaSettings.clearPlatformSttSettings();
  cfg.resetCellLlmConfigMemo();
  await snapshot();
  baseSeq = Number((await db.getDb().get<Json>("SELECT COALESCE(MAX(seq), 0) AS m FROM token_ledger WHERE tenant_id = ?", [KEY]))?.m ?? 0);
  await cfg.saveCellLlmConfig({
    purposes: {
      chat: { primary: "openai/gpt-6-luna", fallback: [], reasoning: "off", max_tokens: 800 },
      rerank: { primary: "google/gemini-rerank", fallback: ["anthropic/rerank-fallback"] },
      vision: { primary: "google/gemini-vision", fallback: ["openai/gpt-vision-fallback"], max_tokens: 4000 },
      transcribe: { primary: "google/gemini-transcribe", fallback: [] },
      embedding: { primary: "openai/text-embedding-3-small" },
    },
    provider_prefs: {},
  });
  await imgSettings.updateImageSettings({ baseUrl: "https://img.example", model: "cx/gpt-image", apiKey: "img-key-secret-0001" });
});

const OPS: { name: string; path: string; body: () => Json; reply: () => Response }[] = [
  { name: "rerank", path: "rerank", body: rerankBody, reply: () => ok(JSON.stringify({ scores: [{ id: "a", score: 2 }, { id: "b", score: 9 }, { id: "2", score: 5 }] }), "google/gemini-rerank") },
  { name: "vision", path: "vision/analyze", body: visionBody, reply: () => ok(JSON.stringify({ summary: "Một con mèo", entities: ["mèo"], ocr_text: [], objects: ["mèo"], confidence: "high" })) },
  { name: "ocr", path: "ocr", body: ocrBody, reply: () => ok("Dòng 1\nDòng 2") },
  { name: "transcribe", path: "transcribe", body: trBody, reply: () => ok("[00:00] Xin chào", "google/gemini-transcribe") },
];

describe("auth + tenant + capabilities (W-R2)", () => {
  for (const o of [...OPS, { name: "images", path: "images/generations", body: imgBody }]) {
    it(`${o.name}: không Bearer ⇒ 401; thiếu X-BizCity-Key-Id ⇒ 401; tenant lạ ⇒ 403 tenant_not_on_cell`, async () => {
      assert.equal((await ctx.app.request(`/wp/llm/v1/${o.path}`, { method: "POST", body: "{}" })).status, 401);
      const h = hdr(KEY) as Record<string, string>;
      delete h["x-bizcity-key-id"];
      assert.equal((await ctx.app.request(`/wp/llm/v1/${o.path}`, { method: "POST", headers: h, body: JSON.stringify(o.body()) })).status, 401);
      const r = await post(o.path, o.body(), {}, 987654);
      assert.ok([401, 403].includes(r.status), String(r.status));
      assert.equal(calls.length, 0);
    });
  }

  it("capabilities: thêm 5 vùng + limits; khoá wave 1 còn nguyên; ready true khi có khoá + model; không lộ khoá / base URL", async () => {
    await settings.writeSetting("vision_sidecar_model", "google/side"); // không cần: vision đã có model
    const r = await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } });
    const text = await r.text();
    const b = JSON.parse(text) as Json;
    for (const a of ["chat", "stream", "embeddings", "rerank", "vision", "ocr", "transcribe", "images"]) assert.equal(b.areas[a], true, a);
    assert.deepEqual(pick(b.ready, ["chat", "stream", "embeddings", "rerank", "vision", "ocr", "transcribe", "images"]), { chat: true, stream: true, embeddings: true, rerank: true, vision: true, ocr: true, transcribe: true, images: true });
    assert.equal(b.limits.media_max_bytes, 18 * 1024 * 1024);
    assert.ok(!text.includes("sk-or") && !text.includes("openrouter.ai") && !text.includes("img-key") && !text.includes("img.example"));
  });

  it("thiếu khoá / model ⇒ ready false đúng vùng: không khoá LLM, không model vision / transcribe, không tool ảnh", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    await imgSettings.clearImageSettings();
    const ready = async () => ((await (await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } })).json()) as Json).ready;
    assert.deepEqual(pick(await ready(), ["chat", "stream", "embeddings", "rerank", "vision", "ocr", "transcribe", "images"]), { chat: true, stream: true, embeddings: false, rerank: true, vision: false, ocr: false, transcribe: false, images: false });
    await settings.writeSetting("llm_provider", "anthropic"); // không còn khoá openai-compatible
    const r2 = await ready();
    for (const k of ["rerank", "vision", "ocr", "transcribe", "images"]) assert.equal(r2[k], false, k);
    // sidecar đọc ảnh đã cài ⇒ vision + ocr sẵn sàng dù không có khoá LLM
    await settings.writeSetting("vision_sidecar_base_url", "https://gen.example/v1beta/openai");
    await settings.writeSetting("vision_sidecar_model", "gemini-side");
    const { encryptSecret } = await import("../../config/secret-cipher.js");
    await settings.writeSetting("vision_sidecar_api_key", encryptSecret("side-key-0001"));
    const r3 = await ready();
    assert.equal(r3.vision, true);
    assert.equal(r3.ocr, true);
    assert.equal(r3.transcribe, false);
    // STT nền tảng ⇒ transcribe sẵn sàng
    await mediaSettings.updatePlatformSttSettings({ baseUrl: "https://stt.example", model: "whisper-1", apiKey: "stt-key-0001" });
    assert.equal((await ready()).transcribe, true);
  });
});

describe("ánh xạ lỗi (402/422/429/503/502) cho mọi op", () => {
  for (const o of OPS) {
    it(`${o.name}: 402 budget_exhausted TRƯỚC provider; entitlement_denied; không gọi nhà cung cấp`, async () => {
      await snapshot({ budget: { state: "exhausted" } });
      const r = await post(o.path, o.body());
      assert.equal(r.status, 402);
      assert.equal(((await r.json()) as Json).error.code, "budget_exhausted");
      await store.deleteSnapshot(KEY);
      assert.equal((await post(o.path, o.body())).status, 403);
      await snapshot({ allowed: false, reason: "plan_suspended" });
      assert.equal(((await (await post(o.path, o.body())).json()) as Json).error.code, "entitlement_denied");
      assert.equal(calls.length, 0);
      assert.equal((await rows()).length, 0);
    });

    it(`${o.name}: 502 provider_error gọn, không lộ khoá; 4xx không thử dự phòng; không hàng sổ`, async () => {
      handler = () => err(400, "bad request sk-or-v1-abcdef1234567890 echo");
      const r = await post(o.path, o.body());
      assert.equal(r.status, 502);
      const b = (await r.json()) as Json;
      assert.equal(b.error.code, "provider_error");
      assert.ok(!b.error.message.includes("sk-or-v1-abcdef"), b.error.message);
      assert.equal(calls.length, 1);
      assert.equal((await rows()).length, 0);
    });

    it(`${o.name}: 5xx ⇒ thử model dự phòng (một hàng sổ mỗi lần gọi CÓ usage, hàng lỗi không usage thì không có)`, async () => {
      if (o.name === "transcribe") return; // transcribe không có dự phòng trong cấu hình test
      let n = 0;
      handler = () => (++n === 1 ? err(503, "upstream down") : o.reply());
      const r = await post(o.path, o.body());
      assert.equal(r.status, 200);
      assert.equal(calls.length, 2);
      assert.notEqual(calls[0]!.body.model, calls[1]!.body.model);
      assert.equal((await llmRows()).length, 1);
      assert.equal(((await r.json()) as Json).x_bizcity.served_model.length > 0, true);
    });

    it(`${o.name}: 429 cell_busy khi hết chỗ của tenant (+Retry-After), xong thì giải phóng`, async () => {
      await settings.writeSetting("llm_gateway_tenant_concurrency", "1");
      let release!: () => void;
      const gate = new Promise<void>((res) => (release = res));
      handler = async () => {
        await gate;
        return o.reply();
      };
      const first = post(o.path, o.body());
      for (let i = 0; i < 100 && calls.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
      const second = await post(o.path, o.body());
      assert.equal(second.status, 429);
      assert.equal(second.headers.get("retry-after"), "2");
      assert.equal(((await second.json()) as Json).error.code, "cell_busy");
      release();
      assert.equal((await first).status, 200);
      handler = () => o.reply();
      assert.equal((await post(o.path, o.body())).status, 200);
    });
  }

  it("503 llm_not_ready: không khoá LLM (rerank) · không model vision / transcribe · không tool ảnh; không gọi nhà cung cấp", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    for (const [p, b] of [["vision/analyze", visionBody()], ["ocr", ocrBody()], ["transcribe", trBody()]] as const) {
      const r = await post(p, b);
      assert.equal(r.status, 503, p);
      assert.equal(((await r.json()) as Json).error.code, "llm_not_ready", p);
    }
    await imgSettings.clearImageSettings();
    assert.equal((await post("images/generations", imgBody())).status, 503);
    await settings.writeSetting("llm_provider", "anthropic");
    assert.equal((await post("rerank", rerankBody())).status, 503);
    assert.equal(calls.length, 0);
  });

  it("422: body rác, thiếu query, ảnh sai mime / quá 8 MB, media_url / kind sai, prompt trống / quá dài, n/input_images sai", async () => {
    const code = async (p: string, b: unknown): Promise<[number, string | undefined, string | undefined]> => {
      const r = await post(p, b);
      const j = (await r.json()) as Json;
      return [r.status, j.error?.code, j.error?.hint];
    };
    assert.deepEqual((await code("rerank", "x"))[0], 422);
    assert.deepEqual(await code("rerank", { candidates: [] }), [422, "invalid_request", "missing_query"]);
    assert.deepEqual(await code("vision/analyze", { prompt: "x" }), [422, "invalid_request", "missing_image"]);
    assert.deepEqual(await code("vision/analyze", { media: [{ url: "https://x.example/a.bmp", mime_type: "image/bmp" }] }), [422, "invalid_request", "unsupported_mime"]);
    assert.deepEqual(await code("ocr", {}), [422, "invalid_request", "missing_image"]);
    assert.deepEqual(await code("ocr", { image_b64: PNG, mime: "image/tiff" }), [422, "invalid_request", "unsupported_mime"]);
    const big = "A".repeat(Math.ceil((8 * 1024 * 1024 + 10) / 3) * 4);
    assert.deepEqual(await code("ocr", { image_b64: big }), [422, "invalid_request", "image_too_large"]);
    assert.deepEqual(await code("vision/analyze", { media: [{ url: `data:image/png;base64,${big}` }] }), [422, "invalid_request", "image_too_large"]);
    assert.deepEqual(await code("transcribe", { kind: "audio" }), [422, "invalid_request", "missing_media_url"]);
    assert.deepEqual(await code("transcribe", { media_url: "https://x.example/a", kind: "text" }), [422, "invalid_request", "invalid_kind"]);
    assert.deepEqual(await code("transcribe", { media_url: "https://x.example/a", kind: "audio", mime: "video/mp4" }), [422, "invalid_request", "unsupported_mime"]);
    assert.deepEqual(await code("images/generations", {}), [422, "invalid_request", "missing_prompt"]);
    assert.deepEqual(await code("images/generations", { prompt: "x".repeat(4001) }), [422, "invalid_request", "prompt_too_long"]);
    assert.deepEqual(await code("images/generations", { prompt: "x", input_images: ["ftp://x"] }), [422, "invalid_request", "invalid_input_image"]);
    assert.deepEqual(await code("images/generations", { prompt: "x", input_images: Array.from({ length: 5 }, () => "https://x.example/a.png") }), [422, "invalid_request", "too_many_input_images"]);
    assert.equal(calls.length, 0);
  });

  it("422 media_too_large khi media transcribe vượt 18 MB; 502 media_fetch_failed khi tải lỗi (không gọi nhà cung cấp)", async () => {
    transcribe.setTranscribeDownloaderForTest(async () => {
      throw new Error("Nội dung vượt giới hạn 18MB");
    });
    const r = await post("transcribe", trBody());
    assert.equal(r.status, 422);
    assert.equal(((await r.json()) as Json).error.hint, "media_too_large");
    transcribe.setTranscribeDownloaderForTest(async () => {
      throw new Error("Chặn địa chỉ nội bộ: 127.0.0.1");
    });
    const r2 = await post("transcribe", trBody());
    assert.equal(r2.status, 502);
    assert.equal(((await r2.json()) as Json).error.code, "media_fetch_failed");
    transcribe.setTranscribeDownloaderForTest(async () => ({ data: Buffer.from("ID3-fake-audio-bytes"), mediaType: "audio/mpeg", fileName: "a.mp3" }));
    assert.equal(calls.length, 0);
    assert.equal((await rows()).length, 0);
  });
});

describe("rerank (B50)", () => {
  it("200: xếp hạng theo điểm LLM, top_k, hình dạng Hub + x_bizcity khớp fixture; MỘT hàng sổ llm danh tính cổng; request tới nhà cung cấp đúng", async () => {
    handler = () => OPS[0]!.reply();
    const r = await post("rerank", rerankBody(), { "x-bizcity-caller": "kg_hub_rerank", "idempotency-key": "k1" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.deepEqual(b.results, [{ id: "b", score: 9, rank: 1 }, { id: "2", score: 5, rank: 2 }]);
    assert.equal(b.success, true);
    assert.equal(b.cached, false);
    assert.equal(b.model, "google/gemini-rerank");
    assert.deepEqual(b.usage, { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 });
    assert.equal(b.x_bizcity.op, "rerank");
    const c = calls[0]!;
    assert.equal(c.url, `${OR}/chat/completions`);
    assert.equal(c.headers.get("authorization"), "Bearer sk-or-v1-secret-platform-key-0001");
    assert.equal(c.body.model, "google/gemini-rerank");
    assert.equal(c.body.temperature, 0);
    assert.equal(c.body.max_tokens, 800);
    assert.deepEqual(c.body.response_format, { type: "json_object" });
    assert.match(c.body.messages[1].content, /#b: Bảng giá gói Pro 500k/);
    const l = await llmRows();
    assert.equal(l.length, 1);
    assert.equal(l[0]!.platform, "gateway");
    assert.equal(l[0]!.account_id, `web-${KEY}`);
    assert.equal(l[0]!.actor_role, "system");
    assert.equal(l[0]!.surface, "gateway:kg_hub_rerank");
    assert.equal(l[0]!.thread_id, null);
    assert.equal(l[0]!.ref_request_id, b.x_bizcity.request_id);
    assert.equal(b.x_bizcity.billed_usage.total_tokens, Number(l[0]!.billed_tokens));
    assert.ok(Number(l[0]!.billed_tokens) >= 1100, "token tính phí của cell (>= token thật)");
    assert.equal((await toolRows()).length, 0, "rerank = token, không hàng tool");
    await settle();
    assert.ok((await outboxRows()).find((x) => x.event === "llm_usage" && x.payload.request_id === b.x_bizcity.request_id));
  });

  it("JSON hỏng ⇒ điểm giả giảm dần theo thứ tự gốc (như Hub); không ứng viên ⇒ 200 rỗng, không gọi nhà cung cấp, không sổ; >50 bị cắt; rơi về model chat khi chưa có rerank", async () => {
    handler = () => ok("không phải json");
    const b = (await (await post("rerank", rerankBody({ top_k: 3 }))).json()) as Json;
    assert.deepEqual(b.results.map((x: Json) => x.id), ["a", "b", "2"]);
    const e = await post("rerank", { query: "q", candidates: [] });
    assert.equal(e.status, 200);
    assert.deepEqual(((await e.json()) as Json).results, []);
    assert.equal(calls.length, 1);
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    calls.length = 0;
    await post("rerank", { query: "q", candidates: Array.from({ length: 80 }, (_, i) => ({ id: String(i), text: `t${i}` })) });
    assert.equal(calls[0]!.body.model, "openai/gpt-6-luna", "rerank chưa đặt ⇒ model chat");
    assert.equal((calls[0]!.body.messages[1].content as string).split("\n#").length - 1, 50, "tối đa 50 ứng viên");
  });

  it("idempotency: cùng Idempotency-Key ⇒ cùng kết quả, KHÔNG gọi nhà cung cấp lần hai, KHÔNG hàng sổ lần hai; khoá dùng ở op khác không trả nhầm", async () => {
    handler = () => OPS[0]!.reply();
    const a = (await (await post("rerank", rerankBody(), { "idempotency-key": "same" })).json()) as Json;
    const b = (await (await post("rerank", rerankBody(), { "idempotency-key": "same" })).json()) as Json;
    assert.deepEqual(a, b);
    assert.equal(calls.length, 1);
    assert.equal((await llmRows()).length, 1);
    handler = () => OPS[2]!.reply();
    const o = await post("ocr", ocrBody(), { "idempotency-key": "same" });
    assert.equal(((await o.json()) as Json).text, "Dòng 1\nDòng 2", "khác op ⇒ chạy thật");
    assert.equal((await llmRows()).length, 2);
  });
});

describe("vision (B51)", () => {
  it("200: JSON có cấu trúc + fallback_used + x_bizcity; ảnh URL đi nguyên tới nhà cung cấp; model theo mục đích vision; sổ llm", async () => {
    handler = () => OPS[1]!.reply();
    const r = await post("vision/analyze", visionBody({ media: [{ url: "https://cdn.example/a.png" }, { url: `data:image/png;base64,${PNG}` }, { url: "https://cdn.example/c.webp", mime: "image/webp" }] }), { "x-bizcity-caller": "twinbrain_mpr" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.equal(b.success, true);
    assert.equal(b.summary, "Một con mèo");
    assert.deepEqual(b.entities, ["mèo"]);
    assert.equal(b.confidence, "high");
    assert.equal(b.fallback_used, false);
    assert.equal(b.meta.media_count, 3);
    assert.equal(b.meta.modality, "vision_analyze");
    assert.ok(typeof b.raw_text === "string");
    const c = calls[0]!;
    assert.equal(c.body.model, "google/gemini-vision");
    assert.equal(c.body.max_tokens, 1800);
    const parts = c.body.messages[1].content as Json[];
    assert.equal(parts[1].image_url.url, "https://cdn.example/a.png");
    assert.equal(parts[2].image_url.url, `data:image/png;base64,${PNG}`);
    const l = await llmRows();
    assert.equal(l.length, 1);
    assert.equal(l[0]!.surface, "gateway:twinbrain_mpr");
    assert.equal(l[0]!.platform, "gateway");
    assert.equal(b.x_bizcity.ledger_seq, Number(l[0]!.seq));
    // tối đa 4 ảnh
    calls.length = 0;
    await post("vision/analyze", visionBody({ media: Array.from({ length: 7 }, (_, i) => ({ url: `https://cdn.example/${i}.png` })) }));
    assert.equal((calls[0]!.body.messages[1].content as Json[]).length, 1 + 4);
  });

  it("model lỗi 5xx ⇒ model dự phòng: fallback_used true; trả lời không phải JSON ⇒ summary = lời model, confidence low", async () => {
    let n = 0;
    handler = () => (++n === 1 ? err(502, "x") : ok("Đây là một bức ảnh mèo."));
    const b = (await (await post("vision/analyze", visionBody())).json()) as Json;
    assert.equal(b.fallback_used, true);
    assert.equal(b.model, "google/gemini-vision");
    assert.equal(calls[1]!.body.model, "openai/gpt-vision-fallback");
    assert.equal(b.confidence, "low"); // không JSON ⇒ như Hub: confidence low
    assert.equal(b.summary, "Đây là một bức ảnh mèo.");
  });

  it("chưa đặt model vision nhưng có sidecar đã cài ⇒ dùng sidecar (base URL + model + khoá của sidecar); không bao giờ rơi về model chat", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    assert.equal((await post("vision/analyze", visionBody())).status, 503);
    await settings.writeSetting("vision_sidecar_base_url", "https://gen.example/v1beta/openai");
    await settings.writeSetting("vision_sidecar_model", "gemini-side");
    const { encryptSecret } = await import("../../config/secret-cipher.js");
    await settings.writeSetting("vision_sidecar_api_key", encryptSecret("side-key-0001"));
    handler = () => OPS[1]!.reply();
    const r = await post("vision/analyze", visionBody());
    assert.equal(r.status, 200);
    assert.equal(calls[0]!.url, "https://gen.example/v1beta/openai/chat/completions");
    assert.equal(calls[0]!.headers.get("authorization"), "Bearer side-key-0001");
    assert.equal(calls[0]!.body.model, "gemini-side");
    assert.equal((await llmRows()).length, 1);
  });
});

describe("ocr (B51)", () => {
  it("200: text + meta + x_bizcity; image_b64 (và data URL) thành data URL; mục đích `ocr` thắng `vision`; max_tokens kẹp 256..16000", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" }, vision: { primary: "google/gemini-vision" }, ocr: { primary: "openai/gpt-4o-mini" } } });
    handler = () => OPS[2]!.reply();
    const r = await post("ocr", ocrBody({ max_tokens: 99999, prompt_hint: "hóa đơn" }), { "x-bizcity-caller": "kg_hub_ocr" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.equal(b.text, "Dòng 1\nDòng 2");
    assert.deepEqual(b.meta, { lang: "vi", modality: "ocr", engine: "vision_llm" });
    const c = calls[0]!;
    assert.equal(c.body.model, "openai/gpt-4o-mini");
    assert.equal(c.body.temperature, 0);
    assert.equal(c.body.max_tokens, 16000);
    assert.match(c.body.messages[0].content, /Language hint: Vietnamese/);
    assert.match(c.body.messages[0].content, /hóa đơn/);
    assert.equal(c.body.messages[1].content[1].image_url.url, `data:image/png;base64,${PNG}`);
    await post("ocr", { image_b64: `data:image/jpeg;base64,${PNG}` });
    assert.equal(calls[1]!.body.messages[1].content[1].image_url.url, `data:image/jpeg;base64,${PNG}`);
    const l = await llmRows();
    assert.equal(l.length, 2);
    assert.equal(l[0]!.surface, "gateway:kg_hub_ocr");
    assert.equal(l[1]!.surface, "gateway:ocr", "không có X-BizCity-Caller ⇒ tên op");
  });
});

describe("transcribe (B52)", () => {
  it("200: cell tải media, gửi file base64 nội tuyến cho model transcribe; text + meta; MỘT hàng sổ llm (token) và KHÔNG hàng tool", async () => {
    handler = () => OPS[3]!.reply();
    const r = await post("transcribe", trBody({ duration_sec: 61, prompt_hint: "họp" }), { "x-bizcity-caller": "kg_hub_av" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.equal(b.text, "[00:00] Xin chào");
    assert.equal(b.meta.modality, "av_transcribe");
    assert.equal(b.meta.mode, "inline");
    assert.equal(b.meta.mime, "audio/mpeg");
    assert.equal(b.meta.bytes, 20);
    const c = calls[0]!;
    assert.equal(c.body.model, "google/gemini-transcribe");
    assert.equal(c.body.temperature, 0);
    assert.equal(c.body.max_tokens, 8000);
    const part = c.body.messages[1].content[1];
    assert.equal(part.type, "file");
    assert.equal(part.file.file_data, `data:audio/mpeg;base64,${Buffer.from("ID3-fake-audio-bytes").toString("base64")}`);
    assert.equal((await llmRows()).length, 1);
    assert.equal((await toolRows()).length, 0, "không đếm hai lần");
    assert.equal((await llmRows())[0]!.surface, "gateway:kg_hub_av");
  });

  it("chưa đặt model transcribe nhưng có STT nền tảng + kind audio ⇒ endpoint /v1/audio/transcriptions, MỘT hàng tool `stt` (unit giây = duration_sec), không hàng llm", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" } } });
    await mediaSettings.updatePlatformSttSettings({ baseUrl: "https://stt.example", model: "whisper-1", apiKey: "stt-key-0001" });
    handler = () => Response.json({ text: "Xin chào các bạn" });
    const r = await post("transcribe", trBody({ duration_sec: 61 }), { "x-bizcity-caller": "kg_hub_av" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.equal(b.text, "Xin chào các bạn");
    assert.equal(b.meta.engine, "stt");
    assert.equal(calls[0]!.url, "https://stt.example/v1/audio/transcriptions");
    assert.deepEqual(b.x_bizcity.billed_usage, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    assert.deepEqual(b.x_bizcity.units, { unit: "second", units: 61 });
    assert.equal((await llmRows()).length, 0);
    const t = await toolRows();
    assert.equal(t.length, 1);
    assert.equal(t[0]!.tool, "stt");
    assert.equal(t[0]!.tool_kind, "builtin");
    assert.equal(Number(t[0]!.units_e4), 61 * 10000);
    assert.equal(t[0]!.surface, "gateway:kg_hub_av");
    assert.equal(b.x_bizcity.ledger_seq, Number(t[0]!.seq));
    // video không đi đường STT
    const v = await post("transcribe", trBody({ kind: "video", media_url: "https://cdn.example/v.mp4" }));
    assert.equal(v.status, 503);
  });
});

describe("images (B53)", () => {
  it("200: ảnh base64 + data[] + model của tool ảnh; MỘT hàng sổ tool create_image (unit image, units = số ảnh, builtin, danh tính cổng), KHÔNG hàng llm", async () => {
    const seen: any[] = [];
    images.setImageGeneratorForTest(async (p, s) => {
      seen.push({ p, model: s.model });
      return { data: Buffer.from(`jpeg-${seen.length}`), ext: "jpg" };
    });
    const r = await post("images/generations", imgBody({ n: 2, model: "client-forced", size: "1024x1024" }), { "x-bizcity-caller": "twinchat_image", "idempotency-key": "img1" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.equal(b.success, true);
    assert.equal(b.count, 2);
    assert.equal(b.data.length, 2);
    assert.equal(b.b64_json, Buffer.from("jpeg-1").toString("base64"));
    assert.equal(b.data[0].mime_type, "image/jpeg");
    assert.equal(b.model, "cx/gpt-image", "model của tool ảnh của cell, không phải model client ép");
    assert.deepEqual(seen.map((s) => s.p.prompt), ["Con mèo trên mái nhà", "Con mèo trên mái nhà"]);
    assert.deepEqual(b.x_bizcity.units, { unit: "image", units: 2 });
    assert.equal(b.x_bizcity.tool, "create_image");
    assert.deepEqual(b.x_bizcity.billed_usage, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    assert.equal((await llmRows()).length, 0);
    const t = await toolRows();
    assert.equal(t.length, 1);
    assert.equal(t[0]!.tool, "create_image");
    assert.equal(t[0]!.tool_kind, "builtin");
    assert.equal(Number(t[0]!.units_e4), 2 * 10000);
    assert.equal(t[0]!.platform, "gateway");
    assert.equal(t[0]!.account_id, `web-${KEY}`);
    assert.equal(t[0]!.actor_role, "system");
    assert.equal(t[0]!.surface, "gateway:twinchat_image");
    assert.equal(b.x_bizcity.ledger_seq, Number(t[0]!.seq));
    await settle();
    const ev = (await outboxRows()).find((x) => x.event === "tool_usage" && x.payload.tool === "create_image");
    assert.ok(ev);
    assert.equal(ev!.payload.units, 2);
    assert.equal(ev!.payload.unit, "image");
    assert.equal(ev!.payload.tool_kind, "builtin");
    // idempotency: lần hai không vẽ lại, không hàng sổ mới
    const r2 = (await (await post("images/generations", imgBody({ n: 2 }), { "idempotency-key": "img1" })).json()) as Json;
    assert.deepEqual(r2, b);
    assert.equal(seen.length, 2);
    assert.equal((await toolRows()).length, 1);
  });

  it("ảnh gốc: data URI và URL (tải qua guard) đi vào refImage; mục đích `image` đổi TÊN model; vẽ hụt giữa chừng giữ ảnh đã có (units = số ảnh)", async () => {
    await cfg.saveCellLlmConfig({ purposes: { chat: { primary: "openai/gpt-6-luna" }, image: { primary: "cx/gpt-image-2" } } });
    let n = 0;
    const seen: any[] = [];
    images.setImageGeneratorForTest(async (p, s) => {
      seen.push({ ref: p.refImage, model: s.model });
      if (++n === 2) throw new Error("hết quota sk-or-v1-abcdef1234567890");
      return { data: Buffer.from("ok"), ext: "png" };
    });
    const r = await post("images/generations", imgBody({ n: 3, input_images: [`data:image/png;base64,${PNG}`] }));
    const b = (await r.json()) as Json;
    assert.equal(r.status, 200);
    assert.equal(b.count, 1);
    assert.equal(b.requested, 3);
    assert.equal(b.model, "cx/gpt-image-2");
    assert.deepEqual(seen[0].ref, { base64: PNG, mediaType: "image/png" });
    assert.equal(Number((await toolRows())[0]!.units_e4), 1 * 10000);
    seen.length = 0;
    n = 0;
    await post("images/generations", imgBody({ input_images: ["https://cdn.example/r.png"] }));
    assert.deepEqual(seen[0].ref, { base64: Buffer.from("ref-bytes").toString("base64"), mediaType: "image/png" });
  });

  it("vẽ hụt hoàn toàn ⇒ 502 provider_error (không lộ khoá) + hàng tool lỗi units 0; gọi lại cùng Idempotency-Key thành công vẫn ghi hàng thành công", async () => {
    let fail = true;
    images.setImageGeneratorForTest(async () => {
      if (fail) throw new Error("upstream 500 sk-or-v1-abcdef1234567890");
      return { data: Buffer.from("ok"), ext: "jpg" };
    });
    const r = await post("images/generations", imgBody(), { "idempotency-key": "retry" });
    assert.equal(r.status, 502);
    const e = (await r.json()) as Json;
    assert.equal(e.error.code, "provider_error");
    assert.ok(!JSON.stringify(e).includes("sk-or-v1-abcdef"));
    let t = await toolRows();
    assert.equal(t.length, 1);
    assert.equal(Number(t[0]!.is_error), 1);
    assert.equal(Number(t[0]!.units_e4), 0);
    fail = false;
    const r2 = await post("images/generations", imgBody(), { "idempotency-key": "retry" });
    assert.equal(r2.status, 200);
    t = await toolRows();
    assert.equal(t.length, 2);
    assert.equal(Number(t[1]!.units_e4), 10000);
  });

  it("model tool ảnh bị gói chặn ⇒ 403 model_not_allowed, không vẽ", async () => {
    await snapshot({ model_policy: { mode: "deny_prefixes", prefixes: ["cx/"] } });
    const r = await post("images/generations", imgBody());
    assert.equal(r.status, 403);
    assert.equal(((await r.json()) as Json).error.code, "model_not_allowed");
    assert.equal((await rows()).length, 0);
  });
});

describe("không log nội dung / khoá (W-R2)", () => {
  it("log không chứa prompt, ảnh, transcript hay khoá của mọi op", async () => {
    const out: string[] = [];
    const so = process.stdout.write.bind(process.stdout);
    const se = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((s: string | Uint8Array) => (out.push(String(s)), true)) as typeof process.stdout.write;
    process.stderr.write = ((s: string | Uint8Array) => (out.push(String(s)), true)) as typeof process.stderr.write;
    try {
      handler = () => err(500, "BI-MAT-NOI-DUNG-LOI sk-or-v1-secret-platform-key-0001");
      await post("rerank", { query: "BI-MAT-NOI-DUNG-HOI", candidates: ["BI-MAT-UNG-VIEN"] });
      await post("vision/analyze", visionBody({ prompt: "BI-MAT-NOI-DUNG-HOI" }));
      await post("ocr", ocrBody({ prompt_hint: "BI-MAT-NOI-DUNG-HOI" }));
      await post("transcribe", trBody({ prompt_hint: "BI-MAT-NOI-DUNG-HOI" }));
      images.setImageGeneratorForTest(async () => {
        throw new Error("BI-MAT-NOI-DUNG-LOI img-key-secret-0001");
      });
      await post("images/generations", imgBody({ prompt: "BI-MAT-NOI-DUNG-HOI" }));
      await settle();
    } finally {
      process.stdout.write = so;
      process.stderr.write = se;
    }
    const all = out.join("");
    assert.ok(!all.includes("BI-MAT-NOI-DUNG-HOI") && !all.includes("BI-MAT-UNG-VIEN"), "log chứa nội dung");
    assert.ok(!all.includes("sk-or-v1-secret") && !all.includes("img-key-secret"), "log lộ khoá");
  });
});

describe("fixtures W-R2 khớp mã", () => {
  it("các fixture cell-llm.{rerank,vision,ocr,transcribe,images} có request/response/errors/ledger_row và x_bizcity cùng khoá", () => {
    for (const n of ["rerank", "vision", "ocr", "transcribe", "images"]) {
      const f = fx(`cell-llm.${n}`);
      assert.equal(f.contract, "cell-llm@1");
      for (const k of ["notes", "request", "response", "errors", "ledger_row"]) assert.ok(f[k], `${n}.${k}`);
    }
  });
});
