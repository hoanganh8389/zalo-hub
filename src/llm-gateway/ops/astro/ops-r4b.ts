/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: định nghĩa 16 op chiêm tinh còn lại (route /wp/llm/v1/astrology/<path> + capabilities.ops + ghi sổ tự có)
//
// gateway.ts gọi `makeR4bOps(helpers)` để đẩy các op này vào ASTRO_OPS (truyền hàm thay vì import ngược → không vòng import). MỖI op dùng ĐÚNG MỘT nhà cung cấp như Hub (live_handler_v2:
// ép nhà cung cấp, KHÔNG dự phòng): faa2 = western/{transit-range, chart-svg, synastry, composite, solar-return, lunar-return}, match/ashtakoot-score, vedic/faa2/{planets,extended,navamsa,full};
// faa = western/transits/timeline, vedic/{calculate,dasha,gochar}, chinese/bazi. Chỉ-FAA hoặc chỉ-FAA2 ⇒ thiếu khoá họ đó = 503 astro_not_ready (kể cả khi họ kia có khoá).
// Validate (422 invalid_request + hint) là THUẦN và chạy TRƯỚC cổng ngân sách; Hub âm thầm đoán (0,0) / "bây giờ" - cell không đoán.
// Ghi sổ: 1 đơn vị / op trả lời được (gateway.ts) - số lời gọi nhà cung cấp chỉ để thông tin (x_bizcity.provider_calls).
import { str } from "../common.js";
import type { AstroFamily } from "./config.js";
import type { AstroInput, AstroOpDef, ExecEnv, ExecResult, Step } from "./gateway.js";
import type { AstroMeter } from "./http.js";
import { FAA_WESTERN_ID } from "./providers-faa.js";
import { FAA2_ID } from "./providers-faa2.js";
import { invalidAstro, parseBirth, parseUtc, readCoords, type Birth } from "./normalize.js";
import { phpBool, parseReturnLocation, parseSubject, type Loc, type Subject } from "./pro-charts.js";
import {
  FAA2_VEDIC_ID, FAA_CHINESE_ID, FAA_VEDIC_ID, faa2Ashtakoot, faa2ChartSvg, faa2Composite, faa2LunarReturn, faa2SolarReturn, faa2Synastry, faa2TransitRange, faa2VedicExtendedOp, faa2VedicFullOp,
  faa2VedicNavamsaOp, faa2VedicPlanetsOp, faaBaziOp, faaTimeline, faaVedicCalc, faaVedicDasha, faaVedicGochar,
  type AshtakootArgs, type BaziArgs, type FaaVedicArgs, type ProArgs, type RangeArgs, type ReturnArgs,
} from "./providers-r4b.js";

type Obj = Record<string, any>;

/** Hàm của gateway.ts mà op cần (truyền vào để tránh vòng import) */
export type R4bHelpers = {
  runChain: (meter: AstroMeter, steps: Step[]) => Promise<{ resp: Obj; provider: string }>;
  annotateForced: (resp: Obj, provider: string, startedAt: number) => Obj;
};

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const has = (v: unknown): boolean => v !== undefined && v !== null;
const DAY_MS = 86_400_000;
const todayUtc = (): string => new Date().toISOString().slice(0, 10);
const intOf = (v: unknown, d: number): number => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : d;
};

// ── thực thi: ép MỘT nhà cung cấp ────────────────────────────────────────────────────────────────────────────────────────────
const forced = <P>(h: R4bHelpers, id: string, family: AstroFamily, run: (m: AstroMeter, p: P) => Promise<Obj>, finish?: (resp: Obj, startedAt: number) => Obj) =>
  async (p: P, { meter, startedAt }: ExecEnv): Promise<ExecResult> => {
    const { resp, provider } = await h.runChain(meter, [{ id, family, run: (m) => run(m, p) }]);
    return { envelope: finish ? finish(resp, startedAt) : h.annotateForced(resp, provider, startedAt), provider, chain: [provider] };
  };

