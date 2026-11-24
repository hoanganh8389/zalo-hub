/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:12 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: 16 route chiêm tinh còn lại (timeline · transit-range · chart-svg · synastry · composite · solar / lunar return · vedic/faa2/* · vedic/{calculate,dasha,gochar} ·
// chinese/bazi · match/ashtakoot-score) qua nhà cung cấp FreeAstrology GIẢ: dựng yêu cầu, chuẩn hóa, ép MỘT nhà cung cấp (không dự phòng), 1 ĐƠN VỊ / op cho MỌI op astro, trần lời gọi, ánh xạ lỗi, idempotency, 402 trước nhà cung cấp.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { s107Dir } from "../../../../contracts/checksum.js";
import { bootWpTest, CELL_SECRET, hdr, type WpTestContext } from "../../../wp-surface/wp-test-harness.js";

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
let gate: typeof import("./gateway.js");
let r4b: typeof import("./providers-r4b.js");
let seqT = 0;

const FAA2_KEY = "faa2-secret-key-0001-abcdefghijkl";
const FAA_KEY = "faa-secret-key-0002-abcdefghijklmn";
const FAA2 = "https://json.freeastrologyapi.com";
const FAA = "https://api.freeastroapi.com";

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
const j = async (r: Response): Promise<Json> => (await r.json()) as Json;

let baseSeq = 0;
const toolRows = () => db.getDb().all<Json>("SELECT * FROM token_ledger WHERE tenant_id = ? AND entry_kind = 'tool' AND seq > ? ORDER BY seq", [KEY, baseSeq]);
const okToolRows = async () => (await toolRows()).filter((r) => Number(r.is_error) === 0);

// ── nhà cung cấp giả: vị trí sinh từ MỐC UTC của yêu cầu (Mặt Trời 0.985647°/ngày, Mặt Trăng 13.1764°/ngày) ──────────────────────
const deg = (v: number): number => ((v % 360) + 360) % 360;
const instantOf = (b: Json): number => Date.UTC(b.year, b.month - 1, b.date, (b.hours ?? 0) - (b.timezone ?? 0), b.minutes ?? 0);
const planetRow = (name: string, d: number, retro = "False") => ({ planet: { en: name }, fullDegree: d, normDegree: d % 30, isRetro: retro, zodiac_sign: { number: Math.floor(d / 30) + 1, name: { en: "X" } } });
const skyAt = (b: Json) => {
  const days = instantOf(b) / 86_400_000;
  return [planetRow("Sun", deg(days * 0.985647)), planetRow("Moon", deg(days * 13.1764), "True"), planetRow("Venus", 200), planetRow("Mars", 50)];
};
const faa2Planets = (b: Json) => Response.json({ statusCode: 200, output: skyAt(b) });
const houses12 = Array.from({ length: 12 }, (_, i) => ({ House: i + 1, degree: i * 30 + 15, normDegree: 15, zodiac_sign: { number: i + 1, name: { en: "X" } } }));

const vedicNamed = { Ascendant: { fullDegree: 15, normDegree: 15, isRetro: "False", current_sign: 1 }, Sun: { fullDegree: 100.12, normDegree: 10.12, isRetro: "False", current_sign: 4 }, Moon: { fullDegree: 200.5, normDegree: 20.5, isRetro: "True", current_sign: 7 } };
const vedicExt = { Sun: { current_sign: 4, zodiac_sign_name: "Cancer", zodiac_sign_lord: "Moon", house_number: 10, nakshatra_name: "Pushya", nakshatra_pada: 2, nakshatra_number: 8, nakshatra_vimsottari_lord: "Saturn" } };
const kootam = (s: number, o: number) => ({ score: s, out_of: o, bride: "x", groom: "y" });

let faa2Override: ((c: Call) => Response | undefined) | null = null;
const faa2Handler = (c: Call): Response => {
  const o = faa2Override?.(c);
  if (o) return o;
  const p = c.url.slice(FAA2.length);
  if (p === "/western/planets") return faa2Planets(c.body);
  if (p === "/western/houses") return Response.json({ statusCode: 200, output: { Houses: houses12 } });
  if (p === "/western/aspects") return Response.json({ statusCode: 200, output: [] });
  if (p === "/western/natal-wheel-chart") return Response.json({ statusCode: 200, output: "https://s3.example/wheel-1.svg" });
  if (p === "/planets") return Response.json({ statusCode: 200, output: [{ "0": { name: "Sun", fullDegree: 100.12, normDegree: 10.12, isRetro: "False", current_sign: 4 } }, vedicNamed] });
  if (p === "/planets/extended") return Response.json({ statusCode: 200, output: vedicExt });
  if (p === "/navamsa-chart-info") return Response.json({ statusCode: 200, output: { "0": { name: "Sun", current_sign: 5, house_number: 3, isRetro: "False" } } });
  if (p === "/match-making/ashtakoot-score") {
    return Response.json({ statusCode: 200, output: { total_score: 27.5, out_of: 36, varna_kootam: kootam(1, 1), nadi_kootam: kootam(8, 8), rasi_kootam: kootam(7, 7) } });
  }
  return new Response("{}", { status: 404 });
};
const timelineOut = { meta: { mode: "month" }, input: { x: 1 }, transits: [{ transit_planet: "Saturn", natal_point: "Sun", aspect: "square" }, { transit_planet: "Jupiter", natal_point: "Moon", aspect: "trine" }] };
const faaHandler = (c: Call): Response => {
  const p = c.url.slice(FAA.length);
  if (p === "/api/v1/western/transits/timeline") return Response.json(timelineOut);
  if (p === "/api/v2/vedic/calculate") return Response.json({ chart: { planets: [{ name: "Sun", sign: "Cancer", longitude: 100.5, house: 10 }], houses: [], ascendant: { sign: "Aries", longitude: 5 } }, ayanamsha: "lahiri" });
  if (p === "/api/v2/vedic/dasha") return Response.json({ vimshottari: { current: { lord: "Venus" } } });
  if (p === "/api/v2/vedic/gochar") return Response.json({ transits: [{ planet: "Saturn" }] });
  if (p.startsWith("/api/v2/geo/search")) return Response.json({ results: [{ name: "Hà Nội", country_code: "VN", lat: 21.03, lng: 105.85 }] });
  if (p === "/api/v1/chinese/bazi") return Response.json({ pillars: [{ gan: "庚", zhi: "午" }, { gan: "辛", zhi: "巳" }, { gan: "甲", zhi: "子" }, { gan: "乙", zhi: "丑" }], day_master: { gan: "甲", element: "wood" }, metadata: { gender: "male" } });
  return new Response("{}", { status: 404 });
};
const both = (c: Call): Response | Promise<Response> => (c.url.startsWith(FAA2) ? faa2Handler(c) : faaHandler(c));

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
  gate = await import("./gateway.js");
  r4b = await import("./providers-r4b.js");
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
  faa2Override = null;
  gw.resetGatewayState();
  http.resetAstroHttpState();
  http.setAstroHttpForTest({ sleep: async (ms) => void sleeps.push(ms) });
  cache.resetAstroCache();
  await settings.deleteSetting("llm_gateway_tenant_concurrency");
  await settings.deleteSetting(cfg.ASTRO_PROVIDERS_KEY);
  await media.clearPlatformAstroKeys();
  await snapshot(KEY);
  baseSeq = Number((await db.getDb().get<Json>("SELECT COALESCE(MAX(seq), 0) AS m FROM token_ledger WHERE tenant_id = ?", [KEY]))?.m ?? 0);
});

const withKeys = (faa2: string | null = FAA2_KEY, faa: string | null = FAA_KEY) => media.updatePlatformAstroKeys({ faa2ApiKey: faa2 ?? "", faaApiKey: faa ?? "" });
const birth = (extra: Json = {}) => ({ year: 1990, month: 5, day: 17, hour: 8, minute: 30, lat: 21.03, lng: 105.85, tz_str: "Asia/Ho_Chi_Minh", name: "An", ...extra });
const subj = (extra: Json = {}) => ({ name: "An", dob: "1990-05-17", time: "08:30", lat: 21.03, lon: 105.85, tz: "Asia/Ho_Chi_Minh", ...extra });
const person = (extra: Json = {}) => ({ year: 1990, month: 5, date: 17, hours: 8, minutes: 30, seconds: 0, latitude: 21.03, longitude: 105.85, timezone: 7, ...extra });

/** Mọi route R4b với thân tối thiểu hợp lệ: [path, thân, tool, họ nhà cung cấp, số lời gọi nhà cung cấp] */
const TABLE: [string, Json, string, "faa2" | "faa", number][] = [
  ["western/transits/timeline", { natal: birth(), range_start: "2026-10-01", range_end: "2026-10-31" }, "astro_transit", "faa", 1],
  ["western/transit-range", { start_date: "2026-10-13", num_days: 2 }, "astro_transit", "faa2", 2],
  ["western/chart-svg", birth(), "astro_chart", "faa2", 1],
  ["western/synastry", { subject_a: subj(), subject_b: subj({ dob: "1992-08-20" }) }, "astro_compat", "faa2", 6],
  ["western/composite", { subject_a: subj(), subject_b: subj({ dob: "1992-08-20" }) }, "astro_compat", "faa2", 6],
  ["western/solar-return", { subject: subj(), target_year: 2026 }, "astro_chart", "faa2", 9],
  ["western/lunar-return", { subject: subj(), target_year: 2026, target_month: 10 }, "astro_chart", "faa2", 49],
  ["vedic/faa2/planets", birth(), "astro_chart", "faa2", 1],
  ["vedic/faa2/extended", birth(), "astro_chart", "faa2", 1],
  ["vedic/faa2/navamsa", birth(), "astro_chart", "faa2", 1],
  ["vedic/faa2/full", birth(), "astro_chart", "faa2", 3],
  ["vedic/calculate", birth(), "astro_chart", "faa", 1],
  ["vedic/dasha", birth(), "astro_chart", "faa", 1],
  ["vedic/gochar", birth({ transit_date: "2026-10-13" }), "astro_transit", "faa", 1],
  ["chinese/bazi", birth({ gender: "male" }), "astro_chart", "faa", 1],
  ["match/ashtakoot-score", { male: person(), female: person({ year: 1992 }) }, "astro_compat", "faa2", 1],
];

describe("auth + capabilities", () => {
  it("mọi route R4b: không Bearer ⇒ 401; thiếu X-BizCity-Key-Id ⇒ 401", async () => {
    for (const [p] of TABLE) {
      assert.equal((await ctx.app.request(`/wp/llm/v1/astrology/${p}`, { method: "POST", body: "{}" })).status, 401, p);
      const h = hdr(KEY) as Record<string, string>;
      delete h["x-bizcity-key-id"];
      assert.equal((await ctx.app.request(`/wp/llm/v1/astrology/${p}`, { method: "POST", headers: h, body: "{}" })).status, 401, p);
    }
  });

  it("ops.astrology liệt kê ĐỦ 23 đường dẫn (khớp fixture r4b); tool của mọi op thuộc bộ 4 tên cuối; bộ tool khớp fixture", async () => {
    const r = await ctx.app.request("/wp/llm/v1/capabilities", { headers: { authorization: `Bearer ${CELL_SECRET}` } });
    const b = (await r.json()) as Json;
    const f = fx("cell-llm.capabilities.r4b").response.body as Json;
    assert.deepEqual(b.ops.astrology, f.ops.astrology);
    assert.equal(b.ops.astrology.length, 23);
    assert.deepEqual(b.astrology_tools, ["astro_chart", "astro_transit", "astro_compat", "astro_geo"]);
    for (const [p] of TABLE) assert.ok(b.ops.astrology.includes(p), p);
    for (const o of gate.ASTRO_OPS) assert.ok((gate.ASTRO_TOOLS as readonly string[]).includes(o.tool), o.path);
    assert.equal(new Set(gate.ASTRO_OPS.map((o) => o.path)).size, gate.ASTRO_OPS.length, "không trùng đường dẫn");
  });
});

describe("1 ĐƠN VỊ / op cho MỌI op astro", () => {
  it("16 route R4b + 7 route R4a: x_bizcity.units = 1, MỘT hàng sổ units 1 đúng tool; provider_calls = số lời gọi (chỉ thông tin)", async () => {
    await withKeys();
    for (const [p, body, tool, , n] of TABLE) {
      const before = (await toolRows()).length;
      calls.length = 0;
      const r = await post(p, body);
      assert.equal(r.status, 200, `${p}: ${r.status}`);
      const b = await j(r);
      assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 }, p);
      assert.equal(b.x_bizcity.tool, tool, p);
      assert.equal(b.x_bizcity.provider_calls, n, p);
      assert.equal(calls.length, n, `${p}: số lời gọi nhà cung cấp`);
      const rows = await toolRows();
      assert.equal(rows.length, before + 1, `${p}: đúng MỘT hàng`);
      const last = rows[rows.length - 1]!;
      assert.deepEqual([last.tool, Number(last.units_e4), Number(last.is_error)], [tool, 10000, 0], p);
    }
    // R4a: natal (3 lời gọi) + transit + western/* + geo / moon
    const r4a: [string, Json, string, number][] = [
      ["natal", { datetime_utc: "2000-01-01T05:00:00Z", lat: 21.03, lon: 105.85, tz: "Asia/Ho_Chi_Minh" }, "astro_chart", 3],
      ["western/natal", birth(), "astro_chart", 3],
      ["transit", { transit_date: "2026-10-13" }, "astro_transit", 1],
      ["western/transits", { transit_date: "2026-10-13" }, "astro_transit", 1],
    ];
    for (const [p, body, tool, n] of r4a) {
      calls.length = 0;
      const b = await j(await post(p, body));
      assert.deepEqual([b.x_bizcity.units, b.x_bizcity.tool, b.x_bizcity.provider_calls], [{ unit: "call", units: 1 }, tool, n], p);
    }
    const geo = await j(await post("utilities/geo-search", { q: "Hanoi" }));
    assert.deepEqual([geo.x_bizcity.units.units, geo.x_bizcity.tool], [1, "astro_geo"]);
    const geo2 = await j(await post("utilities/geo-search", { q: "Hanoi" }));
    assert.deepEqual([geo2.x_bizcity.units.units, geo2.x_bizcity.ledger_seq, geo2.x_bizcity.cache_hit], [0, null, true], "trúng đệm = 0 đơn vị, không hàng sổ");
    const tools = new Set((await okToolRows()).map((r) => r.tool));
    assert.deepEqual([...tools].sort(), ["astro_chart", "astro_compat", "astro_geo", "astro_transit"]);
    for (const r of await okToolRows()) assert.equal(Number(r.units_e4), 10000);
  });

  it("thất bại TOÀN PHẦN ⇒ 0 đơn vị + MỘT hàng is_error cho mọi họ; thử lại cùng Idempotency-Key vẫn tính được", async () => {
    await withKeys();
    handler = () => new Response("{}", { status: 500 });
    for (const [p, body] of TABLE) {
      const before = (await toolRows()).length;
      const r = await post(p, body, { "idempotency-key": `fail-${p}` });
      assert.equal(r.status, 502, p);
      assert.equal((await j(r)).error.code, "provider_error", p);
      const rows = (await toolRows()).slice(before);
      assert.equal(rows.length, 1, `${p}: một hàng lỗi`);
      assert.deepEqual([Number(rows[0]!.units_e4), Number(rows[0]!.is_error)], [0, 1], p);
    }
    handler = both;
    const r = await post("western/synastry", TABLE[3]![1], { "idempotency-key": "fail-western/synastry" });
    assert.equal(r.status, 200);
    assert.equal((await j(r)).x_bizcity.units.units, 1);
  });
});

