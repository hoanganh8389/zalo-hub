/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: cổng chiêm tinh của cell (natal · transit · western/natal · western/transits · utilities geo / moon)
// qua nhà cung cấp FreeAstrology GIẢ: dựng yêu cầu FAA2 (giờ địa phương + offset float) / FAA (x-api-key, retry, mạch ngắt), chuẩn hóa hình dạng chuẩn, chuỗi dự phòng + số đơn vị tính tiền,
// ánh xạ lỗi, sẵn sàng khi chưa có khoá, đệm geo (trúng đệm = không tính tiền), idempotency, auth / tenant / ngân sách / trần đồng thời, không lộ khoá.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../../../contracts/checksum.js";
import { bootWpTest, CELL_SECRET, hdr, outboxRows, settle, type WpTestContext } from "../../../wp-surface/wp-test-harness.js";

type Json = Record<string, any>;
const KEY = 123;
const fx = (name: string): Json => JSON.parse(fs.readFileSync(path.join(s107Dir(), `${name}.json`), "utf8")) as Json;

let ctx: WpTestContext;
let gw: typeof import("../../gateway.js");
let common: typeof import("../common.js");
let store: typeof import("../../../brain-core/entitlement/store.js");
let schema: typeof import("../../../brain-core/entitlement/schema.js");
let settings: typeof import("../../../config/settings-cache.js");
let media: typeof import("../../../config/runtime-platform-media-settings.js");
let db: typeof import("../../../db/index.js");
let cfg: typeof import("./config.js");
let cache: typeof import("./geo-cache.js");
let http: typeof import("./http.js");
let norm: typeof import("./normalize.js");
let seqT = 0;

const FAA2_KEY = "faa2-secret-key-0001-abcdefghijkl";
const FAA_KEY = "faa-secret-key-0002-abcdefghijklmn";

type Call = { url: string; method: string; headers: Headers; body: Json };
const calls: Call[] = [];
let handler: (c: Call) => Response | Promise<Response> = () => Response.json({});
const sleeps: number[] = [];

async function snapshot(key: number, over: Json = {}): Promise<void> {
  await store.deleteSnapshot(key);
  const s = schema.tenantSnapshotSchema.parse({
    contract: schema.PROVIDER_PLANE_CONTRACT, key_id: key, allowed: true, model_policy: { mode: "all" }, budget: { state: "ok", remaining_usd: 10 },
    key: { hash: "h", domain: "tenant.example" }, updated_at: new Date(Date.UTC(2026, 9, 13, 0, 3, 0) + ++seqT * 1000).toISOString().replace(/.d{3}Z$/, "Z"), expires_at: "2099-01-01T00:00:00Z", ...over,
  });
  await store.putSnapshot(s);
  await store.getSnapshot(key);
}

const post = (p: string, body: unknown, extra: Record<string, string> = {}, key: number | string = KEY) =>
  ctx.app.request(`/wp/llm/v1/astrology/${p}`, { method: "POST", headers: hdr(key, extra), body: typeof body === "string" ? body : JSON.stringify(body) });
const get = (p: string, extra: Record<string, string> = {}, key: number | string = KEY) => ctx.app.request(`/wp/llm/v1/astrology/${p}`, { headers: hdr(key, extra) });
const j = async (r: Response): Promise<Json> => (await r.json()) as Json;

let baseSeq = 0;
const toolRows = () => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'tool' AND seq > ? ORDER BY seq", [KEY, baseSeq]);
const okToolRows = async () => (await toolRows()).filter((r) => Number(r.is_error) === 0);

// ── nhà cung cấp giả ────────────────────────────────────────────────────────────────────────────────────────────────────────
const planetsOut = {
  statusCode: 200,
  output: [
    { planet: { en: "Sun" }, fullDegree: 342.417, normDegree: 12.417, isRetro: "False", zodiac_sign: { number: 12, name: { en: "Pisces" } } },
    { planet: { en: "Moon" }, fullDegree: 102.5, normDegree: 12.5, isRetro: "True", zodiac_sign: { number: 4, name: { en: "Cancer" } } },
  ],
};
const housesOut = { statusCode: 200, output: { Houses: [{ House: 1, degree: 52.47, normDegree: 22.47, zodiac_sign: { number: 2, name: { en: "Taurus" } } }] } };
const aspectsOut = { statusCode: 200, output: [{ planet_1: { en: "Sun" }, planet_2: { en: "Moon" }, aspect: { en: "Trine" } }] };
const faa2Handler = (c: Call): Response => {
  if (c.url.endsWith("/western/planets")) return Response.json(planetsOut);
  if (c.url.endsWith("/western/houses")) return Response.json(housesOut);
  if (c.url.endsWith("/western/aspects")) return Response.json(aspectsOut);
  if (c.url.endsWith("/geo-details")) return Response.json([{ location_name: "Hanoi", latitude: 21.03, longitude: 105.85, timezone: "Asia/Bangkok", timezone_offset: 7, country: "Vietnam" }, { location_name: "Hanoi 2" }, { location_name: "Hanoi 3" }]);
  return new Response("{}", { status: 404 });
};
const faaNatalOut = {
  subject: { name: "X", tz_str: "Asia/Ho_Chi_Minh", lat: 21.03, lng: 105.85 },
  planets: [{ name: "Sun", sign: "Pisces", abs_pos: 342.4, pos: 12.4, house: 11, retrograde: false, speed: 1.0 }],
  houses: [{ house: 1, sign: "Taurus", cusp: 52.4 }],
  angles: { asc: 52.4 },
  angles_details: { asc: { sign: "Taurus", abs_pos: 52.4, house: 1 } },
  aspects: [{ p1: "Sun", p2: "Moon", type: "Trine", orb: 0.1, deg: 120 }],
};
const faaHandler = (c: Call): Response => {
  if (c.url.includes("/api/v1/natal/calculate")) return Response.json(faaNatalOut);
  if (c.url.includes("/api/v1/transits/calculate")) return Response.json({ mode: "daily", transit_date: "2026-10-13", transit_planets: [{ name: "Sun", sign: "Libra", abs_pos: 200.1, pos: 20.1 }], natal_planets: [], aspects: [] });
  if (c.url.includes("/api/v2/geo/search")) return Response.json({ results: [{ name: "Hà Nội", country: "Vietnam", country_code: "VN", lat: 21.03, lng: 105.85, timezone: "Asia/Bangkok", population: 8000000 }] });
  if (c.url.includes("/api/v1/moon/phase")) return Response.json({ phase_name: "Waxing Gibbous", illumination: 0.82 });
  if (c.url.includes("/api/v1/moon/month")) return Response.json({ days: [{ date: "2026-10-01", phase: "Full" }] });
  return new Response("{}", { status: 404 });
};
const both = (c: Call): Response | Promise<Response> => (c.url.startsWith("https://json.freeastrologyapi.com") ? faa2Handler(c) : faaHandler(c));