// ── parse: các khối dùng chung ──────────────────────────────────────────────────────────────────────────────────────────────────
/** Đầu vào Vedic FAA: ghi đè có kiểm (Hub chuyển nguyên `isset($input[$k])`; cell chỉ nhận đúng kiểu) */
function vedicOverrides(input: Obj): Obj {
  const o: Obj = {};
  for (const k of ["ayanamsha", "house_system", "node_type", "language", "precision"]) {
    if (!has(input[k])) continue;
    if (typeof input[k] !== "string" || input[k].length > 40) throw invalidAstro(`${k} phải là chuỗi ngắn`, `invalid_${k}`);
    o[k] = input[k];
  }
  for (const k of ["include_yogas", "include_panchang", "include_shadbala", "include_ashtakavarga", "interpretation"]) {
    if (!has(input[k])) continue;
    if (typeof input[k] !== "boolean") throw invalidAstro(`${k} phải là true/false`, `invalid_${k}`);
    o[k] = input[k];
  }
  if (has(input.vargas)) {
    if (!Array.isArray(input.vargas) || input.vargas.length === 0 || input.vargas.length > 20 || !input.vargas.every((x: unknown) => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= 144)) {
      throw invalidAstro("vargas phải là mảng 1..20 số nguyên (1..144)", "invalid_vargas");
    }
    o.vargas = input.vargas;
  }
  if (has(input.dasha_levels)) {
    const n = intOf(input.dasha_levels, NaN);
    if (!(n >= 1 && n <= 5)) throw invalidAstro("dasha_levels phải là 1..5", "invalid_dasha_levels");
    o.dasha_levels = n;
  }
  if (has(input.reference_date)) {
    if (typeof input.reference_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.reference_date)) throw invalidAstro("reference_date phải là YYYY-MM-DD", "invalid_reference_date");
    o.reference_date = input.reference_date;
  }
  return o;
}

function parseFaaVedic(i: AstroInput): FaaVedicArgs {
  const raw = str(i.input.transit_date, 40);
  if (raw !== "" && !/^\d{4}-\d{2}-\d{2}/.test(raw)) throw invalidAstro("transit_date phải là YYYY-MM-DD", "invalid_transit_date");
  const overrides = vedicOverrides(i.input);
  return { birth: parseBirth(i.input), overrides, transitDate: raw, dashaLevels: has(overrides.dasha_levels) ? (overrides.dasha_levels as number) : null };
}

function parseProPair(i: AstroInput): ProArgs {
  return {
    a: parseSubject(i.input.subject_a, "subject_a"),
    b: parseSubject(i.input.subject_b, "subject_b"),
    houseSystem: str(i.input.house_system, 40) || "placidus",
    orbProfile: str(i.input.orb_profile, 20) || "standard",
    overlay: has(i.input.include_house_overlay) ? phpBool(i.input.include_house_overlay) : true,
  };
}

function parseReturn(i: AstroInput, lunar: boolean): ReturnArgs {
  const subject: Subject = parseSubject(i.input.subject, "subject");
  const targetYear = intOf(i.input.target_year ?? 0, 0);
  const targetMonth = lunar ? intOf(i.input.target_month ?? 0, 0) : 0;
  if (targetYear < 1900 || targetYear > 2100) throw invalidAstro("target_year khong hop le (1900-2100).", "invalid_param");
  if (lunar && (targetMonth < 1 || targetMonth > 12)) throw invalidAstro("target_year/target_month khong hop le.", "invalid_param");
  const loc: Loc = parseReturnLocation(i.input.return_location, subject);
  const dflt = lunar ? 4 : 8;
  return {
    subject, targetYear, targetMonth, loc,
    houseSystem: str(i.input.house_system, 40) || "placidus",
    searchDays: Math.max(1, Math.min(30, intOf(i.input.search_window_days ?? dflt, dflt))),
  };
}

