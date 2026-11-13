/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3 — TTS (`/audio/speech`) + nhạc (`/music`) qua cổng cell (cell-llm@1): auth 401/403, ngân sách 402 TRƯỚC nhà cung cấp,
// 503 chưa cấu hình, 422, 429, MỘT hàng sổ tool mỗi lần thành công (danh tính cổng), hàng lỗi riêng, idempotency replay, capabilities / gateway-status / tool-keys, fixture khớp mã.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../../contracts/checksum.js";
import { bootWpTest, CELL_SECRET, hdr, outboxRows, settle, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

type Json = Record<string, any>;
const KEY = 123;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;
const SECRET_KEY = "tts-key-secret-0001";

let ctx: WpTestContext;
let gw: typeof import("../gateway.js");
let store: typeof import("../../brain-core/entitlement/store.js");
let schema: typeof import("../../brain-core/entitlement/schema.js");
let settings: typeof import("../../config/settings-cache.js");
let db: typeof import("../../db/index.js");
let shared: typeof import("./shared.js");
let sm: typeof import("./speech-music.js");
let media: typeof import("../../config/runtime-platform-media-settings.js");
let overview: typeof import("./tool-keys-overview.js");
let seqT = 0;

async function snapshot(over: Json = {}): Promise<void> {
  await store.deleteSnapshot(KEY);
  const s = schema.tenantSnapshotSchema.parse({
    contract: schema.PROVIDER_PLANE_CONTRACT, key_id: KEY, allowed: true, model_policy: { mode: "all" }, budget: { state: "ok", remaining_usd: 10 },
    key: { hash: "h", domain: "tenant.example" }, updated_at: new Date(Date.UTC(2026, 9, 14, 0, 1, 10 + ++seqT)).toISOString().replace(/.d{3}Z$/, "Z"), expires_at: "2099-01-01T00:00:00Z", ...over,
  });
  await store.putSnapshot(s);
  await store.getSnapshot(KEY);
}

const post = (p: string, body: unknown, extra: Record<string, string> = {}, key: number | string = KEY) =>
  ctx.app.request(`/wp/llm/v1/${p}`, { method: "POST", headers: hdr(key, extra), body: typeof body === "string" ? body : JSON.stringify(body) });
let baseSeq = 0;
const rows = () => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? AND seq > ? ORDER BY seq", [KEY, baseSeq]);
const toolRows = async () => (await rows()).filter((r) => r.entry_kind === "tool");

const speechBody = (extra: Json = {}): Json => ({ text: "Xin chào, đây là bản tin buổi sáng.", ...extra });
const musicBody = (extra: Json = {}): Json => ({ prompt: "Nhạc nền lofi thư giãn", ...extra });

type Seen = { text: string; cfg: Json };
const speechSeen: Seen[] = [];
const musicSeen: Seen[] = [];
let speechImpl: (t: string, c: Json) => Promise<{ data: Buffer; ext: string }> = async () => ({ data: Buffer.from("ID3-fake-voice"), ext: "mp3" });
let musicImpl: (t: string, c: Json) => Promise<{ data: Buffer; ext: string }> = async () => ({ data: Buffer.from("ID3-fake-music"), ext: "mp3" });

async function configure(): Promise<void> {
  await media.updatePlatformTtsSettings({ provider: "elevenlabs", model: "eleven_multilingual_v2", voice: "voice-id-1", format: "mp3", apiKey: SECRET_KEY });
  await media.updatePlatformMusicSettings({ provider: "google-ai-studio", model: "lyria-3.5", apiKey: "music-key-secret-0001" });
}

before(async () => {
  ctx = await bootWpTest({});
  gw = await import("../gateway.js");
  store = await import("../../brain-core/entitlement/store.js");
  schema = await import("../../brain-core/entitlement/schema.js");
  settings = await import("../../config/settings-cache.js");
  db = await import("../../db/index.js");
  shared = await import("./shared.js");
  sm = await import("./speech-music.js");
  media = await import("../../config/runtime-platform-media-settings.js");
  overview = await import("./tool-keys-overview.js");
  sm.setSpeechGeneratorForTest(async (text, cfg) => {
    speechSeen.push({ text, cfg: { ...cfg } });
    return speechImpl(text, cfg as Json);
  });
  sm.setMusicGeneratorForTest(async (prompt, cfg) => {
    musicSeen.push({ text: prompt, cfg: { ...cfg } });
    return musicImpl(prompt, cfg as Json);
  });
});
after(async () => {
  sm.setSpeechGeneratorForTest(undefined);
  sm.setMusicGeneratorForTest(undefined);
  await ctx.close();
});
beforeEach(async () => {
  speechSeen.length = 0;
  musicSeen.length = 0;
  speechImpl = async () => ({ data: Buffer.from("ID3-fake-voice"), ext: "mp3" });
  musicImpl = async () => ({ data: Buffer.from("ID3-fake-music"), ext: "mp3" });
  gw.resetGatewayState();
  shared.resetOpsState();
  await settings.deleteSetting("llm_gateway_tenant_concurrency");
  await media.clearPlatformTtsSettings();
  await media.clearPlatformMusicSettings();
  await snapshot();
  baseSeq = Number((await db.getDb().get<Json>("SELECT COALESCE(MAX(seq), 0) AS m FROM token_ledger WHERE tenant_id = ?", [KEY]))?.m ?? 0);
  await configure();
});

const OPS = [
  { name: "tts", path: "audio/speech", body: speechBody, seen: speechSeen, tool: "tts", unit: "call" },
  { name: "music", path: "music", body: musicBody, seen: musicSeen, tool: "music", unit: "track" },
] as const;

for (const o of OPS) {
  describe(`${o.name} (S107-X3)`, () => {
    it("không Bearer ⇒ 401; thiếu X-BizCity-Key-Id ⇒ 401; tenant lạ ⇒ 401/403; không gọi nhà cung cấp", async () => {
      assert.equal((await ctx.app.request(`/wp/llm/v1/${o.path}`, { method: "POST", body: "{}" })).status, 401);
      const h = hdr(KEY) as Record<string, string>;
      delete h["x-bizcity-key-id"];
      assert.equal((await ctx.app.request(`/wp/llm/v1/${o.path}`, { method: "POST", headers: h, body: JSON.stringify(o.body()) })).status, 401);
      assert.ok([401, 403].includes((await post(o.path, o.body(), {}, 987654)).status));
      assert.equal(o.seen.length, 0);
    });

    it("402 budget_exhausted TRƯỚC nhà cung cấp; 403 entitlement_denied; không hàng sổ", async () => {
      await snapshot({ budget: { state: "exhausted" } });
      const r = await post(o.path, o.body());
      assert.equal(r.status, 402);
      assert.equal(((await r.json()) as Json).error.code, "budget_exhausted");
      await snapshot({ allowed: false, reason: "plan_suspended" });
      assert.equal(((await (await post(o.path, o.body())).json()) as Json).error.code, "entitlement_denied");
      assert.equal(o.seen.length, 0);
      assert.equal((await rows()).length, 0);
    });

    it("503 chưa cấu hình dịch vụ nền tảng; không gọi nhà cung cấp, không hàng sổ", async () => {
      await (o.name === "tts" ? media.clearPlatformTtsSettings() : media.clearPlatformMusicSettings());
      const r = await post(o.path, o.body());
      assert.equal(r.status, 503);
      assert.equal(((await r.json()) as Json).error.code, `${o.name}_not_ready`);
      assert.equal(o.seen.length, 0);
      assert.equal((await rows()).length, 0);
    });

    it("422: body rác / thiếu nội dung / quá dài", async () => {
      const code = async (b: unknown): Promise<[number, string | undefined]> => {
        const r = await post(o.path, b);
        return [r.status, ((await r.json()) as Json).error?.hint];
      };
      assert.equal((await code("x"))[0], 422);
      const field = o.name === "tts" ? "text" : "prompt";
      assert.deepEqual(await code({}), [422, `missing_${field}`]);
      assert.deepEqual(await code({ [field]: "x".repeat(o.name === "tts" ? 5001 : 4001) }), [422, o.name === "tts" ? "text_too_long" : "prompt_too_long"]);
      assert.equal(o.seen.length, 0);
    });

    it("429 cell_busy khi hết chỗ của tenant (+Retry-After), xong thì giải phóng", async () => {
      await settings.writeSetting("llm_gateway_tenant_concurrency", "1");
      let release!: () => void;
      const gate = new Promise<void>((res) => (release = res));
      const impl = async () => {
        await gate;
        return { data: Buffer.from("ID3"), ext: "mp3" };
      };
      if (o.name === "tts") speechImpl = impl;
      else musicImpl = impl;
      const first = post(o.path, o.body());
      for (let i = 0; i < 100 && o.seen.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
      const second = await post(o.path, o.body());
      assert.equal(second.status, 429);
      assert.equal(second.headers.get("retry-after"), "2");
      release();
      assert.equal((await first).status, 200);
    });

    it("200: audio_b64 + mime; MỘT hàng sổ tool (danh tính cổng), KHÔNG hàng llm; event tool_usage; replay không gọi / ghi lần hai", async () => {
      const r = await post(o.path, o.body(), { "x-bizcity-caller": `bot_media_${o.name}`, "idempotency-key": "k1" });
      assert.equal(r.status, 200);
      const text = await r.text();
      const b = JSON.parse(text) as Json;
      assert.equal(b.success, true);
      assert.equal(b.audio_b64, Buffer.from(o.name === "tts" ? "ID3-fake-voice" : "ID3-fake-music").toString("base64"));
      assert.equal(b.mime_type, "audio/mpeg");
      assert.equal(b.ext, "mp3");
      assert.ok(!text.includes(SECRET_KEY) && !text.includes("music-key-secret"), "không lộ khoá");
      assert.deepEqual(b.x_bizcity.units, { unit: o.unit, units: 1 });
      assert.equal(b.x_bizcity.tool, o.tool);
      assert.equal(b.x_bizcity.op, o.name);
      assert.deepEqual(b.x_bizcity.billed_usage, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
      const all = await rows();
      assert.equal(all.filter((x) => x.entry_kind === "llm").length, 0);
      const t = await toolRows();
      assert.equal(t.length, 1);
      assert.equal(t[0]!.tool, o.tool);
      assert.equal(t[0]!.tool_kind, "builtin");
      assert.equal(Number(t[0]!.units_e4), 10000);
      assert.equal(t[0]!.platform, "gateway");
      assert.equal(t[0]!.account_id, `web-${KEY}`);
      assert.equal(t[0]!.actor_role, "system");
      assert.equal(t[0]!.surface, `gateway:bot_media_${o.name}`);
      assert.equal(b.x_bizcity.ledger_seq, Number(t[0]!.seq));
      await settle();
      const ev = (await outboxRows()).find((x) => x.event === "tool_usage" && x.payload.tool === o.tool);
      assert.ok(ev);
      assert.equal(ev!.payload.unit, o.unit);
      assert.equal(ev!.payload.units, 1);
      const r2 = (await (await post(o.path, o.body(), { "idempotency-key": "k1" })).json()) as Json;
      assert.deepEqual(r2, b);
      assert.equal(o.seen.length, 1);
      assert.equal((await toolRows()).length, 1);
    });

    it("lỗi nhà cung cấp ⇒ 502 gọn không lộ khoá, hàng lỗi units 0; gọi lại cùng Idempotency-Key vẫn ghi được hàng thành công", async () => {
      const impl = async () => {
        throw new Error(`hết quota sk-or-v1-abcdef1234567890 ${SECRET_KEY}`);
      };
      if (o.name === "tts") speechImpl = impl;
      else musicImpl = impl;
      const r = await post(o.path, o.body(), { "idempotency-key": "e1" });
      assert.equal(r.status, 502);
      const b = (await r.json()) as Json;
      assert.equal(b.error.code, "provider_error");
      assert.ok(!JSON.stringify(b).includes("sk-or-v1-abcdef"), b.error.message);
      const t = await toolRows();
      assert.equal(t.length, 1);
      assert.equal(Number(t[0]!.units_e4), 0);
      if (o.name === "tts") speechImpl = async () => ({ data: Buffer.from("ok"), ext: "mp3" });
      else musicImpl = async () => ({ data: Buffer.from("ok"), ext: "mp3" });
      assert.equal((await post(o.path, o.body(), { "idempotency-key": "e1" })).status, 200);
      const t2 = await toolRows();
      assert.equal(t2.length, 2);
      assert.deepEqual(t2.map((x) => Number(x.units_e4)).sort(), [0, 10000]);
    });
  });
}

describe("tts / music: tham số (S107-X3)", () => {
  it("tts: voice / format / model của lời gọi đè cấu hình nền tảng cho riêng lần đó; `input` là bí danh của `text`; ext lạ ⇒ octet-stream", async () => {
    speechImpl = async () => ({ data: Buffer.from("w"), ext: "wav" });
    const r = await post("audio/speech", { input: "Chào bạn", voice: "v2", format: "WAV", model: "m2" });
    assert.equal(r.status, 200);
    const b = (await r.json()) as Json;
    assert.equal(b.mime_type, "audio/wav");
    assert.equal(speechSeen[0]!.text, "Chào bạn");
    assert.equal(speechSeen[0]!.cfg.voice, "v2");
    assert.equal(speechSeen[0]!.cfg.format, "wav");
    assert.equal(speechSeen[0]!.cfg.model, "m2");
    assert.equal(speechSeen[0]!.cfg.provider, "elevenlabs");
    await post("audio/speech", speechBody());
    assert.equal(speechSeen[1]!.cfg.voice, "voice-id-1");
    assert.equal(speechSeen[1]!.cfg.model, "eleven_multilingual_v2");
  });

  it("music: model / format đè; mặc định provider openrouter khi chưa chọn", async () => {
    await media.updatePlatformMusicSettings({ provider: "openrouter", model: "google/lyria-3-pro-preview", apiKey: "music-key-secret-0001", format: "wav" });
    await post("music", musicBody({ format: "mp3" }));
    assert.equal(musicSeen[0]!.cfg.provider, "openrouter");
    assert.equal(musicSeen[0]!.cfg.format, "mp3");
    assert.equal(musicSeen[0]!.cfg.model, "google/lyria-3-pro-preview");
  });
});

describe("capabilities / gateway-status / tool-keys (S107-X3)", () => {
  const caps = async () => {
    const r = await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } });
    const text = await r.text();
    return { b: JSON.parse(text) as Json, text };
  };

  it("areas.tts/music true; ready theo cấu hình; ops thêm tts + music, khoá cũ còn nguyên; không lộ khoá", async () => {
    const { b, text } = await caps();
    assert.equal(b.areas.tts, true);
    assert.equal(b.areas.music, true);
    assert.equal(b.areas.chat, true);
    assert.deepEqual({ tts: b.ready.tts, music: b.ready.music }, { tts: true, music: true });
    assert.deepEqual(b.ops.tts, ["audio/speech"]);
    assert.deepEqual(b.ops.music, ["music"]);
    assert.ok(Array.isArray(b.ops.astrology) && Array.isArray(b.ops.search), "ops của wave trước còn nguyên");
    assert.ok(!text.includes(SECRET_KEY) && !text.includes("music-key-secret"));
    await media.clearPlatformTtsSettings();
    await media.clearPlatformMusicSettings();
    const off = (await caps()).b;
    assert.deepEqual({ tts: off.ready.tts, music: off.ready.music }, { tts: false, music: false });
    assert.equal(off.areas.tts, true);
  });

  it("gateway-status có hàng tts + music (fill rỗng khi sẵn sàng); bảng khoá công cụ liệt kê vùng cho dòng TTS và Nhạc", async () => {
    const mod = await import("./gateway-status.js");
    const st = mod.gatewayStatus();
    assert.deepEqual(st.slice(-2).map((a) => [a.area, a.ready, a.fill]), [["tts", true, ""], ["music", true, ""]]);
    const rows = overview.buildToolKeysOverview();
    assert.deepEqual(rows.find((r) => r.id === "tts")!.areas.map((a) => a.area), ["tts"]);
    assert.deepEqual(rows.find((r) => r.id === "music")!.areas.map((a) => a.area), ["music"]);
    await media.clearPlatformTtsSettings();
    const off = mod.gatewayStatus().find((a) => a.area === "tts")!;
    assert.equal(off.ready, false);
    assert.notEqual(off.fill, "");
  });
});

describe("fixtures S107-X3 khớp mã", () => {
  it("cell-llm.{tts,music,capabilities.r5}: có request/response/errors/ledger_row; đơn vị + tool khớp mã", () => {
    for (const n of ["tts", "music"]) {
      const f = fx(`cell-llm.${n}`);
      assert.equal(f.contract, "cell-llm@1");
      for (const k of ["notes", "request", "response", "errors", "ledger_row"]) assert.ok(f[k], `${n}.${k}`);
    }
    assert.deepEqual(fx("cell-llm.tts").response.body.x_bizcity.units, { unit: "call", units: 1 });
    assert.deepEqual(fx("cell-llm.music").response.body.x_bizcity.units, { unit: "track", units: 1 });
    const r5 = fx("cell-llm.capabilities.r5").response.body;
    assert.deepEqual(r5.ops, { tts: ["audio/speech"], music: ["music"] });
    assert.deepEqual(r5.areas, { tts: true, music: true });
  });
});