before(async () => {
  ctx = await bootWpTest({ LLM_PROVIDER: "openai-compatible", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_API_KEY: "sk-or-v1-secret-platform-key-0001", LLM_MODEL: "cell/default-model" });
  gw = await import("../../gateway.js");
  common = await import("../common.js");
  store = await import("../../../brain-core/entitlement/store.js");
  schema = await import("../../../brain-core/entitlement/schema.js");
  settings = await import("../../../config/settings-cache.js");
  media = await import("../../../config/runtime-platform-media-settings.js");
  db = await import("../../../db/index.js");
  cfg = await import("./config.js");
  cache = await import("./geo-cache.js");
  http = await import("./http.js");
  norm = await import("./normalize.js");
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
  http.setAstroHttpForTest(undefined);
  await ctx.close();
});
beforeEach(async () => {
  calls.length = 0;
  sleeps.length = 0;
  handler = both;
  gw.resetGatewayState();
  http.resetAstroHttpState();
  http.setAstroHttpForTest({ sleep: async (ms) => void sleeps.push(ms) });
  cache.resetAstroCache();
  cache.setAstroCacheClockForTest(undefined);
  await settings.deleteSetting("llm_gateway_tenant_concurrency");
  await settings.deleteSetting(cfg.ASTRO_PROVIDERS_KEY);
  await media.clearPlatformAstroKeys();
  await snapshot(KEY);
  baseSeq = Number((await db.getDb().get<Json>("SELECT COALESCE(MAX(seq), 0) AS m FROM token_ledger WHERE tenant_id = ?", [KEY]))?.m ?? 0);
});

const withKeys = (faa2: string | null = FAA2_KEY, faa: string | null = FAA_KEY) => media.updatePlatformAstroKeys({ faa2ApiKey: faa2 ?? "", faaApiKey: faa ?? "" });
const natalA = (extra: Json = {}) => ({ datetime_utc: "2000-01-01T05:00:00Z", lat: 21.03, lon: 105.85, tz: "Asia/Ho_Chi_Minh", house_system: "placidus", ...extra });

describe("auth + tenant + capabilities", () => {
  it("mọi route astrology: không Bearer ⇒ 401; thiếu X-BizCity-Key-Id ⇒ 401", async () => {
    const paths = ["natal", "transit", "western/natal", "western/transits", "utilities/geo-search", "utilities/moon-phase", "utilities/moon-month"];
    for (const p of paths) {
      assert.equal((await ctx.app.request(`/wp/llm/v1/astrology/${p}`, { method: "POST", body: "{}" })).status, 401, p);
      const h = hdr(KEY) as Record<string, string>;
      delete h["x-bizcity-key-id"];
      assert.equal((await ctx.app.request(`/wp/llm/v1/astrology/${p}`, { method: "POST", headers: h, body: "{}" })).status, 401, p);
    }
    for (const p of ["utilities/geo-search", "utilities/moon-phase", "utilities/moon-month"]) assert.equal((await ctx.app.request(`/wp/llm/v1/astrology/${p}`)).status, 401, p);
  });

  it("capabilities: thêm areas.astrology / ready.astrology / ops.astrology (cộng thêm, khoá cũ giữ nguyên); sẵn sàng = có khoá VÀ đang bật; khớp fixture r4; không lộ khoá", async () => {
    const read = async () => {
      const r = await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } });
      const text = await r.text();
      assert.ok(!text.includes(FAA2_KEY) && !text.includes(FAA_KEY) && !text.includes("freeastrologyapi"));
      return JSON.parse(text) as Json;
    };
    let b = await read();
    const f = fx("cell-llm.capabilities.r4").response.body as Json;
    assert.equal(b.areas.astrology, true);
    assert.equal(b.ready.astrology, false);
    // [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — danh sách R4a là TIỀN TỐ của danh sách đầy đủ (r4b); bộ tool cuối có astro_compat
    const f4b = fx("cell-llm.capabilities.r4b").response.body as Json;
    assert.deepEqual(b.ops.astrology.slice(0, f.ops.astrology.length), f.ops.astrology);
    assert.deepEqual(b.ops.astrology, f4b.ops.astrology);
    assert.deepEqual(b.astrology_tools, f4b.astrology_tools);
    assert.ok(Array.isArray(b.ops.search) && Array.isArray(b.ops.video), "ops của R3 giữ nguyên");
    assert.equal(b.areas.chat, true);
    await withKeys(null, FAA_KEY);
    assert.equal((await read()).ready.astrology, true, "một khoá là đủ");
    await cfg.setAstroProviderConfig({ enabled: { faa2: true, faa: false } });
    assert.equal((await read()).ready.astrology, false, "chỉ khoá FAA nhưng FAA bị tắt ⇒ chưa sẵn sàng");
    await cfg.setAstroProviderConfig({ enabled: { faa2: true, faa: true } });
    await withKeys();
    assert.equal((await read()).ready.astrology, true);
  });
});

