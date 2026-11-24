/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: cổng chiêm tinh của cell (cell-llm@1, vùng `astrology`): chuỗi nhà cung cấp, ghi sổ, danh sách op
//
// Hub chỉ chuyển tiếp + đổi hình dạng; cell THỰC THI (khoá FAA2 / FAA nằm ở cell). Cùng quy ước các op công cụ khác (common.ts runSync): Bearer cell-secret + X-BizCity-Key-Id
// ở middleware → validate (422) → Idempotency-Key replay → ngân sách 402 (TRƯỚC khi gọi nhà cung cấp) → trần đồng thời 429 → gọi nhà cung cấp → MỘT hàng sổ `tool` → 200 + `x_bizcity`.
// Hạn mức theo gói (`bcr_astro_quota_*`) và cổng tính năng (`required_feature_for`) ở lại HUB, đứng trước bộ chuyển tiếp - cell không biết gói.
//
// GHI SỔ (quy tắc MỚI, S107-B61): MỘT hàng `tool` cho mỗi OP, unit `call`, units = 1 cho MỖI op TRẢ LỜI ĐƯỢC bất kể bao nhiêu lời gọi HTTP (natal FAA2 = 3 lời gọi nhưng MỘT bản đồ):
//   số lời gọi nhà cung cấp THÀNH CÔNG chỉ để THÔNG TIN trong x_bizcity.provider_calls (natal FAA2 = 3 · lunar-return ~50 · FAA = 1).
// Lỗi (kể cả chuỗi dự phòng thử hết) ⇒ KHÔNG tính; ghi MỘT hàng `is_error` units 0 khi đã có ít nhất một nhà cung cấp được thử (đếm minh bạch).
// Trúng đệm geo / moon ⇒ 0 đơn vị, KHÔNG hàng sổ (`ledger_seq: null`). Idempotency replay trả đúng kết quả đầu, không gọi lại, không ghi lần hai. Cell KHÔNG định giá; giá vốn USD = null.
import { randomBytes } from "node:crypto";
import type { CallCtx } from "../../gateway.js";
import { OpsError, billTool, objectBody, runSync, str, toResult, xTool, type OpResult } from "../common.js";
import { astroKeyOf, familyReady, getAstroProviderConfig, type AstroFamily } from "./config.js";
import { GEO_TTL_MS, MOON_TTL_MS, cacheGet, cachePut } from "./geo-cache.js";
import { AstroMeter } from "./http.js";
import { FAA_UTILITIES_ID, FAA_WESTERN_ID, faaGeoSearch, faaMoon, faaNatal, faaTransits, moonMonthArgs, moonPhaseArgs, requireQuery } from "./providers-faa.js";
import { FAA2_ID, faa2GeoSearch, faa2Natal, faa2Transit } from "./providers-faa2.js";
import { invalidAstro, parseBirth, parseTransitDate, readCoords, type Birth } from "./normalize.js";
import { makeR4bOps } from "./ops-r4b.js"; // [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b

type Obj = Record<string, any>;

/** Tên tool trong sổ (Hub định giá theo bảng đơn giá tool của nó; mặc định 0 cho astro_geo) */
// [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — bộ tên tool CUỐI: thêm astro_compat (synastry · composite · ashtakoot)
export const ASTRO_TOOLS = ["astro_chart", "astro_transit", "astro_compat", "astro_geo"] as const;
export type AstroTool = (typeof ASTRO_TOOLS)[number];

export type AstroInput = { input: Obj; header: (name: string) => string | undefined };
export type ExecEnv = { meter: AstroMeter; startedAt: number };
export type ExecResult = { envelope: Obj; provider: string; cached?: boolean; chain?: string[] };

/**
 * Một op chiêm tinh. `parse` THUẦN (không HTTP / DB, ném OpsError 422 + hint). `exec` gọi nhà cung cấp qua `meter` và trả envelope Hub (chưa có latency_ms / x_bizcity).
 * method: POST (body JSON) · GET (query) · ANY (cả hai: body nếu là object, query đè lên dưới).
 */