describe("họ nhà cung cấp ép một (không dự phòng)", () => {
  it("chỉ có khoá FAA ⇒ mọi route FAA2 = 503 astro_not_ready (hint khoá FAA2), KHÔNG gọi nhà cung cấp, KHÔNG hàng sổ; route FAA chạy", async () => {
    await withKeys(null, FAA_KEY);
    for (const [p, body, , fam] of TABLE) {
      calls.length = 0;
      const r = await post(p, body);
      if (fam === "faa2") {
        assert.equal(r.status, 503, p);
        const e = (await j(r)).error;
        assert.equal(e.code, "astro_not_ready", p);
        assert.ok(e.hint.includes("platform_astro_faa2_api_key"), p);
        assert.equal(calls.length, 0, p);
      } else assert.equal(r.status, 200, p);
    }
    assert.ok((await toolRows()).every((r) => Number(r.units_e4) === 10000 && Number(r.is_error) === 0), "chỉ các op FAA được tính, không hàng lỗi cho 503 sẵn sàng");
  });

  it("chỉ có khoá FAA2 ⇒ mọi route FAA = 503 astro_not_ready (hint khoá FAA); route FAA2 chạy; FAA bị tắt cũng vậy", async () => {
    await withKeys(FAA2_KEY, null);
    for (const [p, body, , fam] of TABLE) {
      const r = await post(p, body);
      assert.equal(r.status, fam === "faa" ? 503 : 200, p);
      if (fam === "faa") assert.ok((await j(r)).error.hint.includes("platform_astro_faa_api_key"), p);
    }
    await withKeys();
    await cfg.setAstroProviderConfig({ enabled: { faa2: true, faa: false } });
    assert.equal((await post("chinese/bazi", birth())).status, 503);
    assert.equal((await post("western/chart-svg", birth())).status, 200);
  });
});