describe("natal (chuỗi faa2 → faa)", () => {
  it("chưa có khoá ⇒ 503 astro_not_ready, không gọi nhà cung cấp, không hàng sổ", async () => {
    const r = await post("natal", natalA());
    assert.equal(r.status, 503);
    const b = await j(r);
    assert.equal(b.error.code, "astro_not_ready");
    assert.ok(b.error.hint.includes("platform_astro_faa2_api_key"));
    assert.equal(calls.length, 0);
    assert.equal((await toolRows()).length, 0);
  });

  it("đường vui FAA2: 3 lời gọi tuần tự (giờ ĐỊA PHƯƠNG + offset float, house_system CHỈ trong config), envelope Hub, MỘT hàng sổ astro_chart 3 call, danh tính cổng, event Hub", async () => {
    await withKeys();
    const r = await post("natal", natalA(), { "x-bizcity-caller": "bizcoach_pro", "idempotency-key": "n-1", "x-bizcity-client-site": "tenant.example" });
    assert.equal(r.status, 200);
    const b = await j(r);
    assert.deepEqual(calls.map((c) => c.url), ["https://json.freeastrologyapi.com/western/planets", "https://json.freeastrologyapi.com/western/houses", "https://json.freeastrologyapi.com/western/aspects"]);
    for (const c of calls) {
      assert.equal(c.method, "POST");
      assert.equal(c.headers.get("x-api-key"), FAA2_KEY);
      assert.deepEqual([c.body.year, c.body.month, c.body.date, c.body.hours, c.body.minutes, c.body.seconds, c.body.latitude, c.body.longitude, c.body.timezone], [2000, 1, 1, 12, 0, 0, 21.03, 105.85, 7]);
      assert.deepEqual(c.body.config, { observation_point: "topocentric", ayanamsha: "tropical", language: "en", house_system: "Placidus" });
      assert.equal(c.body.house_system, undefined, "house_system top-level làm FAA2 trả 400");
    }
    assert.equal(b.success, true);
    assert.equal(b.provider, "faa2_western");
    assert.deepEqual([b.system, b.schema_version, b.fallback_used, b.fallback_chain], ["western", "1.0", false, ["faa2_western"]]);
    assert.deepEqual(b.input, { datetime_utc: "2000-01-01T05:00:00Z", lat: 21.03, lon: 105.85, tz: "Asia/Ho_Chi_Minh", house_system: "placidus", tz_offset: 7 });
    assert.equal(b.planets[0].key, "sun");
    assert.equal(b.planets[0].sign_key, "pisces");
    assert.equal(b.planets[0].sign_vi, "Song Ngư");
    assert.equal(b.planets[0].retrograde, false);
    assert.equal(b.planets[1].retrograde, true, "isRetro là chuỗi 'True'");
    assert.equal(b.planets[0].degree_dms, "12° 25'");
    assert.equal(b.planets[0].source_provider, "faa2");
    assert.equal(b.houses[0].cusp_degree, 52.47);
    assert.equal(b.aspects[0].aspect_key, "trine");
    assert.equal(b.aspects[0].orb, 0.083);
    assert.equal(b.aspects[0].is_major, true);
    assert.equal(b.big3.sun.sign_key, "pisces");
    assert.equal(b.big3.ascendant, null);
    assert.equal(typeof b.latency_ms, "number");
    const f = fx("cell-llm.astrology").natal.response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    assert.deepEqual(Object.keys(b.x_bizcity).sort(), Object.keys(f.x_bizcity).sort());
    const t = await toolRows();
    assert.equal(t.length, 1);
    assert.deepEqual([t[0]!.tool, t[0]!.tool_kind, Number(t[0]!.units_e4), t[0]!.platform, t[0]!.account_id, t[0]!.actor_role, t[0]!.surface], ["astro_chart", "builtin", 10000, "gateway", `web-${KEY}`, "system", "gateway:bizcoach_pro"]); // [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — 1 đơn vị / op (natal FAA2 = 3 lời gọi nhưng MỘT bản đồ)
    assert.equal(b.x_bizcity.ledger_seq, Number(t[0]!.seq));
    assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 });
    assert.equal(b.x_bizcity.provider_calls, 3, "số lời gọi nhà cung cấp chỉ để thông tin");
    assert.deepEqual([b.x_bizcity.tool, b.x_bizcity.provider, b.x_bizcity.op, b.x_bizcity.cache_hit], ["astro_chart", "faa2_western", "astrology.natal", false]);
    assert.deepEqual(b.x_bizcity.billed_usage, { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
    await settle();
    const ev = (await outboxRows()).find((x) => x.event === "tool_usage" && x.payload.tool === "astro_chart");
    assert.ok(ev);
    assert.deepEqual([ev!.payload.unit, ev!.payload.units, ev!.payload.provider, ev!.payload.provider_cost_usd, ev!.payload.tool_kind], ["call", 1, "faa2_western", null, "builtin"]);
  });

  it("houses / aspects lỗi KHÔNG chí tử: vẫn 200 với mảng rỗng, 1 đơn vị (provider_calls = số lời gọi THÀNH CÔNG = 1)", async () => {
    await withKeys();
    handler = (c) => (c.url.endsWith("/western/planets") ? Response.json(planetsOut) : new Response("{}", { status: 500 }));
    const b = await j(await post("natal", natalA()));
    assert.deepEqual([b.houses, b.aspects], [[], []]);
    assert.equal(b.planets.length, 2);
    assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 });
    assert.equal((await okToolRows()).length, 1);
  });

  it("dạng đầu vào bizcoach (year…minute + lng + tz_str) dùng giờ địa phương nguyên văn, offset 5.5 cho Ấn Độ; lịch sử DST (New York 1990-07 ⇒ -4)", async () => {
    await withKeys();
    await post("natal", { year: 1990, month: 5, day: 17, hour: 8, minute: 30, lat: 28.61, lng: 77.2, tz_str: "Asia/Kolkata", name: "Ấn" });
    assert.deepEqual([calls[0]!.body.hours, calls[0]!.body.minutes, calls[0]!.body.timezone, calls[0]!.body.longitude], [8, 30, 5.5, 77.2]);
    calls.length = 0;
    await post("natal", { year: 1990, month: 7, day: 1, hour: 12, minute: 0, lat: 40.7, lng: -74, tz_str: "America/New_York" });
    assert.deepEqual([calls[0]!.body.hours, calls[0]!.body.timezone], [12, -4]);
    calls.length = 0;
    await post("natal", { date: "2001-02-03", time: "04:05", timezone: "+07:00", latitude: 10, longitude: 106 });
    assert.deepEqual([calls[0]!.body.year, calls[0]!.body.hours, calls[0]!.body.minutes, calls[0]!.body.timezone], [2001, 4, 5, 7], "dạng mu-plugin: giờ địa phương");
  });

  it("FAA2 lỗi ⇒ dự phòng sang FAA (x-api-key, payload local + tz_str + lng), chuỗi + fallback_used, chỉ tính lời gọi FAA thành công (1 call), nhà cung cấp trên hàng sổ = faa_western", async () => {
    await withKeys();
    handler = (c) => (c.url.startsWith("https://json.freeastrologyapi.com") ? new Response('{"message":"boom"}', { status: 500 }) : faaHandler(c));
    const r = await post("natal", natalA({ name: "An", city: "Hanoi" }));
    assert.equal(r.status, 200);
    const b = await j(r);
    assert.equal(calls.length, 2, "FAA2 một lần thử, không retry");
    const faa = calls[1]!;
    assert.equal(faa.url, "https://api.freeastroapi.com/api/v1/natal/calculate");
    assert.equal(faa.headers.get("x-api-key"), FAA_KEY);
    assert.deepEqual([faa.body.name, faa.body.year, faa.body.month, faa.body.day, faa.body.hour, faa.body.minute, faa.body.lat, faa.body.lng, faa.body.tz_str, faa.body.house_system, faa.body.zodiac_type, faa.body.time_known, faa.body.city], ["An", 2000, 1, 1, 12, 0, 21.03, 105.85, "Asia/Ho_Chi_Minh", "placidus", "tropical", true, "Hanoi"]);
    assert.deepEqual([b.provider, b.fallback_chain, b.fallback_used, b.schema_version, b.system], ["faa_western", ["faa2_western", "faa_western"], true, "1.0", "western"]);
    assert.equal(b.raw_provider, "faa_western");
    assert.equal(b.planets[0].house, 11);
    assert.equal(b.houses[0].cusp_degree, 52.4);
    assert.equal(b.angles.asc.sign_key, "taurus");
    assert.equal(b.aspects[0].type_key, "trine");
    assert.equal(b.big3.sun.sign_key, "pisces");
    assert.equal(typeof b.raw_hash, "string");
    assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 });
    assert.equal(b.x_bizcity.provider, "faa_western");
    const t = await okToolRows();
    assert.equal(t.length, 1);
    assert.equal(Number(t[0]!.units_e4), 10000);
    assert.equal(t[0]!.provider, "faa_western");
  });

  it("tất cả nhà cung cấp lỗi ⇒ lỗi của họ thử CUỐI (502) + hint liệt kê; KHÔNG tính tiền, chỉ MỘT hàng lỗi units 0; thử lại cùng Idempotency-Key vẫn tính được", async () => {
    await withKeys();
    handler = () => new Response('{"message":"upstream boom"}', { status: 500 });
    let r = await post("natal", natalA(), { "idempotency-key": "n-2" });
    assert.equal(r.status, 502);
    const eb = await j(r);
    assert.equal(eb.error.code, "provider_error");
    assert.ok(eb.error.hint.startsWith("tried: faa2_western:provider_error, faa_western:provider_error"));
    assert.ok(!JSON.stringify(eb).includes(FAA2_KEY) && !JSON.stringify(eb).includes(FAA_KEY));
    assert.equal((await okToolRows()).length, 0);
    const rows = await toolRows();
    assert.equal(rows.length, 1);
    assert.deepEqual([Number(rows[0]!.units_e4), Number(rows[0]!.is_error)], [0, 1]);
    handler = both;
    r = await post("natal", natalA(), { "idempotency-key": "n-2" });
    assert.equal(r.status, 200);
    assert.equal((await okToolRows()).length, 1);
  });

  it("ánh xạ lỗi: 429 ⇒ 429 provider_busy + Retry-After; 401 ⇒ 503 provider_not_ready; FAA2 tắt + FAA 400 ⇒ 502", async () => {
    await withKeys(FAA2_KEY, null);
    handler = () => new Response("{}", { status: 429, headers: { "retry-after": "17" } });
    let r = await post("natal", natalA());
    assert.equal(r.status, 429);
    const e429 = (await j(r.clone())).error;
    assert.deepEqual([e429.code, e429.retry_after_s, r.headers.get("retry-after")], ["provider_busy", 17, "17"]);
    handler = () => new Response("{}", { status: 401 });
    r = await post("natal", natalA());
    assert.equal(r.status, 503);
    assert.equal((await j(r)).error.code, "provider_not_ready");
    await withKeys(null, FAA_KEY);
    await cfg.setAstroProviderConfig({ enabled: { faa2: false, faa: true } });
    handler = () => new Response('{"message":"bad"}', { status: 400 });
    calls.length = 0;
    r = await post("natal", natalA());
    assert.equal(r.status, 502);
    assert.equal(calls.length, 1, "400 không retry");
  });

  it("422 invalid_request + hint: thiếu lat, lat ngoài khoảng, thiếu ngày giờ, ngày không tồn tại, datetime_utc sai, body không phải object; validate TRƯỚC ngân sách", async () => {
    await withKeys();
    const bad: [Json | string, string][] = [
      [{ datetime_utc: "2000-01-01T05:00:00Z", lon: 1 }, "missing_lat"],
      [natalA({ lat: 91 }), "lat_out_of_range"],
      [natalA({ lon: -181 }), "lon_out_of_range"],
      [{ lat: 1, lon: 1 }, "missing_datetime"],
      [{ year: 2001, month: 2, day: 30, lat: 1, lon: 1 }, "invalid_date"],
      [natalA({ datetime_utc: "not a date" }), "invalid_datetime_utc"],
      ["[]", ""],
    ];
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } });
    for (const [body, hint] of bad) {
      const r = await post("natal", body);
      assert.equal(r.status, 422, JSON.stringify(body));
      const e = (await j(r)).error;
      assert.equal(e.code, "invalid_request");
      if (hint) assert.equal(e.hint, hint);
    }
    assert.equal(calls.length, 0);
  });

  it("402 budget_exhausted TRƯỚC khi gọi nhà cung cấp; trần đồng thời mỗi tenant ⇒ 429 cell_busy", async () => {
    await withKeys();
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } });
    const r = await post("natal", natalA());
    assert.equal(r.status, 402);
    assert.equal((await j(r)).error.code, "budget_exhausted");
    assert.equal(calls.length, 0);
    await snapshot(KEY);
    await settings.writeSetting("llm_gateway_tenant_concurrency", "1");
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    handler = async (c) => (await gate, both(c));
    const first = post("natal", natalA());
    await new Promise((res) => setTimeout(res, 40));
    const second = await post("natal", natalA({ lat: 1 }));
    assert.equal(second.status, 429);
    assert.equal((await j(second)).error.code, "cell_busy");
    release();
    assert.equal((await first).status, 200);
  });

  it("idempotency: lần hai cùng khoá trả đúng kết quả đầu, không gọi nhà cung cấp, không hàng sổ thứ hai; khoá của op khác không trả nhầm", async () => {
    await withKeys();
    const a = await j(await post("natal", natalA(), { "idempotency-key": "n-3" }));
    const n = calls.length;
    const b = await j(await post("natal", natalA(), { "idempotency-key": "n-3" }));
    assert.deepEqual(b, a);
    assert.equal(calls.length, n);
    assert.equal((await toolRows()).length, 1);
    const t = await j(await post("transit", { transit_date: "2026-10-13" }, { "idempotency-key": "n-3" }));
    assert.equal(t.kind, "transit_snapshot", "cùng khoá, op khác ⇒ chạy thật");
  });

  it("ưu tiên tường minh X-BizCity-Astro-Provider: faa_western thử trước; `auto` / nhà cung cấp cũ bị bỏ qua; thứ tự cấu hình đảo được", async () => {
    await withKeys();
    let b = await j(await post("natal", natalA(), { "x-bizcity-astro-provider": "faa_western" }));
    assert.deepEqual([b.provider, b.fallback_chain], ["faa_western", ["faa_western"]]);
    calls.length = 0;
    b = await j(await post("natal", natalA({ provider: "freeastrology" })));
    assert.equal(b.provider, "faa2_western", "nhà cung cấp cũ (deprecating) không port ⇒ coi như auto");
    await cfg.setAstroProviderConfig({ order: ["faa", "faa2"] });
    b = await j(await post("natal", natalA()));
    assert.equal(b.provider, "faa_western");
  });
});

