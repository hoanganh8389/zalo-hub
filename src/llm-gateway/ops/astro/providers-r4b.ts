/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: các lời gọi nhà cung cấp còn lại của cổng chiêm tinh (FAA2 western / vedic, FAA vedic / chinese / timeline)
//
// Mỗi hàm nhận `meter` (http.ts đếm lời gọi + trần 120 lời gọi / op) và trả ĐÚNG envelope Hub chưa gắn fallback_chain / latency_ms (ops-r4b.ts gắn).
// Hub dùng ĐÚNG MỘT nhà cung cấp cho các route này (live_handler_v2: không dự phòng). FAA2 = western/{transit-range, chart-svg, synastry, composite, solar-return, lunar-return},
// match/ashtakoot-score, vedic/faa2/*; FAA = western/transits/timeline, vedic/{calculate,dasha,gochar}, chinese/bazi. Nhà cung cấp cũ (freeastrology / freeastroapi / local) KHÔNG port.
import { OpsError } from "../common.js";
import { astroTimeoutS } from "./config.js";
import { calcTransitAspects, enrichForming } from "./aspects.js";
import { AstroMeter, faa2Post, faaRequest, isBudgetStop } from "./http.js";
import { faa2NatalPayload, faa2Natal, faa2Transit, FAA2_ID } from "./providers-faa2.js";
import { FAA_WESTERN_ID } from "./providers-faa.js";
import { parseBirth, round, type Birth } from "./normalize.js";
import { faaBazi, faaVedicCalculate, faa2VedicExtended, faa2VedicNavamsa, faa2VedicPlanets, mergeVedicExtended } from "./normalize-vedic.js";
import { buildMidpointChart, calcAspectsBetween, chartMin, createLocalInstant, fmtUtc, fmtWall, houseOverlay, instantToLocal, lunarShiftMinutes, planetDegreeByKey, scoreSynastry, solarShiftMinutes, type Loc, type Subject, angleDiff, daysInMonth } from "./pro-charts.js";

type Obj = Record<string, any>;

export const FAA2_VEDIC_ID = "faa2_vedic";
export const FAA_VEDIC_ID = "faa_vedic";
export const FAA_CHINESE_ID = "faa_chinese";
export const FAA_TIMELINE_PATH = "/api/v1/western/transits/timeline";
export const FAA_VEDIC_PATH = { calculate: "/api/v2/vedic/calculate", dasha: "/api/v2/vedic/dasha", gochar: "/api/v2/vedic/gochar" } as const;
export const FAA_BAZI_PATH = "/api/v1/chinese/bazi";
export const FAA2_VEDIC_PATH = { planets: "planets", extended: "planets/extended", navamsa: "navamsa-chart-info" } as const;
/** Trần cứng: SVG nội tuyến / URL trả về */
export const MAX_SVG_CHARS = 2_000_000;

const DAY_MS = 86_400_000;
const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

// ── FAA2 western: transit-range ────────────────────────────────────────────────────────────────────────────────────────────────
export type RangeArgs = { startRaw: string; startMs: number; numDays: number; natalPlanets: unknown; outerOnly: boolean; orbOverrides: Obj };

/**
 * Ảnh chụp bầu trời MỖI NGÀY (tuần tự, ≤ 90 ngày) + aspect transit × natal tính tại cell (aspects.ts). Ngày lỗi bị bỏ qua (kết quả một phần tốt hơn không có gì, như Hub);
 * 3 ngày lỗi LIÊN TIẾP hoặc không ngày nào thành công ⇒ ném lỗi nhà cung cấp (Hub quét hết 90 ngày lỗi rồi trả mảng rỗng). KHÔNG đệm (cell không đệm kết quả chuyển vận).
 */