function parseRange(i: AstroInput): RangeArgs {
  const startRaw = str(i.input.start_date, 40) || todayUtc();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(startRaw);
  const startMs = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : parseUtc(startRaw);
  if (!Number.isFinite(startMs)) throw invalidAstro("start_date không đọc được (YYYY-MM-DD)", "invalid_start_date");
  const y = new Date(startMs).getUTCFullYear();
  if (y < 1000 || y > 3000) throw invalidAstro("start_date ngoài khoảng năm 1000..3000", "year_out_of_range");
  const np = i.input.natal_planets;
  const count = Array.isArray(np) ? np.length : isObj(np) ? Object.keys(np).length : 0;
  if (count > 200) throw invalidAstro("natal_planets tối đa 200 phần tử", "natal_planets_too_many");
  const ov: Obj = {};
  if (isObj(i.input.orb_overrides)) for (const [k, v] of Object.entries(i.input.orb_overrides)) if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 30) ov[k] = v;
  return {
    startRaw,
    startMs,
    numDays: Math.min(90, Math.max(1, intOf(i.input.num_days ?? 30, 30) || 1)),
    natalPlanets: Array.isArray(np) || isObj(np) ? np : [],
    outerOnly: has(i.input.outer_only) ? phpBool(i.input.outer_only) : true,
    orbOverrides: ov,
  };
}

/** Timeline: `natal` (hoặc phẳng) + khoảng ngày. Giới hạn: ≤ 1100 ngày, mảng lọc ≤ 40 chuỗi, orb_settings ≤ 4 KB (Hub không kiểm - FAA kiểm; cell chặn sớm để khỏi tốn lời gọi) */
const TIMELINE_MAX_DAYS = 1100;
function parseTimeline(i: AstroInput): Obj {
  let src: Obj = isObj(i.input.natal) ? i.input.natal : {};
  if (Object.keys(src).length === 0 && has(i.input.year)) src = i.input;
  const year = intOf(src.year ?? 0, 0);
  const month = intOf(src.month ?? 0, 0);
  const day = intOf(src.day ?? 0, 0);
  if (year < 1000 || year > 3000 || month < 1 || month > 12 || day < 1 || day > 31) throw invalidAstro("Thiếu / sai natal.year, natal.month, natal.day", "missing_natal_date");
  const { lat, lon } = readCoords({ lat: src.lat ?? src.latitude, lon: src.lng ?? src.longitude ?? src.lon }, true);
  const natal: Obj = { year, month, day, lat, lng: lon, city: str(src.city, 120) || "Hanoi" };
  if (has(src.name)) natal.name = str(src.name, 120);
  if (has(src.hour)) natal.hour = intOf(src.hour, 0);
  if (has(src.minute)) natal.minute = intOf(src.minute, 0);
  if (has(src.tz_str)) natal.tz_str = str(src.tz_str, 80);
  else if (has(src.tz)) natal.tz_str = str(src.tz, 80);
  if (has(src.time_known)) natal.time_known = phpBool(src.time_known);
  if (has(src.zodiac_type)) natal.zodiac_type = str(src.zodiac_type, 20);
  if (has(src.sidereal_ayanamsa)) natal.sidereal_ayanamsa = str(src.sidereal_ayanamsa, 40);
  const rs = str(i.input.range_start, 40);
  const re = str(i.input.range_end, 40);
  if (!rs || !re) throw invalidAstro("Thiếu range_start / range_end (YYYY-MM-DD)", "missing_range");
  const a = parseUtc(rs);
  const b = parseUtc(re);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw invalidAstro("range_start / range_end không đọc được (YYYY-MM-DD hoặc ISO 8601)", "invalid_range");
  if (b < a) throw invalidAstro("range_end phải sau range_start", "range_inverted");
  if ((b - a) / DAY_MS > TIMELINE_MAX_DAYS) throw invalidAstro(`Khoảng timeline tối đa ${TIMELINE_MAX_DAYS} ngày`, "range_too_long");
  const mode = str(i.input.mode, 20) || "month";
  const payload: Obj = { natal, mode, range_start: rs, range_end: re, include_houses: Object.prototype.hasOwnProperty.call(i.input, "include_houses") ? phpBool(i.input.include_houses) : true };
  for (const k of ["transit_categories", "transit_planets", "natal_points", "aspect_types"]) {
    const v = i.input[k];
    if (!Array.isArray(v) || v.length === 0) continue;
    if (v.length > 40 || !v.every((x: unknown) => typeof x === "string" && x.length <= 40)) throw invalidAstro(`${k} phải là mảng ≤ 40 chuỗi ngắn`, `invalid_${k}`);
    payload[k] = [...v];
  }
  if (isObj(i.input.orb_settings)) {
    if (JSON.stringify(i.input.orb_settings).length > 4096) throw invalidAstro("orb_settings quá lớn (> 4 KB)", "orb_settings_too_large");
    payload.orb_settings = i.input.orb_settings;
  }
  return payload;
}