describe("transit", () => {
  it("dạng router (natal{} + transit_datetime_utc): FAA2 ảnh chụp geocentric 12:00 UTC ngày chuyển vận, envelope kind transit_snapshot + planets_raw, astro_transit 1 call", async () => {
    await withKeys();
    const r = await post("transit", { natal: { datetime_utc: "2000-01-01T05:00:00Z", lat: 21.03, lon: 105.85 }, transit_datetime_utc: "2026-10-13T08:00:00Z" }, { "x-bizcity-caller": "bizcoach_pro" });
    assert.equal(r.status, 200);
    const b = await j(r);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, "https://json.freeastrologyapi.com/western/planets");
    assert.deepEqual([calls[0]!.body.year, calls[0]!.body.month, calls[0]!.body.date, calls[0]!.body.hours, calls[0]!.body.latitude, calls[0]!.body.longitude, calls[0]!.body.timezone], [2026, 10, 13, 12, 0, 0, 0]);
    assert.deepEqual(calls[0]!.body.config, { observation_point: "geocentric", ayanamsha: "tropical", language: "en" });
    assert.deepEqual([b.success, b.kind, b.transit_date, b.provider, b.fallback_chain, b.schema_version], [true, "transit_snapshot", "2026-10-13", "faa2_western", ["faa2_western"], "1.0"]);
    assert.equal(b.planets.length, 2);
    assert.equal(b.planets_raw.length, 2);
    const f = fx("cell-llm.astrology").transit.response.body as Json;
    assert.deepEqual(Object.keys(b).sort(), Object.keys(f).sort());
    const t = await toolRows();
    assert.deepEqual([t.length, t[0]!.tool, Number(t[0]!.units_e4), t[0]!.surface], [1, "astro_transit", 10000, "gateway:bizcoach_pro"]);
    assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 });
  });

  it("dạng mu-plugin (date + time + timezone) đổi sang ngày UTC; không có gì ⇒ hôm nay UTC; ngày sai ⇒ 422", async () => {
    await withKeys();
    let b = await j(await post("transit", { date: "2026-10-13", time: "01:30", timezone: "Asia/Ho_Chi_Minh" }));
    assert.equal(b.transit_date, "2026-10-12");
    b = await j(await post("transit", {}));
    assert.equal(b.transit_date, new Date().toISOString().slice(0, 10));
    const r = await post("transit", { transit_date: "xx" });
    assert.equal(r.status, 422);
    assert.equal((await j(r)).error.hint, "invalid_transit_date");
  });

  it("FAA2 lỗi + có dữ liệu sinh ⇒ dự phòng FAA /transits/calculate (natal + transit_date + current_*); không có dữ liệu sinh ⇒ FAA bị bỏ qua (chỉ FAA2 được thử)", async () => {
    await withKeys();
    handler = (c) => (c.url.startsWith("https://json.freeastrologyapi.com") ? new Response("{}", { status: 500 }) : faaHandler(c));
    const ok = await post("transit", { natal: { year: 2000, month: 1, day: 1, hour: 12, lat: 21, lng: 105, tz_str: "Asia/Ho_Chi_Minh" }, transit_date: "2026-10-13T12:00", current_city: "Hanoi" });
    assert.equal(ok.status, 200);
    const b = await j(ok);
    const faa = calls.find((c) => c.url.includes("/api/v1/transits/calculate"))!;
    assert.equal(faa.body.transit_date, "2026-10-13T12:00");
    assert.equal(faa.body.natal.year, 2000);
    assert.equal(faa.body.natal.lng, 105);
    assert.equal(faa.body.current_city, "Hanoi");
    assert.equal(b.provider, "faa_western");
    assert.equal(b.kind, "transits");
    assert.equal(b.transits[0].sign_key, "libra");
    assert.deepEqual(b.fallback_chain, ["faa2_western", "faa_western"]);
    calls.length = 0;
    const no = await post("transit", { transit_date: "2026-10-13" });
    assert.equal(no.status, 502);
    assert.ok((await j(no)).error.hint.startsWith("tried: faa2_western:provider_error"));
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.freeastroapi.com")).length, 0);
  });
});

