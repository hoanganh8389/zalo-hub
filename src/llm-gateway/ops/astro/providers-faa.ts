/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: nhà cung cấp FAA (api.freeastroapi.com) - natal · transits · geo · moon-phase · moon-month
//
// Cổng Astro_Provider_FAA_Western (natal/transits) + Astro_Provider_FAA_Utilities (geo/moon) của Hub. Chỉ nhà cung cấp "faa_western" / "faa_utilities" hiện hành;
// `freeastrology` / `freeastroapi` cũ (deprecating) KHÔNG port. Mỗi hàm nhận `meter`, trả envelope Hub (gateway.ts gắn fallback_chain / latency_ms).
import { astroTimeoutS } from "./config.js";
import { AstroMeter, faaRequest } from "./http.js";
import { faaWesternNatal, faaWesternTransits, invalidAstro, type Birth } from "./normalize.js";

type Obj = Record<string, any>;

export const FAA_WESTERN_ID = "faa_western";
export const FAA_UTILITIES_ID = "faa_utilities";
export const FAA_PATH = {
  natal: "/api/v1/natal/calculate",
  transits: "/api/v1/transits/calculate",
  geo: "/api/v2/geo/search",
  moonPhase: "/api/v1/moon/phase",
  moonMonth: "/api/v1/moon/month",
} as const;

const MOON_PHASE_KEYS = ["date", "city", "lat", "lon", "tz_str", "include_zodiac", "include_rise_set", "include_visuals", "include_special", "include_eclipse", "include_forecast", "include_interpretation", "include_traditional_moon", "style_moon_color", "style_shadow_color"];
const MOON_MONTH_KEYS = ["year", "month", "city", "lat", "lon", "tz_str", "include_zodiac", "include_traditional_moon", "include_sign_timeline"];

/** Payload natal FAA v1: giờ địa phương + `tz_str` IANA. house_system: giá trị khách gửi, mặc định `placidus` (bizcoach HOTFIX 2026-06-08: FAA muốn tên, không phải 'P'). */
export function faaNatalPayload(b: Birth): Obj {
  const p: Obj = {
    name: b.name || "BizCity User",
    year: b.year,
    month: b.month,
    day: b.day,
    time_known: b.timeKnown,
    hour: b.hour,
    minute: b.minute,
    lat: b.lat,
    lng: b.lon,
    tz_str: b.tzStr,
    house_system: b.houseSystem || "placidus",
    zodiac_type: "tropical",
  };
  if (b.city) p.city = b.city;
  if (b.country) p.country = b.country;
  return { ...p, ...b.passthrough };
}

export async function faaNatal(meter: AstroMeter, b: Birth): Promise<Obj> {
  const t = Math.max(8, astroTimeoutS());
  const raw = await faaRequest(meter, "POST", FAA_PATH.natal, faaNatalPayload(b), { timeoutS: t });
  return { ...faaWesternNatal(raw), success: true, provider: FAA_WESTERN_ID };
}

export type FaaTransitInput = {
  natal: Birth;
  /** chuỗi chuyển vận như khách gửi (hoặc `<ngày>T12:00`) */
  transitDate: string;
  tzStr: string;
  currentCity: string;
  currentLat: number;
  currentLng: number;
  passthrough: Obj;
};

/** Chuyển vận tính TRÊN bản đồ sao (cần dữ liệu sinh - FAA2 thì không cần) */
export async function faaTransits(meter: AstroMeter, i: FaaTransitInput): Promise<Obj> {
  const payload: Obj = { natal: faaNatalPayload(i.natal), transit_date: i.transitDate, tz_str: i.tzStr, current_city: i.currentCity, current_lat: i.currentLat, current_lng: i.currentLng };
  for (const k of ["orb_settings", "interpretation"]) if (i.passthrough[k] !== undefined) payload[k] = i.passthrough[k];
  const raw = await faaRequest(meter, "POST", FAA_PATH.transits, payload, { timeoutS: Math.max(8, astroTimeoutS()) });
  return { ...faaWesternTransits(raw), success: true, provider: FAA_WESTERN_ID };
}

/** FAA geo: kết quả chuẩn hóa {name,country,country_iso,state,district,lat,lng,timezone,population} */
function geoRows(resp: Obj): Obj[] {
  const r: unknown = resp;
  const rows: unknown = Array.isArray(r) ? r : Array.isArray(resp.results) ? resp.results : Array.isArray(resp.cities) ? resp.cities : Array.isArray(resp.data) ? resp.data : [];
  const s = (v: unknown): string => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
  const n = (v: unknown): number | null => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return (rows as unknown[])
    .filter((x): x is Obj => !!x && typeof x === "object")
    .map((x) => ({
      name: s(x.name ?? x.city),
      country: s(x.country),
      country_iso: s(x.country_code ?? x.iso),
      state: s(x.state ?? x.admin1),
      district: s(x.district ?? x.admin2),
      lat: n(x.lat ?? x.latitude),
      lng: n(x.lng ?? x.longitude),
      timezone: s(x.timezone ?? x.tz_str),
      population: n(x.population),
    }));
}

export async function faaGeoSearch(meter: AstroMeter, q: string, limit: number, country: string): Promise<Obj> {
  const args: Obj = { q, limit: Math.max(1, Math.min(50, limit)) };
  if (country) args.country = country.slice(0, 2).toUpperCase();
  const resp = await faaRequest(meter, "GET", FAA_PATH.geo, args, { timeoutS: 8 });
  return { success: true, provider: FAA_UTILITIES_ID, system: "utilities", kind: "geo_search", query: q, results: geoRows(resp), raw_endpoint: FAA_PATH.geo, cache_hit: false };
}

function pick(input: Obj, keys: string[]): Obj {
  const src = input.lng !== undefined && input.lon === undefined ? { ...input, lon: input.lng } : input;
  const out: Obj = {};
  for (const k of keys) if (src[k] !== undefined && src[k] !== null) out[k] = src[k];
  return out;
}

/** Query đã lọc của moon-phase (khóa cho đệm + gọi) */
export const moonPhaseArgs = (input: Obj): Obj => pick(input, MOON_PHASE_KEYS);
export const moonMonthArgs = (input: Obj): Obj => pick(input, MOON_MONTH_KEYS);

export async function faaMoon(meter: AstroMeter, kind: "moon_phase" | "moon_month", args: Obj): Promise<Obj> {
  const path = kind === "moon_phase" ? FAA_PATH.moonPhase : FAA_PATH.moonMonth;
  const raw = await faaRequest(meter, "GET", path, args, { timeoutS: 8 });
  return { success: true, provider: FAA_UTILITIES_ID, system: "utilities", kind, raw_endpoint: path, cache_hit: false, raw };
}

export function requireQuery(input: Obj): string {
  const q = String(typeof input.q === "string" ? input.q : typeof input.query === "string" ? input.query : typeof input.location === "string" ? input.location : "").trim();
  if (!q) throw invalidAstro("Thiếu q (từ khóa địa danh)", "missing_q");
  if (q.length > 200) throw invalidAstro("q tối đa 200 ký tự", "q_too_long");
  return q;
}