const BAZI_BOOL = ["true_solar_time", "include_luck_pillars", "include_yearly_fleeting", "include_naying", "include_god", "interpretation"];
function parseBazi(i: AstroInput): BaziArgs {
  const gender = str(i.input.gender, 16).toLowerCase() || "unknown";
  if (!["male", "female", "unknown"].includes(gender)) throw invalidAstro("gender phải là male | female | unknown", "invalid_gender");
  const optIns: Obj = {};
  if (has(i.input.calendar_type)) {
    const c = str(i.input.calendar_type, 10).toLowerCase();
    if (c !== "solar" && c !== "lunar") throw invalidAstro("calendar_type phải là solar | lunar", "invalid_calendar_type");
    optIns.calendar_type = c;
  }
  for (const k of BAZI_BOOL) {
    if (!has(i.input[k])) continue;
    if (typeof i.input[k] !== "boolean") throw invalidAstro(`${k} phải là true/false`, `invalid_${k}`);
    optIns[k] = i.input[k];
  }
  return { birth: parseBirth(i.input), gender, optIns };
}

const PERSON_KEYS = ["year", "month", "date", "hours", "minutes", "seconds", "latitude", "longitude", "timezone"] as const;
function person(v: unknown, label: string): Obj {
  if (!isObj(v) || Object.keys(v).length === 0) throw invalidAstro("male and female birth data required.", "invalid_param");
  const out: Obj = {};
  for (const k of PERSON_KEYS) {
    const n = typeof v[k] === "number" ? v[k] : typeof v[k] === "string" && v[k].trim() !== "" ? Number(v[k]) : NaN;
    if (!Number.isFinite(n)) throw invalidAstro(`${label}.${k} phải là số`, "invalid_param");
    out[k] = n;
  }
  if (out.month < 1 || out.month > 12 || out.date < 1 || out.date > 31 || out.year < 1000 || out.year > 3000) throw invalidAstro(`${label}: ngày sinh ngoài khoảng`, "invalid_param");
  if (Math.abs(out.latitude) > 90 || Math.abs(out.longitude) > 180 || Math.abs(out.timezone) > 15) throw invalidAstro(`${label}: toạ độ / múi giờ ngoài khoảng`, "invalid_param");
  return out;
}
function parseAshtakoot(i: AstroInput): AshtakootArgs {
  const config: Obj = {};
  if (isObj(i.input.config)) {
    for (const k of ["observation_point", "language", "ayanamsha"]) {
      const v = (i.input.config as Obj)[k];
      if (has(v)) {
        if (typeof v !== "string" || v.length > 40) throw invalidAstro(`config.${k} phải là chuỗi ngắn`, "invalid_param");
        config[k] = v;
      }
    }
  }
  return { male: person(i.input.male, "male"), female: person(i.input.female, "female"), config };
}