describe("route ép một nhà cung cấp (bizcoach /western/natal · /western/transits)", () => {
  it("western/natal: CHỈ FAA2, không dự phòng khi lỗi, schema_version giữ 2.0, chuỗi [faa2_western]; nhận lng / tz_str / time_known", async () => {
    await withKeys();
    const b = await j(await post("western/natal", { year: 1995, month: 3, day: 4, hour: 22, minute: 15, lat: 21, lng: 105, tz_str: "Asia/Ho_Chi_Minh", name: "Bình", include_features: ["asc"] }));
    assert.deepEqual([b.provider, b.fallback_chain, b.fallback_used, b.schema_version], ["faa2_western", ["faa2_western"], false, "2.0"]);
    assert.deepEqual([calls[0]!.body.hours, calls[0]!.body.timezone], [22, 7]);
    calls.length = 0;
    handler = () => new Response("{}", { status: 500 });
    const r = await post("western/natal", { year: 1995, month: 3, day: 4, lat: 21, lng: 105 });
    assert.equal(r.status, 502);
    assert.equal(calls.filter((c) => c.url.startsWith("https://api.freeastroapi.com")).length, 0, "không rơi sang FAA");
  });

  it("western/transits: FAA2 ảnh chụp theo transit_date (ISO có giờ lấy phần ngày), không cần lat/lon; thiếu khoá FAA2 ⇒ 503 dù có khoá FAA", async () => {
    await withKeys();
    const b = await j(await post("western/transits", { natal: { year: 1990, month: 1, day: 1 }, transit_date: "2026-10-13T12:00", tz_str: "Asia/Ho_Chi_Minh" }));
    assert.deepEqual([b.kind, b.transit_date, b.fallback_chain], ["transit_snapshot", "2026-10-13", ["faa2_western"]]);
    await withKeys(null, FAA_KEY);
    await media.clearPlatformAstroKeys();
    await withKeys(null, FAA_KEY);
    const r = await post("western/transits", { transit_date: "2026-10-13" });
    assert.equal(r.status, 503);
    assert.equal((await j(r)).error.code, "astro_not_ready");
  });
});