export async function faa2TransitRange(meter: AstroMeter, a: RangeArgs): Promise<Obj> {
  const hasNatal = Array.isArray(a.natalPlanets) ? a.natalPlanets.length > 0 : !!a.natalPlanets && typeof a.natalPlanets === "object" && Object.keys(a.natalPlanets).length > 0;
  const daily: Obj[] = [];
  let prev: ReturnType<typeof calcTransitAspects> = [];
  let fails = 0;
  let lastErr: unknown;
  for (let i = 0; i < a.numDays; i++) {
    const date = ymd(a.startMs + i * DAY_MS);
    let snap: Obj;
    try {
      snap = await faa2Transit(meter, date);
      fails = 0;
    } catch (err) {
      if (!(err instanceof OpsError) || isBudgetStop(err)) throw err;
      lastErr = err;
      if (++fails >= 3) throw err;
      continue;
    }
    const raw = snap.planets_raw;
    let aspects: ReturnType<typeof calcTransitAspects> = [];
    if (hasNatal) {
      aspects = calcTransitAspects(raw, a.natalPlanets, a.orbOverrides, a.outerOnly);
      if (prev.length > 0) aspects = enrichForming(aspects, prev);
    }
    daily.push({ date, transit_planets: snap.planets, aspects, aspects_count: aspects.length });
    prev = aspects;
  }
  if (daily.length === 0 && lastErr) throw lastErr;
  return {
    success: true,
    provider: FAA2_ID,
    kind: "transit_range",
    start_date: a.startRaw,
    end_date: daily.length > 0 ? daily[daily.length - 1]!.date : a.startRaw,
    days_count: daily.length,
    daily,
    outer_only: a.outerOnly,
    _debug: { api_calls: meter.calls, cache_hits: 0 },
    limitations: {
      no_speed: "forming/separating is heuristic (prev-day orb compare, no speed field)",
      moon: "Moon (13 deg/day) may miss aspects between noon snapshots",
      exact_time: "Exact hit time: ±12h (UTC noon sampling)",
      cache_shared: "Positions are geocentric (universal) - not per-coachee",
    },
  };
}

// ── FAA2 western: chart-svg ────────────────────────────────────────────────────────────────────────────────────────────────────
const WHEEL_ASPECTS = ["Conjunction", "Opposition", "Trine", "Square", "Sextile", "Semi-Sextile", "Quintile", "Quincunx", "Sesquiquadrate"];
const WHEEL_LINE_COLORS: Obj = {
  Conjunction: "#558B6E", Opposition: "#88A09E", Square: "#704C5E", Trine: "#B88C9E", Sextile: "#F1C8DB", "Semi-Sextile": "#A799B7", Quintile: "#9888A5", Quincunx: "#49306B", Sesquiquadrate: "#E1CDB5",
};
const WHEEL_ORBS: Obj = { Conjunction: 3, Opposition: 5, Trine: 5, Square: 5, Sextile: 5, "Semi-Sextile": 5, Quintile: 5, Quincunx: 5, Sesquiquadrate: 5 };

/** Payload bánh xe (tối màu, mọi aspect chính): MỌI tuỳ chỉnh nằm TRONG config{} (FIX-4 của Hub) */
export function faa2WheelPayload(b: Birth): Obj {
  const base = faa2NatalPayload(b);
  base.config = {
    ...base.config,
    exclude_planets: [],
    allowed_aspects: WHEEL_ASPECTS,
    aspect_line_colors: WHEEL_LINE_COLORS,
    wheel_chart_colors: { zodiac_sign_background_color: "#303036", chart_background_color: "#303036", zodiac_signs_text_color: "#FFFFFF", dotted_line_color: "#FFFAFF", planets_icon_color: "#FFFAFF" },
    orb_values: WHEEL_ORBS,
  };
  return base;
}

/** POST western/natal-wheel-chart → `output` = URL SVG (S3) hoặc SVG nội tuyến; rỗng / không phải chuỗi / quá 2 M ký tự ⇒ 502 */
export async function faa2ChartSvg(meter: AstroMeter, b: Birth): Promise<Obj> {
  const res = await faa2Post(meter, "western/natal-wheel-chart", faa2WheelPayload(b), astroTimeoutS());
  const url = typeof res.output === "string" ? res.output : "";
  if (url === "") throw new OpsError(502, "provider_error", "freeastrologyapi.com natal-wheel-chart trả rỗng");
  if (url.length > MAX_SVG_CHARS) throw new OpsError(502, "provider_error", `freeastrologyapi.com natal-wheel-chart quá lớn (> ${MAX_SVG_CHARS} ký tự)`);
  return { success: true, url, _source: "faa2_natal_wheel_chart" };
}