describe("validate 422 (không tốn gì: không nhà cung cấp, không hàng sổ, đứng TRƯỚC cổng ngân sách)", () => {
  const bad: [string, Json, string][] = [
    ["western/transits/timeline", { natal: birth() }, "missing_range"],
    ["western/transits/timeline", { natal: birth(), range_start: "2026-12-01", range_end: "2026-10-01" }, "range_inverted"],
    ["western/transits/timeline", { natal: birth(), range_start: "2020-01-01", range_end: "2026-10-01" }, "range_too_long"],
    ["western/transits/timeline", { range_start: "2026-10-01", range_end: "2026-10-31" }, "missing_natal_date"],
    ["western/transits/timeline", { natal: { year: 1990, month: 5, day: 17 }, range_start: "2026-10-01", range_end: "2026-10-31" }, "missing_lat"],
    ["western/transits/timeline", { natal: birth(), range_start: "xx", range_end: "2026-10-31" }, "invalid_range"],
    ["western/transits/timeline", { natal: birth(), range_start: "2026-10-01", range_end: "2026-10-31", transit_planets: [1, 2] }, "invalid_transit_planets"],
    ["western/transit-range", { start_date: "not-a-date" }, "invalid_start_date"],
    ["western/chart-svg", { lat: 1, lon: 2 }, "missing_datetime"],
    ["western/synastry", { subject_a: subj() }, "invalid_param"],
    ["western/synastry", { subject_a: subj(), subject_b: subj({ lat: "x" }) }, "invalid_param"],
    ["western/composite", { subject_a: subj({ tz: "Nope/Zone" }), subject_b: subj() }, "invalid_param"],
    ["western/solar-return", { subject: subj(), target_year: 1800 }, "invalid_param"],
    ["western/solar-return", { subject: subj(), target_year: 2026, return_location: { lat: 1 } }, "invalid_param"],
    ["western/lunar-return", { subject: subj(), target_year: 2026, target_month: 13 }, "invalid_param"],
    ["vedic/faa2/full", { year: 1990, month: 5, day: 17, lng: 105 }, "missing_lat"],
    ["vedic/calculate", birth({ dasha_levels: 9 }), "invalid_dasha_levels"],
    ["vedic/calculate", birth({ vargas: "x" }), "invalid_vargas"],
    ["vedic/gochar", birth({ transit_date: "tomorrow" }), "invalid_transit_date"],
    ["chinese/bazi", birth({ gender: "alien" }), "invalid_gender"],
    ["chinese/bazi", birth({ calendar_type: "mayan" }), "invalid_calendar_type"],
    ["match/ashtakoot-score", { male: person() }, "invalid_param"],
    ["match/ashtakoot-score", { male: person({ latitude: "x" }), female: person() }, "invalid_param"],
    ["match/ashtakoot-score", { male: person(), female: person({ month: 13 }) }, "invalid_param"],
  ];
  it("thân sai ⇒ 422 invalid_request + hint máy đọc được", async () => {
    await withKeys();
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } }); // 422 phải đến TRƯỚC 402
    for (const [p, body, hint] of bad) {
      const r = await post(p, body);
      assert.equal(r.status, 422, `${p} ${hint}: ${r.status}`);
      const e = (await j(r)).error;
      assert.deepEqual([e.code, e.hint], ["invalid_request", hint], p);
    }
    assert.equal(calls.length, 0);
    assert.equal((await toolRows()).length, 0);
    assert.equal((await post("western/synastry", "not json")).status, 422);
  });

  it("402 budget_exhausted TRƯỚC khi gọi nhà cung cấp (thân hợp lệ)", async () => {
    await withKeys();
    await snapshot(KEY, { budget: { state: "exhausted", remaining_usd: 0 } });
    for (const [p, body] of TABLE) {
      const r = await post(p, body);
      assert.equal(r.status, 402, p);
      assert.equal((await j(r)).error.code, "budget_exhausted", p);
    }
    assert.equal(calls.length, 0);
    assert.equal((await toolRows()).length, 0);
  });
});