export type AstroOpDef<P = any> = {
  id: string;
  /** đường dẫn sau `/wp/llm/v1/astrology/` - cùng đường dẫn Hub sau `/bizcity/v1/astrology/` */
  path: string;
  method: "POST" | "GET" | "ANY";
  tool: AstroTool;
  parse: (i: AstroInput) => P;
  exec: (p: P, env: ExecEnv) => Promise<ExecResult>;
};

// ── chuỗi nhà cung cấp ──────────────────────────────────────────────────────────────────────────────────────────────────────
const FAMILY_OF_PREF: Record<string, AstroFamily> = { faa2_western: "faa2", faa2_vedic: "faa2", faa2: "faa2", faa_western: "faa", faa_utilities: "faa", faa_vedic: "faa", faa: "faa" };

/** Thứ tự thử: ưu tiên tường minh (header X-BizCity-Astro-Provider / body.provider; `auto` hoặc lạ ⇒ bỏ qua) rồi thứ tự cấu hình */
export function chainOrder(pref: string): AstroFamily[] {
  const base = getAstroProviderConfig().order;
  const f = FAMILY_OF_PREF[pref.trim().toLowerCase()];
  return f ? [f, ...base.filter((x) => x !== f)] : [...base];
}

export type Step = { id: string; family: AstroFamily; /** false ⇒ bỏ qua (không thử, không tính vào chuỗi) */ supported?: boolean; run: (meter: AstroMeter) => Promise<Obj> };

/**
 * Thử lần lượt: bỏ qua họ tắt / chưa có khoá / không hỗ trợ op; mỗi họ được thử ⇒ vào `meter.tried`. Thành công đầu tiên thắng; hết chuỗi ⇒ ném lỗi của họ thử CUỐI
 * (hint liệt kê các họ đã thử). Không họ nào thử được ⇒ 503 astro_not_ready.
 */
export async function runChain(meter: AstroMeter, steps: Step[]): Promise<{ resp: Obj; provider: string }> {
  const errors: string[] = [];
  let last: OpsError | null = null;
  for (const s of steps) {
    if (s.supported === false) continue;
    if (!familyReady(s.family)) {
      errors.push(`${s.id}:not_ready`);
      continue;
    }
    meter.tried.push(s.id);
    try {
      return { resp: await s.run(meter), provider: s.id };
    } catch (err) {
      if (!(err instanceof OpsError)) throw err;
      last = err;
      errors.push(`${s.id}:${err.code}`);
    }
  }
  if (!last) {
    const missing = steps.filter((s) => s.supported !== false).map((s) => (s.family === "faa2" ? "platform_astro_faa2_api_key" : "platform_astro_faa_api_key"));
    throw new OpsError(503, "astro_not_ready", "Cell chưa có nhà cung cấp chiêm tinh sẵn sàng (thiếu khoá FreeAstrology hoặc đã tắt)", { hint: [...new Set(missing)].join(" | ") });
  }
  throw new OpsError(last.status, last.code, last.message, { ...last.extra, hint: `tried: ${errors.join(", ")}` });
}

/** Gắn envelope chuỗi (router của Hub): provider, fallback_chain, fallback_used, latency_ms, schema_version `1.0` */
const annotateChain = (resp: Obj, provider: string, meter: AstroMeter, startedAt: number): Obj => ({
  ...resp,
  provider,
  fallback_chain: [...meter.tried],
  fallback_used: meter.tried.length > 1,
  latency_ms: Date.now() - startedAt,
  schema_version: "1.0",
});
/** Gắn envelope route ép một nhà cung cấp (live_handler_v2 của Hub): KHÔNG đổi schema_version */
const annotateForced = (resp: Obj, provider: string, startedAt: number): Obj => ({ ...resp, provider, fallback_chain: [provider], fallback_used: false, latency_ms: Date.now() - startedAt });

// ── parse dùng chung ────────────────────────────────────────────────────────────────────────────────────────────────────────
const prefOf = (i: AstroInput): string => str(i.header("x-bizcity-astro-provider"), 40) || str(i.input.provider, 40);