// ── FAA2 western: biểu đồ PRO ──────────────────────────────────────────────────────────────────────────────────────────────────
const birthInputOf = (name: string, y: number, mo: number, d: number, h: number, mi: number, loc: Loc, houseSystem: string): Obj => ({
  name, year: y, month: mo, day: d, hour: h, minute: mi, lat: loc.lat, lng: loc.lon, tz_str: loc.tz, house_system: houseSystem,
});
const natalOf = (meter: AstroMeter, input: Obj): Promise<Obj> => faa2Natal(meter, parseBirth(input));
const subjectNatal = (meter: AstroMeter, s: Subject, hs: string): Promise<Obj> => natalOf(meter, birthInputOf(s.name, s.year, s.month, s.day, s.hour, s.minute, { lat: s.lat, lon: s.lon, tz: s.tz }, hs));
const wallNatal = (meter: AstroMeter, instant: number, loc: Loc, name: string, hs: string): Promise<Obj> => {
  const w = instantToLocal(instant, loc.tz);
  return natalOf(meter, birthInputOf(name, w.y, w.mo, w.d, w.h, w.mi, loc, hs));
};

export type ProArgs = { a: Subject; b: Subject; houseSystem: string; orbProfile: string; overlay: boolean };

export async function faa2Synastry(meter: AstroMeter, p: ProArgs): Promise<Obj> {
  const chartA = await subjectNatal(meter, p.a, p.houseSystem);
  const chartB = await subjectNatal(meter, p.b, p.houseSystem);
  const cross = [
    ...calcAspectsBetween(chartA.planets, chartB.planets, p.orbProfile, "A", "B"),
    ...calcAspectsBetween(chartB.planets, chartA.planets, p.orbProfile, "B", "A"),
  ].sort((x, y) => (x.orb ?? 999) - (y.orb ?? 999));
  return {
    success: true,
    chart_type: "synastry",
    provider: FAA2_ID,
    model: "faa2+bizcity-pro-engine-v1",
    data: {
      subject_a: { name: p.a.name },
      subject_b: { name: p.b.name },
      subject_a_chart: chartMin(chartA),
      subject_b_chart: chartMin(chartB),
      cross_aspects: cross,
      house_overlay: p.overlay ? { b_in_a: houseOverlay(chartA, chartB), a_in_b: houseOverlay(chartB, chartA) } : [],
      compatibility_score: scoreSynastry(cross),
      orb_profile: p.orbProfile,
    },
    cache: { hit: false },
  };
}

export async function faa2Composite(meter: AstroMeter, p: ProArgs): Promise<Obj> {
  const chartA = await subjectNatal(meter, p.a, p.houseSystem);
  const chartB = await subjectNatal(meter, p.b, p.houseSystem);
  const mid = buildMidpointChart(chartA, chartB, p.orbProfile);
  return {
    success: true,
    chart_type: "composite",
    provider: FAA2_ID,
    model: "faa2+bizcity-pro-engine-v1",
    data: { subject_a: { name: p.a.name }, subject_b: { name: p.b.name }, composite_chart: mid.chart, midpoint_trace: mid.trace, orb_profile: p.orbProfile },
    cache: { hit: false },
  };
}

export type ReturnArgs = { subject: Subject; targetYear: number; targetMonth: number; houseSystem: string; searchDays: number; loc: Loc };