describe("western/transits/timeline (FAA, ép)", () => {
  it("POST /api/v1/western/transits/timeline với khối natal PHẲNG + khoảng + bộ lọc; envelope Hub (meta / input / transits / count) + chuỗi ép", async () => {
    await withKeys();
    const r = await post("western/transits/timeline", {
      natal: birth({ city: "Hà Nội", time_known: true }), range_start: "2026-10-01", range_end: "2026-10-31", mode: "month", transit_categories: ["slow"], aspect_types: ["square", "trine"], orb_settings: { by_aspect: { square: 2 } },
    });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    const c = calls[0]!;
    assert.deepEqual([c.url, c.method, c.headers.get("x-api-key")], [`${FAA}/api/v1/western/transits/timeline`, "POST", FAA_KEY]);
    assert.deepEqual(c.body, {
      natal: { year: 1990, month: 5, day: 17, lat: 21.03, lng: 105.85, city: "Hà Nội", name: "An", hour: 8, minute: 30, tz_str: "Asia/Ho_Chi_Minh", time_known: true },
      mode: "month", range_start: "2026-10-01", range_end: "2026-10-31", include_houses: true, transit_categories: ["slow"], aspect_types: ["square", "trine"], orb_settings: { by_aspect: { square: 2 } },
    });
    const b = await j(r);
    assert.deepEqual([b.success, b.provider, b.system, b.endpoint, b.count, b.fallback_chain, b.fallback_used], [true, "faa_western", "western", "transits_timeline", 2, ["faa_western"], false]);
    assert.deepEqual(b.meta, { mode: "month" });
    assert.equal(b.transits[1].aspect, "trine");
    assert.equal(b.schema_version, undefined, "route ép KHÔNG đổi schema_version");
    assert.equal(b.x_bizcity.op, "astrology.western/transits/timeline");
  });
  it("natal PHẲNG trên thân (year có ở top-level) + include_houses=false", async () => {
    await withKeys();
    await post("western/transits/timeline", { ...birth(), range_start: "2026-10-01", range_end: "2026-10-31", include_houses: false });
    assert.deepEqual([calls[0]!.body.natal.year, calls[0]!.body.include_houses, calls[0]!.body.natal.city], [1990, false, "Hanoi"]);
  });
});

describe("western/transit-range (FAA2, ép)", () => {
  it("mỗi ngày một lời gọi /western/planets (12:00 UTC, geocentric); aspect transit × natal tính tại cell; forming từ ngày thứ 2; MỘT đơn vị", async () => {
    await withKeys();
    const r = await post("western/transit-range", { start_date: "2026-10-13", num_days: 3, natal_planets: [{ name: "Venus", absolute_degree: 200 }, { name: "Mars", absolute_degree: 50 }], outer_only: false });
    assert.equal(r.status, 200);
    assert.deepEqual(calls.map((c) => [c.url, c.body.year, c.body.month, c.body.date, c.body.hours, c.body.config.observation_point]), [1, 2, 3].map((d) => [`${FAA2}/western/planets`, 2026, 10, 12 + d, 12, "geocentric"]));
    const b = await j(r);
    assert.deepEqual([b.success, b.provider, b.kind, b.start_date, b.end_date, b.days_count, b.outer_only], [true, "faa2_western", "transit_range", "2026-10-13", "2026-10-15", 3, false]);
    assert.deepEqual([b._debug.api_calls, b._debug.cache_hits], [3, 0]);
    assert.deepEqual(b.fallback_chain, ["faa2_western"]);
    assert.equal(b.daily[0].transit_planets.length, 4);
    const vv = (d: Json) => d.aspects.find((a: Json) => a.transit_planet === "Venus" && a.natal_planet === "Venus" && a.aspect === "Conjunction");
    assert.deepEqual([vv(b.daily[0]).orb, vv(b.daily[0]).forming, vv(b.daily[1]).forming], [0, null, false]);
    assert.equal(b.daily[0].aspects_count, b.daily[0].aspects.length);
    assert.deepEqual(b.x_bizcity.units, { unit: "call", units: 1 });
    assert.equal(b.x_bizcity.provider_calls, 3);
    assert.ok(b.limitations.exact_time);
  });
  it("outer_only mặc định: Sun / Moon / Venus / Mars (trong) không tạo aspect; không natal ⇒ aspects rỗng; num_days kẹp 1..90 (mặc định 30)", async () => {
    await withKeys();
    const b = await j(await post("western/transit-range", { start_date: "2026-10-13", num_days: 2, natal_planets: [{ name: "Venus", absolute_degree: 200 }] }));
    assert.deepEqual(b.daily.map((d: Json) => d.aspects_count), [0, 0]);
    calls.length = 0;
    const big = await j(await post("western/transit-range", { start_date: "2026-01-01", num_days: 500 }));
    assert.deepEqual([big.days_count, calls.length, big.daily[0].aspects], [90, 90, []]);
    calls.length = 0;
    assert.equal((await j(await post("western/transit-range", { start_date: "2026-01-01" }))).days_count, 30);
    assert.equal((await j(await post("western/transit-range", { start_date: "2026-01-01", num_days: 0 }))).days_count, 1);
  });
  it("một ngày lỗi bị bỏ qua (kết quả một phần như Hub); 3 ngày lỗi LIÊN TIẾP ⇒ 502 + hàng is_error units 0, dừng sau 3 lời gọi", async () => {
    await withKeys();
    faa2Override = (c) => (c.body.date === 14 ? new Response("{}", { status: 500 }) : undefined);
    const b = await j(await post("western/transit-range", { start_date: "2026-10-13", num_days: 3 }));
    assert.deepEqual(b.daily.map((d: Json) => d.date), ["2026-10-13", "2026-10-15"]);
    assert.equal(b.x_bizcity.provider_calls, 2);
    assert.equal(b.x_bizcity.units.units, 1);
    faa2Override = () => new Response("{}", { status: 500 });
    calls.length = 0;
    const r = await post("western/transit-range", { start_date: "2026-10-13", num_days: 30 }, { "idempotency-key": "tr-fail" });
    assert.equal(r.status, 502);
    assert.equal(calls.length, 3);
    const rows = await toolRows();
    assert.deepEqual([rows.length, Number(rows[1]!.units_e4), Number(rows[1]!.is_error)], [2, 0, 1]);
  });
});