describe("FAA: retry · mạch ngắt (api.freeastroapi.com)", () => {
  it("503 hai lần rồi 200 ⇒ 3 lần gọi, backoff ngủ 2 lần (≤ 5 s), CHỈ 1 đơn vị (retry thất bại không tính)", async () => {
    await withKeys(null, FAA_KEY);
    let n = 0;
    handler = () => (++n <= 2 ? new Response("{}", { status: 503 }) : Response.json(faaNatalOut));
    const r = await post("natal", natalA());
    assert.equal(r.status, 200);
    assert.equal(calls.length, 3);
    assert.equal(sleeps.length, 2);
    assert.ok(sleeps.every((ms) => ms >= 0 && ms <= 5000));
    assert.deepEqual((await j(r)).x_bizcity.units, { unit: "call", units: 1 });
  });

  it("Retry-After được tôn trọng (trần 5 s); 4 lần 503 ⇒ 502; lỗi mạng cũng retry", async () => {
    await withKeys(null, FAA_KEY);
    handler = () => new Response("{}", { status: 429, headers: { "retry-after": "2" } });
    let r = await post("natal", natalA());
    assert.equal(r.status, 429);
    assert.equal(calls.length, 4);
    assert.deepEqual(sleeps, [2000, 2000, 2000]);
    calls.length = 0;
    handler = () => {
      throw new TypeError("fetch failed");
    };
    r = await post("natal", natalA());
    assert.equal(r.status, 502);
    assert.equal(calls.length, 4);
  });

  it("3 lần abuse_penalty_active liên tiếp ⇒ mạch ngắt mở 60 s: lời gọi sau KHÔNG ra mạng, trả 429 provider_busy; sau 60 s đóng lại", async () => {
    await withKeys(null, FAA_KEY);
    let nowMs = 1_000_000;
    http.setAstroHttpForTest({ sleep: async () => {}, now: () => nowMs });
    handler = () => new Response('{"error":{"code":"abuse_penalty_active"}}', { status: 429 });
    let r = await post("natal", natalA());
    assert.equal(r.status, 429);
    assert.equal(calls.length, 3);
    assert.equal(http.astroBreakerOpen(), true);
    calls.length = 0;
    r = await post("natal", natalA({ lat: 2 }));
    assert.equal(r.status, 429);
    assert.equal(calls.length, 0);
    nowMs += 61_000;
    handler = () => Response.json(faaNatalOut);
    r = await post("natal", natalA({ lat: 3 }));
    assert.equal(r.status, 200);
  });
});