const returnEnvelope = (type: "solar" | "lunar", p: ReturnArgs, finalInstant: number, trace: Obj, returnChart: Obj, birth: Obj): Obj => {
  const w = instantToLocal(finalInstant, p.loc.tz);
  return {
    success: true,
    chart_type: `${type}_return`,
    provider: FAA2_ID,
    model: "faa2+bizcity-pro-engine-v1",
    data: {
      return_type: type,
      target_year: p.targetYear,
      ...(type === "lunar" ? { target_month: p.targetMonth } : {}),
      return_datetime_local: fmtWall(w),
      return_datetime_utc: fmtUtc(finalInstant),
      search_trace: trace,
      return_chart: chartMin(returnChart),
      return_to_natal_aspects: calcAspectsBetween(returnChart.planets, birth.planets, "tight", "return", "natal"),
    },
    cache: { hit: false },
  };
};

/** Neo = sinh nhật năm mục tiêu + MỘT bước hiệu chỉnh theo tốc độ Mặt Trời trung bình (3 natal = 9 lời gọi) */
export async function faa2SolarReturn(meter: AstroMeter, p: ReturnArgs): Promise<Obj> {
  const s = p.subject;
  const birth = await subjectNatal(meter, s, p.houseSystem);
  const safeDay = Math.min(s.day, daysInMonth(p.targetYear, s.month));
  const anchor = createLocalInstant(p.targetYear, s.month, safeDay, s.hour, s.minute, p.loc.tz);
  const anchorChart = await wallNatal(meter, anchor, p.loc, s.name, p.houseSystem);
  const natalSun = planetDegreeByKey(birth.planets, "sun");
  const anchorSun = planetDegreeByKey(anchorChart.planets, "sun");
  let shift = 0;
  let final = anchor;
  if (natalSun !== null && anchorSun !== null) {
    shift = solarShiftMinutes(natalSun, anchorSun, p.searchDays);
    if (Math.abs(shift) >= 5) final = anchor + shift * 60_000;
  }
  const ret = await wallNatal(meter, final, p.loc, s.name, p.houseSystem);
  return returnEnvelope("solar", p, final, { method: "birthday_anchor_plus_solar_speed_correction", search_window_days: p.searchDays, shift_minutes: shift }, ret, birth);
}

/** Quét Mặt Trăng từng ngày quanh tháng mục tiêu (≤ 92 ngày ⇒ ≤ ~101 lời gọi, dưới trần 120) + hiệu chỉnh theo tốc độ Mặt Trăng trung bình */
export async function faa2LunarReturn(meter: AstroMeter, p: ReturnArgs): Promise<Obj> {
  const s = p.subject;
  const birth = await subjectNatal(meter, s, p.houseSystem);
  const natalMoon = planetDegreeByKey(birth.planets, "moon");
  if (natalMoon === null) throw new OpsError(502, "provider_error", "Không đọc được vị trí Mặt Trăng trong natal chart", { hint: "natal_moon_missing" });
  const first = Date.UTC(p.targetYear, p.targetMonth - 1, 1);
  const next = Date.UTC(p.targetYear, p.targetMonth, 1);
  const scanStart = first - p.searchDays * DAY_MS;
  const scanEnd = next + p.searchDays * DAY_MS;
  let bestDay = "";
  let bestDiff = 999.0;
  let scanTotal = 0;
  let scanOk = 0;
  let fails = 0;
  let lastErr: unknown;
  for (let t = scanStart; t <= scanEnd; t += DAY_MS) {
    scanTotal++;
    const date = ymd(t);
    try {
      const snap = await faa2Transit(meter, date);
      fails = 0;
      scanOk++;
      const moon = planetDegreeByKey(snap.planets, "moon");
      if (moon !== null) {
        const diff = angleDiff(moon, natalMoon);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestDay = date;
        }
      }
    } catch (err) {
      if (!(err instanceof OpsError) || isBudgetStop(err)) throw err;
      lastErr = err;
      if (++fails >= 3) throw err; // Hub quét hết rồi mới báo lỗi; cell dừng sau 3 ngày lỗi liên tiếp và trả lỗi nhà cung cấp thật
    }
  }
  if (bestDay === "") throw lastErr instanceof OpsError ? lastErr : new OpsError(502, "provider_error", "Không tìm được ngày Lunar Return trong khoảng quét", { hint: "no_best_day" });
  const [by, bm, bd] = bestDay.split("-").map(Number) as [number, number, number];
  const anchor = createLocalInstant(by, bm, bd, s.hour, s.minute, p.loc.tz);
  const anchorChart = await wallNatal(meter, anchor, p.loc, s.name, p.houseSystem);
  const anchorMoon = planetDegreeByKey(anchorChart.planets, "moon");
  let shift = 0;
  let final = anchor;
  if (anchorMoon !== null) {
    shift = lunarShiftMinutes(natalMoon, anchorMoon);
    if (Math.abs(shift) >= 5) final = anchor + shift * 60_000;
  }
  const ret = await wallNatal(meter, final, p.loc, s.name, p.houseSystem);
  return returnEnvelope(
    "lunar", p, final,
    { method: "daily_moon_scan_plus_lunar_speed_correction", search_window_days: p.searchDays, scanned_days: scanTotal, scanned_success: scanOk, best_day: bestDay, best_day_diff_deg: round(bestDiff, 4), shift_minutes: shift },
    ret, birth,
  );
}