type TransitParsed = { pref: string; date: string; transitRaw: string; natal: Birth | null; current: { city: string; lat: number; lng: number }; tzStr: string; passthrough: Obj };

function parseTransit(i: AstroInput): TransitParsed {
  const natalObj = i.input.natal && typeof i.input.natal === "object" && !Array.isArray(i.input.natal) ? (i.input.natal as Obj) : {};
  const { natal: _n, ...rest } = i.input;
  void _n;
  const merged: Obj = { ...natalObj, ...rest }; // Hub: array_merge(natal, body) - body đè
  const date = parseTransitDate(i.input);
  const hasBirth = (merged.year !== undefined && merged.month !== undefined) || (typeof merged.datetime_utc === "string" && merged.datetime_utc.trim() !== "");
  // Dữ liệu sinh CHỈ để dự phòng FAA (FAA2 chụp bầu trời geocentric, không cần). Thiếu / sai ⇒ bỏ qua, không 422 (route /western/transits của Hub không kiểm gì)
  let natal: Birth | null = null;
  if (hasBirth) {
    try {
      natal = parseBirth(merged);
    } catch (err) {
      if (!(err instanceof OpsError)) throw err;
    }
  }
  const top = readCoords(i.input, false);
  const cur = { lat: Number(i.input.current_lat), lng: Number(i.input.current_lng) };
  return {
    pref: prefOf(i),
    date,
    transitRaw: str(i.input.transit_datetime_utc, 64) || str(i.input.transit_date, 64) || `${date}T12:00`,
    natal,
    current: {
      city: str(i.input.current_city, 120) || str(i.input.city, 120) || "Hanoi",
      lat: Number.isFinite(cur.lat) ? cur.lat : natal && i.input.lat === undefined && i.input.latitude === undefined ? natal.lat : top.lat,
      lng: Number.isFinite(cur.lng) ? cur.lng : natal && i.input.lon === undefined && i.input.lng === undefined && i.input.longitude === undefined ? natal.lon : top.lon,
    },
    tzStr: str(i.input.tz_str, 80) || str(i.input.tz, 80) || "UTC",
    passthrough: i.input,
  };
}

const faaTransitStep = (p: TransitParsed): Step => ({
  id: FAA_WESTERN_ID,
  family: "faa",
  supported: p.natal !== null,
  run: (m) => faaTransits(m, { natal: p.natal!, transitDate: p.transitRaw, tzStr: p.tzStr, currentCity: p.current.city, currentLat: p.current.lat, currentLng: p.current.lng, passthrough: p.passthrough }),
});

const clamp = (v: unknown, dflt: number, lo: number, hi: number): number => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n !== 0 ? Math.min(hi, Math.max(lo, n)) : dflt;
};

// ── ops ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const natalChain: AstroOpDef<{ pref: string; birth: Birth }> = {
  id: "natal",
  path: "natal",
  method: "POST",
  tool: "astro_chart",
  parse: (i) => ({ pref: prefOf(i), birth: parseBirth(i.input) }),
  exec: async (p, { meter, startedAt }) => {
    const steps = chainOrder(p.pref).map<Step>((f) => (f === "faa2" ? { id: FAA2_ID, family: f, run: (m) => faa2Natal(m, p.birth) } : { id: FAA_WESTERN_ID, family: f, run: (m) => faaNatal(m, p.birth) }));
    const { resp, provider } = await runChain(meter, steps);
    return { envelope: annotateChain(resp, provider, meter, startedAt), provider, chain: [...meter.tried] };
  },
};

const natalForced: AstroOpDef<{ birth: Birth }> = {
  id: "western/natal",
  path: "western/natal",
  method: "POST",
  tool: "astro_chart",
  parse: (i) => ({ birth: parseBirth(i.input) }),
  exec: async (p, { meter, startedAt }) => {
    const { resp, provider } = await runChain(meter, [{ id: FAA2_ID, family: "faa2", run: (m) => faa2Natal(m, p.birth) }]);
    return { envelope: annotateForced(resp, provider, startedAt), provider, chain: [provider] };
  },
};