/** 16 op R4b. `h` = hàm của gateway.ts (runChain, annotateForced). */
export function makeR4bOps(h: R4bHelpers): AstroOpDef[] {
  const birthOp = (path: string, tool: AstroOpDef["tool"], id: string, family: AstroFamily, run: (m: AstroMeter, b: Birth) => Promise<Obj>): AstroOpDef =>
    ({ id: path, path, method: "POST", tool, parse: (i: AstroInput) => parseBirth(i.input), exec: forced<Birth>(h, id, family, run) });
  return [
    // western - FAA2 (ép, không dự phòng)
    { id: "western/transits/timeline", path: "western/transits/timeline", method: "POST", tool: "astro_transit", parse: parseTimeline, exec: forced<Obj>(h, FAA_WESTERN_ID, "faa", (m, p) => faaTimeline(m, p)) },
    { id: "western/transit-range", path: "western/transit-range", method: "POST", tool: "astro_transit", parse: parseRange, exec: forced<RangeArgs>(h, FAA2_ID, "faa2", (m, p) => faa2TransitRange(m, p)) },
    birthOp("western/chart-svg", "astro_chart", FAA2_ID, "faa2", faa2ChartSvg),
    { id: "western/synastry", path: "western/synastry", method: "POST", tool: "astro_compat", parse: parseProPair, exec: forced<ProArgs>(h, FAA2_ID, "faa2", (m, p) => faa2Synastry(m, p)) },
    { id: "western/composite", path: "western/composite", method: "POST", tool: "astro_compat", parse: parseProPair, exec: forced<ProArgs>(h, FAA2_ID, "faa2", (m, p) => faa2Composite(m, p)) },
    { id: "western/solar-return", path: "western/solar-return", method: "POST", tool: "astro_chart", parse: (i: AstroInput) => parseReturn(i, false), exec: forced<ReturnArgs>(h, FAA2_ID, "faa2", (m, p) => faa2SolarReturn(m, p)) },
    { id: "western/lunar-return", path: "western/lunar-return", method: "POST", tool: "astro_chart", parse: (i: AstroInput) => parseReturn(i, true), exec: forced<ReturnArgs>(h, FAA2_ID, "faa2", (m, p) => faa2LunarReturn(m, p)) },
    // vedic - FAA2
    birthOp("vedic/faa2/planets", "astro_chart", FAA2_VEDIC_ID, "faa2", faa2VedicPlanetsOp),
    birthOp("vedic/faa2/extended", "astro_chart", FAA2_VEDIC_ID, "faa2", faa2VedicExtendedOp),
    birthOp("vedic/faa2/navamsa", "astro_chart", FAA2_VEDIC_ID, "faa2", faa2VedicNavamsaOp),
    birthOp("vedic/faa2/full", "astro_chart", FAA2_VEDIC_ID, "faa2", faa2VedicFullOp),
    // vedic - FAA v2
    { id: "vedic/calculate", path: "vedic/calculate", method: "POST", tool: "astro_chart", parse: parseFaaVedic, exec: forced<FaaVedicArgs>(h, FAA_VEDIC_ID, "faa", (m, p) => faaVedicCalc(m, p)) },
    { id: "vedic/dasha", path: "vedic/dasha", method: "POST", tool: "astro_chart", parse: parseFaaVedic, exec: forced<FaaVedicArgs>(h, FAA_VEDIC_ID, "faa", (m, p) => faaVedicDasha(m, p)) },
    { id: "vedic/gochar", path: "vedic/gochar", method: "POST", tool: "astro_transit", parse: parseFaaVedic, exec: forced<FaaVedicArgs>(h, FAA_VEDIC_ID, "faa", (m, p) => faaVedicGochar(m, p)) },
    // chinese + match
    { id: "chinese/bazi", path: "chinese/bazi", method: "POST", tool: "astro_chart", parse: parseBazi, exec: forced<BaziArgs>(h, FAA_CHINESE_ID, "faa", (m, p) => faaBaziOp(m, p)) },
    // Hub trả kết quả provider NGUYÊN (không gắn fallback_chain) - chỉ thêm latency_ms
    { id: "match/ashtakoot-score", path: "match/ashtakoot-score", method: "POST", tool: "astro_compat", parse: parseAshtakoot, exec: forced<AshtakootArgs>(h, FAA2_ID, "faa2", (m, p) => faa2Ashtakoot(m, p), (resp, startedAt) => ({ ...resp, latency_ms: Date.now() - startedAt })) },
  ];
}