// ── FAA2: match-making/ashtakoot-score ─────────────────────────────────────────────────────────────────────────────────────────
const KOOTAMS = ["varna_kootam", "vasya_kootam", "tara_kootam", "yoni_kootam", "graha_maitri_kootam", "gana_kootam", "rasi_kootam", "nadi_kootam"];
export type AshtakootArgs = { male: Obj; female: Obj; config: Obj };

export async function faa2Ashtakoot(meter: AstroMeter, a: AshtakootArgs): Promise<Obj> {
  const payload = { male: a.male, female: a.female, config: { observation_point: "topocentric", language: "en", ayanamsha: "lahiri", ...a.config } };
  const raw = await faa2Post(meter, "match-making/ashtakoot-score", payload, astroTimeoutS());
  const out: Obj = raw.output && typeof raw.output === "object" && !Array.isArray(raw.output) ? raw.output : Array.isArray(raw.output) ? { ...raw.output } : raw;
  const total = out.total_score !== undefined && out.total_score !== null ? Number(out.total_score) : null;
  const outOf = out.out_of !== undefined && out.out_of !== null ? Number(out.out_of) : 36.0;
  const kootams: Obj = {};
  for (const k of KOOTAMS) {
    const v = out[k];
    if (v === undefined || v === null) continue;
    const o: Obj = v && typeof v === "object" ? v : {};
    kootams[k] = { out_of: Number(o.out_of ?? 0) || 0, score: Number(o.score ?? 0) || 0, bride: o.bride ?? null, groom: o.groom ?? null };
  }
  return { success: true, provider: FAA2_ID, kind: "ashtakoot", out_of: Number.isFinite(outOf) ? outOf : 36.0, total_score: total !== null && Number.isFinite(total) ? total : null, kootams, raw: out };
}

// ── FAA2 vedic ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Payload Ấn Độ: khoá `settings` (không phải `config`) + ayanamsha lahiri (sidereal) */
export const faa2VedicPayload = (b: Birth): Obj => ({
  year: b.year, month: b.month, date: b.day, hours: b.hour, minutes: b.minute, seconds: b.second, latitude: b.lat, longitude: b.lon, timezone: b.offsetHours,
  settings: { observation_point: "topocentric", ayanamsha: "lahiri", language: "en" },
});
const vedicHead = { success: true, provider: FAA2_VEDIC_ID, system: "vedic" };

export async function faa2VedicPlanetsOp(meter: AstroMeter, b: Birth): Promise<Obj> {
  const raw = await faa2Post(meter, FAA2_VEDIC_PATH.planets, faa2VedicPayload(b), astroTimeoutS());
  return { ...vedicHead, planets: faa2VedicPlanets(raw.output ?? []) };
}
export async function faa2VedicExtendedOp(meter: AstroMeter, b: Birth): Promise<Obj> {
  const raw = await faa2Post(meter, FAA2_VEDIC_PATH.extended, faa2VedicPayload(b), astroTimeoutS());
  return { ...vedicHead, extended: faa2VedicExtended(raw.output ?? []) };
}
export async function faa2VedicNavamsaOp(meter: AstroMeter, b: Birth): Promise<Obj> {
  const raw = await faa2Post(meter, FAA2_VEDIC_PATH.navamsa, faa2VedicPayload(b), astroTimeoutS());
  return { ...vedicHead, navamsa: faa2VedicNavamsa(raw.output ?? []) };
}