describe("utilities: geo-search · moon-phase · moon-month", () => {
  it("geo qua FAA (GET query): yêu cầu đúng, kết quả chuẩn hóa; lần hai KHÔNG ra mạng, cache_hit, 0 đơn vị, không hàng sổ mới; limit khác ⇒ không dùng đệm", async () => {
    await withKeys();
    const r = await get("utilities/geo-search?q=H%C3%A0%20N%E1%BB%99i&limit=5&country=vn", { "x-bizcity-caller": "bizcoach_pro" });
    assert.equal(r.status, 200);
    const b = await j(r);
    const u = new URL(calls[0]!.url);
    assert.deepEqual([u.origin + u.pathname, u.searchParams.get("q"), u.searchParams.get("limit"), u.searchParams.get("country"), calls[0]!.headers.get("x-api-key"), calls[0]!.method], ["https://api.freeastroapi.com/api/v2/geo/search", "Hà Nội", "5", "VN", FAA_KEY, "GET"]);
    assert.deepEqual([b.success, b.provider, b.system, b.kind, b.query, b.cache_hit], [true, "faa_utilities", "utilities", "geo_search", "Hà Nội", false]);
    assert.deepEqual(b.results[0], { name: "Hà Nội", country: "Vietnam", country_iso: "VN", state: "", district: "", lat: 21.03, lng: 105.85, timezone: "Asia/Bangkok", population: 8000000 });
    assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 });
    assert.equal(b.x_bizcity.tool, "astro_geo");
    const t = await toolRows();
    assert.deepEqual([t.length, t[0]!.tool, Number(t[0]!.units_e4)], [1, "astro_geo", 10000]);
    const b2 = await j(await get("utilities/geo-search?q=H%C3%A0%20N%E1%BB%99i&limit=5&country=vn"));
    assert.equal(calls.length, 1, "trúng đệm: không gọi nhà cung cấp");
    assert.equal(b2.cache_hit, true);
    assert.deepEqual([b2.x_bizcity.units, b2.x_bizcity.ledger_seq, b2.x_bizcity.cache_hit], [{ unit: "call", units: 0 }, null, true]);
    assert.equal((await toolRows()).length, 1, "trúng đệm không ghi sổ");
    await get("utilities/geo-search?q=H%C3%A0%20N%E1%BB%99i&limit=6&country=vn");
    assert.equal(calls.length, 2);
  });

  it("chỉ có khoá FAA2 ⇒ geo rơi về POST /geo-details với tên ASCII (Hà Nội → Ha Noi), cắt theo limit; POST body cũng được", async () => {
    await withKeys(FAA2_KEY, null);
    const b = await j(await post("utilities/geo-search", { q: "Hà Nội", limit: 2 }));
    assert.equal(calls[0]!.url, "https://json.freeastrologyapi.com/geo-details");
    assert.equal(calls[0]!.method, "POST");
    assert.deepEqual(calls[0]!.body, { location: "Ha Noi" });
    assert.deepEqual([b.provider, b.q_api, b.results.length, b.query], ["faa2_western", "Ha Noi", 2, "Hà Nội"]);
    assert.equal((await toolRows())[0]!.provider, "faa2_western");
  });

  it("thiếu q ⇒ 422 missing_q; không khoá nào ⇒ 503 astro_not_ready; bản đồ sao KHÔNG bị đệm (hai lần natal = hai lần gọi)", async () => {
    await withKeys();
    const r = await get("utilities/geo-search");
    assert.deepEqual([r.status, (await j(r)).error.hint], [422, "missing_q"]);
    await withKeys(FAA2_KEY, FAA_KEY);
    await post("natal", natalA());
    const n = calls.length;
    await post("natal", natalA());
    assert.equal(calls.length, n * 2);
    await media.clearPlatformAstroKeys();
    const nr = await get("utilities/geo-search?q=abc");
    assert.deepEqual([nr.status, (await j(nr)).error.code], [503, "astro_not_ready"]);
  });

  it("moon-phase: chỉ khóa trong danh sách trắng chuyển sang FAA (lng→lon, boolean→1/0); đệm 10 phút; moon-month bỏ `tz` (chỉ tz_str), month ngoài 1..12 ⇒ 422", async () => {
    await withKeys();
    let now = 5_000_000;
    cache.setAstroCacheClockForTest(() => now);
    const r = await get("utilities/moon-phase?include_zodiac=true&tz_str=Asia%2FHo_Chi_Minh&junk=1&lng=105");
    assert.equal(r.status, 200);
    const b = await j(r);
    const u = new URL(calls[0]!.url);
    assert.equal(u.pathname, "/api/v1/moon/phase");
    assert.deepEqual([u.searchParams.get("include_zodiac"), u.searchParams.get("tz_str"), u.searchParams.get("lon"), u.searchParams.get("junk")], ["true", "Asia/Ho_Chi_Minh", "105", null]);
    assert.deepEqual([b.kind, b.provider, b.raw.phase_name], ["moon_phase", "faa_utilities", "Waxing Gibbous"]);
    assert.equal(b.x_bizcity.tool, "astro_geo");
    await get("utilities/moon-phase?include_zodiac=true&tz_str=Asia%2FHo_Chi_Minh&junk=1&lng=105");
    assert.equal(calls.length, 1);
    now += 11 * 60_000;
    await get("utilities/moon-phase?include_zodiac=true&tz_str=Asia%2FHo_Chi_Minh&junk=1&lng=105");
    assert.equal(calls.length, 2, "hết 10 phút ⇒ gọi lại");
    const m = await j(await get("utilities/moon-month?year=2026&month=10&tz=Asia%2FHo_Chi_Minh"));
    const mu = new URL(calls[2]!.url);
    assert.deepEqual([mu.pathname, mu.searchParams.get("year"), mu.searchParams.get("month"), mu.searchParams.get("tz")], ["/api/v1/moon/month", "2026", "10", null]);
    assert.equal(m.kind, "moon_month");
    const bad = await get("utilities/moon-month?month=13");
    assert.deepEqual([bad.status, (await j(bad)).error.hint], [422, "month_out_of_range"]);
  });

  it("moon cần khoá FAA: chỉ có FAA2 ⇒ 503 astro_not_ready, không gọi nhà cung cấp", async () => {
    await withKeys(FAA2_KEY, null);
    const r = await get("utilities/moon-phase");
    assert.deepEqual([r.status, (await j(r)).error.code], [503, "astro_not_ready"]);
    assert.equal(calls.length, 0);
  });
});