describe("western/chart-svg (FAA2, ép)", () => {
  it("MỘT lời gọi /western/natal-wheel-chart, mọi tuỳ chỉnh trong config{}; trả {success,url,_source} + chuỗi ép", async () => {
    await withKeys();
    const r = await post("western/chart-svg", birth({ house_system: "koch" }));
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    const c = calls[0]!;
    assert.equal(c.url, `${FAA2}/western/natal-wheel-chart`);
    assert.deepEqual([c.body.year, c.body.hours, c.body.minutes, c.body.timezone, c.body.house_system], [1990, 8, 30, 7, undefined]);
    assert.equal(c.body.config.house_system, "Koch");
    assert.deepEqual(c.body.config.exclude_planets, []);
    assert.equal(c.body.config.allowed_aspects.length, 9);
    assert.equal(c.body.config.aspect_line_colors.Trine, "#B88C9E");
    assert.equal(c.body.config.wheel_chart_colors.chart_background_color, "#303036");
    assert.equal(c.body.config.orb_values.Conjunction, 3);
    const b = await j(r);
    assert.deepEqual([b.success, b.url, b._source, b.provider, b.fallback_chain, b.fallback_used], [true, "https://s3.example/wheel-1.svg", "faa2_natal_wheel_chart", "faa2_western", ["faa2_western"], false]);
  });
  it("SVG nội tuyến trả nguyên; rỗng / không phải chuỗi / quá 2 M ký tự ⇒ 502 (0 đơn vị)", async () => {
    await withKeys();
    faa2Override = () => Response.json({ output: "<svg xmlns='http://www.w3.org/2000/svg'><circle r='5'/></svg>" });
    assert.equal((await j(await post("western/chart-svg", birth()))).url, "<svg xmlns='http://www.w3.org/2000/svg'><circle r='5'/></svg>");
    for (const out of ["", { a: 1 }, "x".repeat(r4b.MAX_SVG_CHARS + 1)]) {
      faa2Override = () => Response.json({ output: out });
      const r = await post("western/chart-svg", birth());
      assert.equal(r.status, 502);
      assert.equal((await j(r)).error.code, "provider_error");
    }
    const errs = (await toolRows()).filter((x) => Number(x.is_error) === 1);
    assert.equal(errs.length, 3);
    assert.ok(errs.every((x) => Number(x.units_e4) === 0));
  });
});

describe("western/synastry · composite (FAA2, ép; astro_compat)", () => {
  const pair = { subject_a: subj(), subject_b: subj({ name: "Bình", dob: "1992-08-20", time: "21:15" }) };
  it("synastry: 2 natal = 6 lời gọi (giờ ĐỊA PHƯƠNG), cross aspect A→B + B→A sắp orb tăng, house overlay, điểm tương hợp, 1 đơn vị astro_compat", async () => {
    await withKeys();
    const r = await post("western/synastry", { ...pair, orb_profile: "tight" });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 6);
    assert.deepEqual(calls.map((c) => c.url.slice(FAA2.length)), ["/western/planets", "/western/houses", "/western/aspects", "/western/planets", "/western/houses", "/western/aspects"]);
    assert.deepEqual([calls[0]!.body.year, calls[0]!.body.hours, calls[0]!.body.minutes, calls[0]!.body.timezone], [1990, 8, 30, 7]);
    assert.deepEqual([calls[3]!.body.year, calls[3]!.body.month, calls[3]!.body.date, calls[3]!.body.hours, calls[3]!.body.minutes], [1992, 8, 20, 21, 15]);
    assert.equal(calls[0]!.body.config.house_system, "Placidus");
    const b = await j(r);
    assert.deepEqual([b.success, b.chart_type, b.provider, b.model, b.cache, b.fallback_chain], [true, "synastry", "faa2_western", "faa2+bizcity-pro-engine-v1", { hit: false }, ["faa2_western"]]);
    const d = b.data;
    assert.deepEqual([d.subject_a, d.subject_b, d.orb_profile], [{ name: "An" }, { name: "Bình" }, "tight"]);
    assert.equal(d.subject_a_chart.planets.length, 4);
    assert.equal(d.subject_a_chart.houses.length, 12);
    const orbs = d.cross_aspects.map((a: Json) => a.orb);
    assert.deepEqual(orbs, [...orbs].sort((x: number, y: number) => x - y));
    const vv = d.cross_aspects.find((a: Json) => a.left_key === "venus" && a.right_key === "venus");
    assert.deepEqual([vv.aspect, vv.orb, vv.left_tag, vv.right_tag, vv.weight, vv.orb_limit], ["Conjunction", 0, "A", "B", 1.6, 5]);
    assert.deepEqual([d.compatibility_score.out_of, d.compatibility_score.aspect_count], [100, d.cross_aspects.length]);
    assert.ok(d.compatibility_score.total >= 0 && d.compatibility_score.total <= 100);
    assert.equal(d.house_overlay.b_in_a.length, 4);
    assert.equal(d.house_overlay.a_in_b.length, 4);
    assert.deepEqual([b.x_bizcity.tool, b.x_bizcity.units, b.x_bizcity.provider_calls], ["astro_compat", { unit: "call", units: 1 }, 6]);
  });
  it("include_house_overlay=false ⇒ house_overlay []; orb_profile mặc định standard; house_system chuẩn hóa (koch ⇒ Koch)", async () => {
    await withKeys();
    const b = await j(await post("western/synastry", { ...pair, include_house_overlay: false, house_system: "koch" }));
    assert.deepEqual([b.data.house_overlay, b.data.orb_profile], [[], "standard"]);
    assert.equal(calls[0]!.body.config.house_system, "Koch");
  });
  it("composite: 6 lời gọi, hành tinh = điểm giữa, 12 cusp giữa, aspect nội bộ gắn nhãn composite, midpoint_trace", async () => {
    await withKeys();
    const b = await j(await post("western/composite", pair));
    assert.equal(calls.length, 6);
    const c = b.data.composite_chart;
    assert.deepEqual([b.chart_type, b.x_bizcity.tool], ["composite", "astro_compat"]);
    const venus = c.planets.find((p: Json) => p.key === "venus");
    assert.deepEqual([venus.absolute_degree, venus.sign_key, venus.sign_degree], [200, "libra", 20]);
    assert.equal(c.houses.length, 12);
    assert.equal(c.houses[0].cusp_degree, 15);
    assert.ok(c.aspects.every((a: Json) => a.left_tag === "composite" && a.right_tag === "composite"));
    assert.equal(b.data.midpoint_trace.length, 4);
    assert.deepEqual(Object.keys(b.data).sort(), ["composite_chart", "midpoint_trace", "orb_profile", "subject_a", "subject_b"]);
  });
  it("lỗi natal lồng nhau: lời gọi planets của người B thất bại ⇒ lỗi nhà cung cấp THẬT (502), 0 đơn vị, MỘT hàng is_error", async () => {
    await withKeys();
    let n = 0;
    faa2Override = (c) => (c.url.endsWith("/western/planets") && ++n === 2 ? new Response("boom", { status: 500 }) : undefined);
    const r = await post("western/synastry", pair);
    assert.equal(r.status, 502);
    const rows = await toolRows();
    assert.deepEqual([rows.length, Number(rows[0]!.units_e4), Number(rows[0]!.is_error), rows[0]!.tool], [1, 0, 1, "astro_compat"]);
  });
  it("idempotency replay: cùng Idempotency-Key ⇒ cùng kết quả, KHÔNG gọi lại (6 lời gọi), KHÔNG hàng thứ hai", async () => {
    await withKeys();
    const a = await j(await post("western/synastry", pair, { "idempotency-key": "syn-1" }));
    const n = calls.length;
    const b = await j(await post("western/synastry", pair, { "idempotency-key": "syn-1" }));
    assert.equal(calls.length, n);
    assert.deepEqual(b, a);
    assert.equal((await okToolRows()).length, 1);
  });
});