/** 3 lời gọi tuần tự: planets (bắt buộc) + extended + navamsa (không chí tử). `_steps` như Hub. */
export async function faa2VedicFullOp(meter: AstroMeter, b: Birth): Promise<Obj> {
  const payload = faa2VedicPayload(b);
  const t = astroTimeoutS();
  const steps: Obj[] = [];
  const timed = async <T>(key: string, fn: () => Promise<T>): Promise<{ ok: true; v: T } | { ok: false }> => {
    const t0 = Date.now();
    try {
      const v = await fn();
      steps.push({ key, ms: Date.now() - t0, ok: true, error: null });
      return { ok: true, v };
    } catch (err) {
      if (!(err instanceof OpsError) || isBudgetStop(err)) throw err;
      steps.push({ key, ms: Date.now() - t0, ok: false, error: err.message });
      if (key === "vedic_planets") throw err;
      return { ok: false };
    }
  };
  const p1 = await timed("vedic_planets", () => faa2Post(meter, FAA2_VEDIC_PATH.planets, payload, t));
  if (!p1.ok) throw new OpsError(502, "provider_error", "faa2 vedic planets thất bại"); // không tới được (timed ném) - giữ cho kiểu
  let planets = faa2VedicPlanets(p1.v.output ?? []);
  steps[0]!.count = Array.isArray(planets) ? planets.length : Object.keys(planets).length;
  const p2 = await timed("vedic_extended", () => faa2Post(meter, FAA2_VEDIC_PATH.extended, payload, t));
  let extended: Obj = {};
  if (p2.ok) {
    extended = faa2VedicExtended(p2.v.output ?? []);
    steps[1]!.count = Object.keys(extended).length;
  }
  const p3 = await timed("vedic_navamsa", () => faa2Post(meter, FAA2_VEDIC_PATH.navamsa, payload, t));
  let navamsa: Obj[] = [];
  if (p3.ok) {
    navamsa = faa2VedicNavamsa(p3.v.output ?? []);
    steps[2]!.count = navamsa.length;
  }
  if (Object.keys(extended).length > 0) planets = mergeVedicExtended(planets, extended);
  return {
    success: true,
    provider: FAA2_VEDIC_ID,
    system: "vedic",
    schema_version: "1.0",
    planets,
    extended,
    navamsa,
    _steps: steps,
    raw_provider: FAA2_VEDIC_ID,
    raw_endpoint: `${FAA2_VEDIC_PATH.planets}|${FAA2_VEDIC_PATH.extended}|${FAA2_VEDIC_PATH.navamsa}`,
  };
}

// ── FAA: vedic / bazi / timeline ───────────────────────────────────────────────────────────────────────────────────────────────
const vedicTimeout = (): number => Math.max(12, astroTimeoutS() + 4);

/** Giá trị mặc định + ghi đè của /api/v2/vedic/* (Hub: `isset($input[$k]) ? $input[$k] : $v`) */
export type FaaVedicArgs = { birth: Birth; overrides: Obj; transitDate: string; dashaLevels: number | null };
export function faaVedicPayload(a: FaaVedicArgs, today: string): Obj {
  const b = a.birth;
  const p: Obj = { year: b.year, month: b.month, day: b.day, hour: b.hour, minute: b.minute, lat: b.lat, lng: b.lon, tz_str: b.tzStr };
  if (b.city) p.city = b.city;
  const defaults: Obj = {
    ayanamsha: "lahiri", house_system: "whole_sign", node_type: "mean", vargas: [1, 9, 10, 60], include_yogas: true, include_panchang: true, include_shadbala: true,
    include_ashtakavarga: true, dasha_levels: 3, reference_date: today,
  };
  for (const [k, v] of Object.entries(defaults)) p[k] = a.overrides[k] !== undefined && a.overrides[k] !== null ? a.overrides[k] : v;
  for (const k of ["interpretation", "language", "precision"]) if (a.overrides[k] !== undefined && a.overrides[k] !== null) p[k] = a.overrides[k];
  return p;
}
const todayUtc = (): string => new Date().toISOString().slice(0, 10);