describe("chuẩn hóa + tiện ích thuần", () => {
  it("zoneOffsetMinutes: IANA theo thời điểm, +07:00, UTC+5:30, số giờ float, tên lạ ⇒ UTC", () => {
    const ms = Date.UTC(2000, 0, 1, 12);
    assert.equal(norm.zoneOffsetMinutes("Asia/Ho_Chi_Minh", ms), 420);
    assert.equal(norm.zoneOffsetMinutes("Asia/Kolkata", ms), 330);
    assert.equal(norm.zoneOffsetMinutes("America/New_York", Date.UTC(1990, 6, 1)), -240);
    assert.equal(norm.zoneOffsetMinutes("America/New_York", Date.UTC(1990, 0, 1)), -300);
    assert.equal(norm.zoneOffsetMinutes("+07:00", ms), 420);
    assert.equal(norm.zoneOffsetMinutes("UTC+5:30", ms), 330);
    assert.equal(norm.zoneOffsetMinutes("-0330", ms), -210);
    assert.equal(norm.zoneOffsetMinutes(5.5, ms), 330);
    assert.equal(norm.zoneOffsetMinutes("Not/AZone", ms), 0);
  });

  it("parseBirth: UTC không múi giờ coi là UTC (không phải giờ máy); house_system map FAA2; 422 hint", () => {
    const b = norm.parseBirth({ datetime_utc: "2000-01-01 05:00:00", lat: 1, lon: 2, tz: "Asia/Ho_Chi_Minh" });
    assert.deepEqual([b.hour, b.offsetHours, b.datetimeUtc], [12, 7, "2000-01-01 05:00:00"]);
    assert.equal(norm.faa2HouseSystem("whole_sign"), "Whole Signs");
    assert.equal(norm.faa2HouseSystem(""), "Placidus");
    assert.equal(norm.faa2HouseSystem("Topocentric"), "Topocentric");
    assert.throws(() => norm.parseBirth({ year: 3500, month: 1, lat: 1, lon: 1 }), (e: Error & { extra?: { hint?: string } }) => e.extra?.hint === "year_out_of_range");
  });

  it("đệm LRU có hạn: tối đa 500, mục cũ nhất bị loại; kết quả trả về là bản sao", () => {
    for (let i = 0; i < cache.ASTRO_CACHE_MAX + 5; i++) cache.cachePut(`k${i}`, { i }, 1000);
    assert.equal(cache.astroCacheSize(), cache.ASTRO_CACHE_MAX);
    assert.equal(cache.cacheGet("k0"), null);
    const v = cache.cacheGet<{ i: number }>(`k${cache.ASTRO_CACHE_MAX + 4}`)!;
    v.i = -1;
    assert.equal(cache.cacheGet<{ i: number }>(`k${cache.ASTRO_CACHE_MAX + 4}`)!.i, cache.ASTRO_CACHE_MAX + 4);
  });

  it("cấu hình nhà cung cấp: mặc định = chuỗi Hub; JSON hỏng ⇒ mặc định; order thiếu họ ⇒ nối cuối; timeout kẹp", async () => {
    assert.deepEqual(cfg.getAstroProviderConfig(), { order: ["faa2", "faa"], enabled: { faa2: true, faa: true }, timeout_ms: 8000 });
    await settings.writeSetting(cfg.ASTRO_PROVIDERS_KEY, "{oops");
    assert.deepEqual(cfg.getAstroProviderConfig().order, ["faa2", "faa"]);
    await settings.writeSetting(cfg.ASTRO_PROVIDERS_KEY, JSON.stringify({ order: ["faa"], timeout_ms: 5 }));
    assert.deepEqual([cfg.getAstroProviderConfig().order, cfg.getAstroProviderConfig().timeout_ms], [["faa", "faa2"], 8000]);
  });

  it("không bao giờ lộ khoá: mọi thân lỗi / thành công, cấu hình đọc ra", async () => {
    await withKeys();
    handler = () => new Response(`{"message":"bad key ${FAA2_KEY} and ${FAA_KEY}"}`, { status: 500 });
    const r = await post("natal", natalA());
    const text = await r.text();
    assert.ok(!text.includes(FAA2_KEY) && !text.includes(FAA_KEY));
    assert.ok(!JSON.stringify(cfg.getAstroProviderConfig()).includes("secret"));
  });
});