describe("western/solar-return · lunar-return (FAA2, ép; astro_chart)", () => {
  it("solar-return: sinh + neo + neo-hiệu-chỉnh = 3 natal (9 lời gọi); giờ trả về nhất quán với lời gọi cuối; 1 đơn vị", async () => {
    await withKeys();
    const r = await post("western/solar-return", { subject: subj(), target_year: 2026 });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 9);
    const b = await j(r);
    const d = b.data;
    assert.deepEqual([b.chart_type, d.return_type, d.target_year, b.provider, b.cache], ["solar_return", "solar", 2026, "faa2_western", { hit: false }]);
    // neo = 2026-05-17 08:30 (giờ HCM); Mặt Trời mô phỏng lệch ~0.27° ⇒ dịch ~ -397 phút
    assert.deepEqual([calls[3]!.body.year, calls[3]!.body.month, calls[3]!.body.date, calls[3]!.body.hours, calls[3]!.body.minutes], [2026, 5, 17, 8, 30]);
    assert.equal(d.search_trace.method, "birthday_anchor_plus_solar_speed_correction");
    assert.ok(d.search_trace.shift_minutes >= -400 && d.search_trace.shift_minutes <= -394, String(d.search_trace.shift_minutes));
    assert.equal(d.search_trace.search_window_days, 8);
    const last = calls[8]!.body;
    const [dp, tp] = (d.return_datetime_local as string).split(" ") as [string, string];
    assert.deepEqual(dp.split("-").map(Number), [last.year, last.month, last.date]);
    assert.deepEqual(tp.split(":").map(Number).slice(0, 2), [last.hours, last.minutes]);
    assert.match(d.return_datetime_utc, /^2026-05-1[67] \d\d:\d\d:00$/);
    assert.equal(d.return_chart.planets.length, 4);
    assert.ok(Array.isArray(d.return_to_natal_aspects));
    assert.deepEqual([b.x_bizcity.tool, b.x_bizcity.units.units, b.x_bizcity.provider_calls], ["astro_chart", 1, 9]);
  });
  it("solar-return: return_location khác (New York) dùng múi giờ + toạ độ đó; sinh 29/2 ⇒ năm không nhuận lùi về 28/2", async () => {
    await withKeys();
    const b = await j(await post("western/solar-return", { subject: subj({ dob: "1992-02-29" }), target_year: 2025, return_location: { lat: 40.7, lng: -74, tz: "America/New_York" }, search_window_days: 3 }));
    assert.deepEqual([calls[3]!.body.month, calls[3]!.body.date, calls[3]!.body.latitude, calls[3]!.body.longitude, calls[3]!.body.timezone], [2, 28, 40.7, -74, -5]);
    assert.equal(b.data.search_trace.search_window_days, 3);
  });
  it("lunar-return: natal sinh + quét Mặt Trăng 40 ngày (27/09→05/11) + neo + hiệu chỉnh = 49 lời gọi; best_day trong khoảng quét; dịch ≤ 720 phút", async () => {
    await withKeys();
    const r = await post("western/lunar-return", { subject: subj(), target_year: 2026, target_month: 10 });
    assert.equal(r.status, 200);
    assert.equal(calls.length, 49);
    const b = await j(r);
    const d = b.data;
    assert.deepEqual([b.chart_type, d.return_type, d.target_year, d.target_month], ["lunar_return", "lunar", 2026, 10]);
    const t = d.search_trace;
    assert.deepEqual([t.method, t.search_window_days, t.scanned_days, t.scanned_success], ["daily_moon_scan_plus_lunar_speed_correction", 4, 40, 40]);
    assert.ok(t.best_day >= "2026-09-27" && t.best_day <= "2026-11-05", t.best_day);
    assert.ok(Math.abs(t.shift_minutes) <= 720);
    assert.ok(typeof t.best_day_diff_deg === "number" && t.best_day_diff_deg >= 0 && t.best_day_diff_deg <= 13.2);
    assert.deepEqual([calls[1]!.body.config.observation_point, calls[4]!.body.config.observation_point], ["topocentric", "geocentric"], "quét dùng ảnh chụp geocentric (1 lời gọi / ngày)");
    assert.deepEqual([b.x_bizcity.tool, b.x_bizcity.units.units, b.x_bizcity.provider_calls], ["astro_chart", 1, 49]);
  });
  it("lunar-return: search_window_days kẹp 1..30 (30 ⇒ 92 ngày quét = 101 lời gọi, dưới trần 120); 3 ngày quét lỗi liên tiếp ⇒ lỗi nhà cung cấp THẬT", async () => {
    await withKeys();
    const b = await j(await post("western/lunar-return", { subject: subj(), target_year: 2026, target_month: 2, search_window_days: 99 }));
    assert.equal(b.data.search_trace.search_window_days, 30);
    assert.equal(b.data.search_trace.scanned_days, 28 + 1 + 60);
    assert.equal(b.x_bizcity.provider_calls, 3 + 89 + 6);
    let planets = 0;
    faa2Override = (c) => (c.url.endsWith("/western/planets") && c.body.config.observation_point === "geocentric" && ++planets >= 1 ? new Response("{}", { status: 500 }) : undefined);
    calls.length = 0;
    const r = await post("western/lunar-return", { subject: subj(), target_year: 2026, target_month: 10 });
    assert.equal(r.status, 502);
    assert.equal(calls.length, 3 + 3, "natal sinh (3) + 3 ngày quét lỗi rồi dừng");
  });
});