export async function faaVedicCalc(meter: AstroMeter, a: FaaVedicArgs): Promise<Obj> {
  const raw = await faaRequest(meter, "POST", FAA_VEDIC_PATH.calculate, faaVedicPayload(a, todayUtc()), { timeoutS: vedicTimeout() });
  return { ...faaVedicCalculate(raw), success: true, provider: FAA_VEDIC_ID };
}
export async function faaVedicDasha(meter: AstroMeter, a: FaaVedicArgs): Promise<Obj> {
  const payload = faaVedicPayload(a, todayUtc());
  payload.dasha_levels = a.dashaLevels ?? 3;
  const raw = await faaRequest(meter, "POST", FAA_VEDIC_PATH.dasha, payload, { timeoutS: vedicTimeout() });
  return { success: true, provider: FAA_VEDIC_ID, system: "vedic", kind: "dasha", schema_version: "2.0", raw_endpoint: FAA_VEDIC_PATH.dasha, dasha: raw.dasha ?? raw.vimshottari ?? raw, raw };
}
export async function faaVedicGochar(meter: AstroMeter, a: FaaVedicArgs): Promise<Obj> {
  const payload = faaVedicPayload(a, todayUtc());
  payload.transit_date = a.transitDate || todayUtc();
  const raw = await faaRequest(meter, "POST", FAA_VEDIC_PATH.gochar, payload, { timeoutS: vedicTimeout() });
  return { success: true, provider: FAA_VEDIC_ID, system: "vedic", kind: "gochar", schema_version: "2.0", raw_endpoint: FAA_VEDIC_PATH.gochar, raw };
}

export type BaziArgs = { birth: Birth; gender: string; optIns: Obj };
export function faaBaziPayload(a: BaziArgs): Obj {
  const b = a.birth;
  const p: Obj = { name: b.name || "BizCity User", gender: a.gender, year: b.year, month: b.month, day: b.day, hour: b.hour, minute: b.minute, lat: b.lat, lng: b.lon, tz_str: b.tzStr };
  if (b.city) p.city = b.city;
  if (b.country) p.country = b.country;
  return { ...p, ...a.optIns };
}
export async function faaBaziOp(meter: AstroMeter, a: BaziArgs): Promise<Obj> {
  const raw = await faaRequest(meter, "POST", FAA_BAZI_PATH, faaBaziPayload(a), { timeoutS: Math.max(8, astroTimeoutS()) });
  return { ...faaBazi(raw), success: true, provider: FAA_CHINESE_ID };
}

/** Timeline Gantt (FAA, gói cao): payload `natal` phẳng + khoảng + bộ lọc. Phản hồi trả gần nguyên văn. */
export async function faaTimeline(meter: AstroMeter, payload: Obj): Promise<Obj> {
  const raw = await faaRequest(meter, "POST", FAA_TIMELINE_PATH, payload, { timeoutS: Math.max(20, astroTimeoutS() * 2) });
  const transits: unknown[] = Array.isArray(raw.transits) ? raw.transits : raw.transits && typeof raw.transits === "object" ? Object.values(raw.transits) : [];
  return {
    success: true,
    provider: FAA_WESTERN_ID,
    system: "western",
    endpoint: "transits_timeline",
    meta: raw.meta && typeof raw.meta === "object" ? raw.meta : {},
    input: raw.input && typeof raw.input === "object" ? raw.input : {},
    transits,
    count: transits.length,
  };
}