const transitChain: AstroOpDef<TransitParsed> = {
  id: "transit",
  path: "transit",
  method: "POST",
  tool: "astro_transit",
  parse: parseTransit,
  exec: async (p, { meter, startedAt }) => {
    const steps = chainOrder(p.pref).map<Step>((f) => (f === "faa2" ? { id: FAA2_ID, family: f, run: (m) => faa2Transit(m, p.date) } : faaTransitStep(p)));
    const { resp, provider } = await runChain(meter, steps);
    return { envelope: annotateChain(resp, provider, meter, startedAt), provider, chain: [...meter.tried] };
  },
};

const transitForced: AstroOpDef<TransitParsed> = {
  id: "western/transits",
  path: "western/transits",
  method: "POST",
  tool: "astro_transit",
  parse: parseTransit,
  exec: async (p, { meter, startedAt }) => {
    const { resp, provider } = await runChain(meter, [{ id: FAA2_ID, family: "faa2", run: (m) => faa2Transit(m, p.date) }]);
    return { envelope: annotateForced(resp, provider, startedAt), provider, chain: [provider] };
  },
};

const notReady = (what: string): OpsError => new OpsError(503, "astro_not_ready", `Cell chưa có khoá FreeAstrology cho ${what}`, { hint: "platform_astro_faa_api_key" });

/** Tra địa danh: Hub dùng FAA (faa_utilities) nếu sẵn sàng, nếu không rơi về FAA2 /geo-details. KHÔNG dự phòng giữa hai khi lỗi (như Hub). Đệm 24 giờ, trúng đệm = 0 đơn vị. */
const geoSearch: AstroOpDef<{ q: string; limit: number; country: string }> = {
  id: "utilities/geo-search",
  path: "utilities/geo-search",
  method: "ANY",
  tool: "astro_geo",
  parse: (i) => ({ q: requireQuery(i.input), limit: clamp(i.input.limit, 10, 1, 50), country: str(i.input.country, 8).toUpperCase() }),
  exec: async (p, { meter, startedAt }) => {
    const fam: AstroFamily | null = familyReady("faa") ? "faa" : familyReady("faa2") ? "faa2" : null;
    if (!fam) throw notReady("tra cứu địa danh (FAA hoặc FAA2)");
    const id = fam === "faa" ? FAA_UTILITIES_ID : FAA2_ID;
    const key = `geo|${id}|${p.q.toLowerCase()}|${p.limit}|${fam === "faa" ? p.country : ""}`;
    const hit = cacheGet<Obj>(key);
    if (hit) return { envelope: { ...hit, cache_hit: true, latency_ms: Date.now() - startedAt }, provider: id, cached: true };
    meter.tried.push(id);
    const resp = fam === "faa" ? await faaGeoSearch(meter, p.q, p.limit, p.country) : await faa2GeoSearch(meter, p.q, p.limit);
    cachePut(key, resp, GEO_TTL_MS);
    return { envelope: { ...resp, latency_ms: Date.now() - startedAt }, provider: id };
  },
};

function moonOp(kind: "moon_phase" | "moon_month", path: string): AstroOpDef<{ args: Obj }> {
  return {
    id: path,
    path,
    method: "ANY",
    tool: "astro_geo",
    parse: (i) => {
      const args = kind === "moon_phase" ? moonPhaseArgs(i.input) : moonMonthArgs(i.input);
      if (kind === "moon_month") {
        if (args.month !== undefined && !(Number(args.month) >= 1 && Number(args.month) <= 12)) throw invalidAstro("month phải là 1..12", "month_out_of_range");
        if (args.year !== undefined && !(Number(args.year) >= 1000 && Number(args.year) <= 3000)) throw invalidAstro("year phải là 1000..3000", "year_out_of_range");
      }
      return { args };
    },
    exec: async (p, { meter, startedAt }) => {
      if (!familyReady("faa")) throw notReady("lịch / pha trăng (chỉ FAA hỗ trợ)");
      const key = `${kind}|${JSON.stringify(Object.entries(p.args).sort(([a], [b]) => a.localeCompare(b)))}`;
      const hit = cacheGet<Obj>(key);
      if (hit) return { envelope: { ...hit, cache_hit: true, latency_ms: Date.now() - startedAt }, provider: FAA_UTILITIES_ID, cached: true };
      meter.tried.push(FAA_UTILITIES_ID);
      const resp = await faaMoon(meter, kind, p.args);
      cachePut(key, resp, MOON_TTL_MS);
      return { envelope: { ...resp, latency_ms: Date.now() - startedAt }, provider: FAA_UTILITIES_ID };
    },
  };
}