describe("trần cứng số lời gọi nhà cung cấp / op", () => {
  it("meter.begin() ném 422 invalid_request hint provider_call_cap ở lời gọi thứ 121; vòng lặp 'bỏ qua ngày lỗi' KHÔNG nuốt lỗi trần", async () => {
    await withKeys();
    const m = new http.AstroMeter();
    for (let i = 0; i < http.MAX_PROVIDER_CALLS; i++) m.begin();
    assert.throws(() => m.begin(), (e: any) => e.status === 422 && e.code === "invalid_request" && e.extra.hint === "provider_call_cap");
    assert.equal(http.MAX_PROVIDER_CALLS, 120);
    const m2 = new http.AstroMeter();
    m2.started = http.MAX_PROVIDER_CALLS - 1;
    await assert.rejects(
      r4b.faa2TransitRange(m2, { startRaw: "2026-10-13", startMs: Date.UTC(2026, 9, 13), numDays: 5, natalPlanets: [], outerOnly: true, orbOverrides: {} }),
      (e: any) => e.code === "invalid_request" && e.extra.hint === "provider_call_cap",
    );
    assert.equal(m2.calls, 1, "ngày đầu thành công, ngày thứ hai bị chặn bởi trần (không bị bỏ qua)");
  });
  it("hạn chót của op: quá OP_DEADLINE_MS ⇒ 502 provider_error hint op_deadline", () => {
    const m = new http.AstroMeter();
    (m as { t0: number }).t0 = Date.now() - http.OP_DEADLINE_MS - 1000;
    assert.throws(() => m.begin(), (e: any) => e.status === 502 && e.extra.hint === "op_deadline");
  });
});

describe("vedic/faa2/* (FAA2, ép)", () => {
  it("planets: payload Ấn Độ (settings{} + lahiri, KHÔNG config), hành tinh chuẩn hóa từ phần tử có tên; ép chuỗi", async () => {
    await withKeys();
    const r = await post("vedic/faa2/planets", birth());
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    const c = calls[0]!;
    assert.deepEqual([c.url, c.body.year, c.body.month, c.body.date, c.body.hours, c.body.minutes, c.body.seconds, c.body.latitude, c.body.longitude, c.body.timezone], [`${FAA2}/planets`, 1990, 5, 17, 8, 30, 0, 21.03, 105.85, 7]);
    assert.deepEqual(c.body.settings, { observation_point: "topocentric", ayanamsha: "lahiri", language: "en" });
    assert.equal(c.body.config, undefined);
    const b = await j(r);
    assert.deepEqual([b.success, b.provider, b.system, b.fallback_chain], [true, "faa2_vedic", "vedic", ["faa2_vedic"]]);
    assert.deepEqual(b.planets.map((p: Json) => p.name), ["Ascendant", "Sun", "Moon"]);
    assert.deepEqual([b.planets[2].sign_en, b.planets[2].retrograde], ["Libra", true]);
  });
  it("extended + navamsa: một lời gọi mỗi cái, đường dẫn đúng", async () => {
    await withKeys();
    const e = await j(await post("vedic/faa2/extended", birth()));
    const n = await j(await post("vedic/faa2/navamsa", birth()));
    assert.deepEqual(calls.map((c) => c.url.slice(FAA2.length)), ["/planets/extended", "/navamsa-chart-info"]);
    assert.equal(e.extended.Sun.nakshatra_name, "Pushya");
    assert.deepEqual([n.navamsa[0].chart, n.navamsa[0].sign_en], ["D9", "Leo"]);
  });
  it("full: 3 lời gọi tuần tự, hợp nakshatra vào hành tinh, _steps; extended lỗi KHÔNG chí tử (extended {}, ok false); planets lỗi ⇒ 502", async () => {
    await withKeys();
    const b = await j(await post("vedic/faa2/full", birth()));
    assert.deepEqual(calls.map((c) => c.url.slice(FAA2.length)), ["/planets", "/planets/extended", "/navamsa-chart-info"]);
    assert.deepEqual([b.system, b.schema_version, b.raw_provider, b.raw_endpoint], ["vedic", "1.0", "faa2_vedic", "planets|planets/extended|navamsa-chart-info"]);
    assert.deepEqual(b._steps.map((s: Json) => [s.key, s.ok, s.count]), [["vedic_planets", true, 3], ["vedic_extended", true, 1], ["vedic_navamsa", true, 1]]);
    assert.deepEqual([b.planets[1].name, b.planets[1].house_number, b.planets[1].nakshatra_name, b.planets[1].sign_lord], ["Sun", 10, "Pushya", "Moon"]);
    assert.equal(b.navamsa.length, 1);
    faa2Override = (c) => (c.url.endsWith("/planets/extended") ? new Response("{}", { status: 500 }) : undefined);
    const b2 = await j(await post("vedic/faa2/full", birth()));
    assert.deepEqual(b2.extended, {});
    assert.deepEqual(b2._steps.map((s: Json) => s.ok), [true, false, true]);
    assert.equal(b2.x_bizcity.provider_calls, 2);
    assert.equal(b2.x_bizcity.units.units, 1);
    faa2Override = (c) => (c.url.endsWith("/planets") ? new Response("{}", { status: 500 }) : undefined);
    assert.equal((await post("vedic/faa2/full", birth())).status, 502);
  });
});

describe("vedic/{calculate,dasha,gochar} (FAA v2, ép)", () => {
  it("calculate: payload tối giản + mặc định Vedic (lahiri, whole_sign, mean, vargas, include_*, dasha_levels 3, reference_date hôm nay) + ghi đè có kiểm; envelope V2", async () => {
    await withKeys();
    const r = await post("vedic/calculate", birth({ city: "Hà Nội", ayanamsha: "raman", dasha_levels: 2, include_yogas: false, language: "vi", extra_field: "bị bỏ" }));
    assert.equal(r.status, 200);
    const c = calls[0]!;
    assert.deepEqual([c.url, c.method, c.headers.get("x-api-key")], [`${FAA}/api/v2/vedic/calculate`, "POST", FAA_KEY]);
    assert.deepEqual(c.body, {
      year: 1990, month: 5, day: 17, hour: 8, minute: 30, lat: 21.03, lng: 105.85, tz_str: "Asia/Ho_Chi_Minh", city: "Hà Nội",
      ayanamsha: "raman", house_system: "whole_sign", node_type: "mean", vargas: [1, 9, 10, 60], include_yogas: false, include_panchang: true, include_shadbala: true, include_ashtakavarga: true, dasha_levels: 2,
      reference_date: new Date().toISOString().slice(0, 10), language: "vi",
    });
    const b = await j(r);
    assert.deepEqual([b.success, b.provider, b.system, b.schema_version, b.fallback_chain, b.raw_endpoint], [true, "faa_vedic", "vedic", "2.0", ["faa_vedic"], "/api/v2/vedic/calculate"]);
    assert.deepEqual([b.planets[0].sign_key, b.lagna.sign_key, b.ayanamsha], ["cancer", "aries", "lahiri"]);
    assert.deepEqual([b.x_bizcity.tool, b.x_bizcity.units.units], ["astro_chart", 1]);
  });
  it("dasha: dasha_levels ghi đè (mặc định 3), trả {kind,dasha,raw}", async () => {
    await withKeys();
    const b = await j(await post("vedic/dasha", birth({ dasha_levels: 4 })));
    assert.deepEqual([calls[0]!.url, calls[0]!.body.dasha_levels], [`${FAA}/api/v2/vedic/dasha`, 4]);
    assert.deepEqual([b.kind, b.provider, b.schema_version, b.raw_endpoint, b.dasha.current.lord, b.raw.vimshottari.current.lord], ["dasha", "faa_vedic", "2.0", "/api/v2/vedic/dasha", "Venus", "Venus"]);
    await post("vedic/dasha", birth());
    assert.equal(calls[1]!.body.dasha_levels, 3);
  });
  it("gochar: transit_date (mặc định hôm nay UTC), astro_transit", async () => {
    await withKeys();
    const b = await j(await post("vedic/gochar", birth({ transit_date: "2026-12-25T10:00:00Z" })));
    assert.equal(calls[0]!.body.transit_date, "2026-12-25T10:00:00Z");
    assert.deepEqual([b.kind, b.raw.transits[0].planet, b.x_bizcity.tool], ["gochar", "Saturn", "astro_transit"]);
    await post("vedic/gochar", birth());
    assert.equal(calls[1]!.body.transit_date, new Date().toISOString().slice(0, 10));
  });
  it("FAA retry: 429 một lần rồi 200 ⇒ vẫn 1 lời gọi THÀNH CÔNG, 1 đơn vị, có backoff", async () => {
    await withKeys();
    let n = 0;
    handler = (c) => (c.url.startsWith(FAA) && ++n === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "2" } }) : both(c));
    const b = await j(await post("vedic/calculate", birth()));
    assert.equal(calls.length, 2);
    assert.equal(b.x_bizcity.provider_calls, 1);
    assert.equal(b.x_bizcity.units.units, 1);
    assert.deepEqual(sleeps, [2000]);
  });
});