/** Sổ đăng ký op - R4b thêm route mới bằng cách đẩy AstroOpDef vào đây (route, capabilities.ops, ghi sổ, idempotency tự có) */
// [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: nối thêm 16 op của ops-r4b.ts (route · capabilities · ghi sổ · idempotency tự có)
export const ASTRO_OPS: AstroOpDef[] = [
  natalChain, transitChain, natalForced, transitForced, geoSearch, moonOp("moon_phase", "utilities/moon-phase"), moonOp("moon_month", "utilities/moon-month"),
  ...makeR4bOps({ runChain, annotateForced }),
];

// ── chạy một op ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function inputOf(def: AstroOpDef, query: Obj, rawBody: unknown): Obj {
  if (def.method === "GET") return query;
  if (def.method === "POST") return objectBody(rawBody);
  const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? (rawBody as Obj) : {};
  return { ...body, ...query };
}

/**
 * Một lời gọi op. Không ném: mọi lỗi thành `{status, body:{error}}`. Validate 422 chạy TRƯỚC cổng ngân sách (không tốn gì); thiếu khoá ⇒ 503 sau cổng ngân sách.
 */
export async function runAstro(def: AstroOpDef, rawBody: unknown, query: Obj, ctx: CallCtx, header: (name: string) => string | undefined): Promise<OpResult> {
  let parsed: unknown;
  try {
    parsed = def.parse({ input: inputOf(def, query, rawBody), header });
  } catch (err) {
    return toResult(err, ctx.keyId, `astrology.${def.id}`);
  }
  return runSync(`astrology.${def.id}`, ctx, async (r) => {
    const meter = new AstroMeter();
    const startedAt = Date.now();
    const bill = (units: number, ok: boolean, provider: string, errorCode?: string) =>
      billTool({
        keyId: ctx.keyId, account: r.account, caller: r.caller, callKey: ok ? r.requestId : `${r.requestId}|err|${randomBytes(4).toString("hex")}`,
        tool: def.tool, provider, unit: "call", units, providerCostUsd: null, startedAt, ok, errorCode,
      });
    try {
      const res = await def.exec(parsed, { meter, startedAt });
      // [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — quy tắc MỚI: 1 đơn vị / op TRẢ LỜI ĐƯỢC (natal FAA2 gọi 3 lần vẫn là MỘT bản đồ); trúng đệm = 0, không hàng sổ
      const units = res.cached ? 0 : 1;
      const b = units > 0 ? await bill(units, true, res.provider) : { seq: null as number | null, requestId: null as string | null };
      return {
        ...res.envelope,
        x_bizcity: xTool(b, { op: `astrology.${def.id}`, tool: def.tool, unit: "call", units, provider: res.provider, extra: { provider_calls: res.cached ? 0 : meter.calls, cache_hit: res.cached === true, ...(res.chain ? { fallback_chain: res.chain } : {}) } }),
      };
    } catch (err) {
      if (err instanceof OpsError && meter.tried.length > 0) await bill(0, false, meter.tried[meter.tried.length - 1]!, err.code);
      throw err;
    }
  });
}

/** Họ nào thiếu khoá (cờ, không lộ khoá) - cho dashboard / capabilities */
export const astroKeyFlags = (): { faa2: boolean; faa: boolean } => ({ faa2: astroKeyOf("faa2") !== "", faa: astroKeyOf("faa") !== "" });