describe("chinese/bazi (FAA, ép)", () => {
  it("payload (name, gender, can-giờ địa phương, tz_str, city, country) + opt-ins có kiểm; envelope V2 chuẩn hóa", async () => {
    await withKeys();
    const r = await post("chinese/bazi", birth({ gender: "Male", country: "VN", city: "Hanoi", calendar_type: "lunar", include_luck_pillars: true, true_solar_time: false, junk: 1 }));
    assert.equal(r.status, 200);
    const c = calls[0]!;
    assert.deepEqual([c.url, c.headers.get("x-api-key")], [`${FAA}/api/v1/chinese/bazi`, FAA_KEY]);
    assert.deepEqual(c.body, {
      name: "An", gender: "male", year: 1990, month: 5, day: 17, hour: 8, minute: 30, lat: 21.03, lng: 105.85, tz_str: "Asia/Ho_Chi_Minh", city: "Hanoi", country: "VN",
      calendar_type: "lunar", include_luck_pillars: true, true_solar_time: false,
    });
    const b = await j(r);
    assert.deepEqual([b.success, b.provider, b.system, b.fallback_chain, b.raw_endpoint], [true, "faa_chinese", "chinese", ["faa_chinese"], "/api/v1/chinese/bazi"]);
    assert.deepEqual([Object.keys(b.pillars), b.pillars.year.stem_cn, b.day_master, b.day_master_element, b.gender], [["year", "month", "day", "hour"], "庚", "甲", "wood", "male"]);
  });
  it("không gender ⇒ unknown; không name ⇒ BizCity User", async () => {
    await withKeys();
    await post("chinese/bazi", { year: 1990, month: 5, day: 17, lat: 21, lon: 105 });
    assert.deepEqual([calls[0]!.body.gender, calls[0]!.body.name, calls[0]!.body.tz_str], ["unknown", "BizCity User", "UTC"]);
  });
});

describe("match/ashtakoot-score (FAA2, ép)", () => {
  it("chỉ chuyển male / female (9 trường số) + config có kiểm; trả kết quả provider nguyên (KHÔNG gắn fallback_chain như Hub) + latency_ms; astro_compat", async () => {
    await withKeys();
    const r = await post("match/ashtakoot-score", { male: person({ extra: "x" }), female: person({ year: 1992 }), config: { ayanamsha: "raman", evil: "x" }, _gender_assumed: true });
    assert.equal(r.status, 200);
    const c = calls[0]!;
    assert.equal(c.url, `${FAA2}/match-making/ashtakoot-score`);
    assert.deepEqual(Object.keys(c.body).sort(), ["config", "female", "male"]);
    assert.deepEqual(Object.keys(c.body.male), ["year", "month", "date", "hours", "minutes", "seconds", "latitude", "longitude", "timezone"]);
    assert.deepEqual(c.body.config, { observation_point: "topocentric", language: "en", ayanamsha: "raman" });
    assert.equal(c.body.female.year, 1992);
    const b = await j(r);
    assert.deepEqual([b.success, b.provider, b.kind, b.out_of, b.total_score], [true, "faa2_western", "ashtakoot", 36, 27.5]);
    assert.deepEqual(Object.keys(b.kootams), ["varna_kootam", "rasi_kootam", "nadi_kootam"]);
    assert.deepEqual(b.kootams.nadi_kootam, { out_of: 8, score: 8, bride: "x", groom: "y" });
    assert.equal(b.raw.total_score, 27.5);
    assert.equal(b.fallback_chain, undefined);
    assert.equal(typeof b.latency_ms, "number");
    assert.deepEqual([b.x_bizcity.tool, b.x_bizcity.units.units], ["astro_compat", 1]);
  });
});

describe("ánh xạ lỗi nhà cung cấp trên route mới", () => {
  it("FAA2 429 ⇒ 429 provider_busy + Retry-After; 401 ⇒ 503 provider_not_ready; 500 ⇒ 502 provider_error; FAA 400 ⇒ 502; không lộ khoá; mỗi lần MỘT hàng is_error units 0", async () => {
    await withKeys();
    handler = () => new Response("{}", { status: 429, headers: { "retry-after": "17" } });
    let r = await post("western/synastry", TABLE[3]![1]);
    assert.equal(r.status, 429);
    const e = (await j(r.clone())).error;
    assert.deepEqual([e.code, e.retry_after_s, r.headers.get("retry-after")], ["provider_busy", 17, "17"]);
    handler = () => new Response("{}", { status: 401 });
    r = await post("match/ashtakoot-score", TABLE[15]![1]);
    assert.equal(r.status, 503);
    assert.equal((await j(r)).error.code, "provider_not_ready");
    handler = () => new Response(JSON.stringify({ error: `bad ${FAA_KEY}` }), { status: 400 });
    r = await post("vedic/dasha", birth());
    const text = await r.text();
    assert.equal(r.status, 502);
    assert.ok(!text.includes(FAA_KEY) && !text.includes(FAA2_KEY));
    const rows = await toolRows();
    assert.equal(rows.length, 3);
    assert.ok(rows.every((x) => Number(x.is_error) === 1 && Number(x.units_e4) === 0));
  });
  it("không bao giờ log / trả khoá hay thân yêu cầu: phản hồi thành công không chứa khoá", async () => {
    await withKeys();
    for (const [p, body] of TABLE) {
      const text = await (await post(p, body)).text();
      assert.ok(!text.includes(FAA_KEY) && !text.includes(FAA2_KEY), p);
    }
  });
});
