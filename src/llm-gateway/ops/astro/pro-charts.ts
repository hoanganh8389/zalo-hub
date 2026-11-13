/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: các phép tính THUẦN của biểu đồ PRO (synastry · composite · solar / lunar return) của Hub
//
// Cổng Astro_Provider_FAA2_Western (PHASE-A5) sang TypeScript: hồ sơ orb, điểm tương hợp, house overlay, biểu đồ điểm giữa, dịch giờ về chuẩn và đọc `subject` / `return_location`.
// KHÔNG mạng, KHÔNG DB - phần gọi FAA2 (natal ×N, quét Mặt Trăng) nằm ở providers-r4b.ts.
import { OpsError } from "../common.js";
import {
  big3, degreesToDms, invalidAstro, round, signEnFromKey, signKeyFromIndex, signViFromKey, planetVi, aspectKeyOf, aspectViOf, zoneOffsetMinutes,
} from "./normalize.js";

type Obj = Record<string, any>;

const ALLOWED = ["sun", "moon", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune", "pluto", "ascendant", "midheaven"] as const;
const PRO_ANGLES: Record<string, number> = { Conjunction: 0, Opposition: 180, Trine: 120, Square: 90, Sextile: 60, Quincunx: 150 };
const PRO_WEIGHTS: Record<string, number> = { Conjunction: 1.6, Trine: 1.8, Sextile: 1.2, Opposition: -1.5, Square: -1.7, Quincunx: -0.8 };

const fl = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : 0);
const isNum = (v: unknown): boolean => (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
const ucfirst = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** (bool) của PHP trên giá trị JSON: false · 0 · "" · "0" · null · [] là false */
export function phpBool(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === "" || v === "0") return false;
  if (Array.isArray(v) && v.length === 0) return false;
  return true;
}

// ── góc ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function norm360(deg: number): number {
  const n = deg % 360;
  return n < 0 ? n + 360 : n;
}
/** Hiệu góc trong [0..180] */
export function angleDiff(a: number, b: number): number {
  const d = Math.abs(norm360(a) - norm360(b));
  return d > 180 ? 360 - d : d;
}
/** Hiệu có dấu ngắn nhất trong [-180..180] */
export const signedAngleDelta = (from: number, to: number): number => ((to - from + 540) % 360) - 180;
/** Điểm giữa theo vòng tròn */
export function midpointDegree(a: number, b: number): number {
  const x = norm360(a);
  const y = norm360(b);
  return Math.abs(x - y) <= 180 ? norm360((x + y) / 2) : norm360((x + y + 360) / 2);
}

export const planetDegreeByKey = (planets: unknown, key: string): number | null => {
  for (const p of Array.isArray(planets) ? planets : []) {
    if (!p || typeof p !== "object") continue;
    if (String((p as Obj).key ?? "") !== key) continue;
    if (isNum((p as Obj).absolute_degree)) return fl((p as Obj).absolute_degree);
    if (isNum((p as Obj).fullDegree)) return fl((p as Obj).fullDegree);
  }
  return null;
};

// ── hồ sơ orb + điểm ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export function orbProfileValues(profile: string): Record<string, number> {
  const p = profile.trim().toLowerCase();
  if (p === "tight") return { Conjunction: 5.0, Opposition: 5.0, Trine: 4.0, Square: 4.0, Sextile: 3.0, Quincunx: 2.0 };
  if (p === "wide") return { Conjunction: 9.0, Opposition: 9.0, Trine: 8.0, Square: 8.0, Sextile: 6.0, Quincunx: 4.0 };
  return { Conjunction: 7.0, Opposition: 7.0, Trine: 6.0, Square: 6.0, Sextile: 4.5, Quincunx: 3.0 };
}

/** Aspect giữa hai bộ hành tinh CHUẨN (key + absolute_degree); mỗi cặp lấy aspect có orb nhỏ nhất; sắp orb tăng (ổn định) */
export function calcAspectsBetween(left: unknown, right: unknown, orbProfile: string, leftTag: string, rightTag: string): Obj[] {
  const orbs = orbProfileValues(orbProfile);
  const out: Obj[] = [];
  for (const lp of Array.isArray(left) ? left : []) {
    if (!lp || typeof lp !== "object") continue;
    const lkey = String(lp.key ?? "");
    if (!(ALLOWED as readonly string[]).includes(lkey)) continue;
    if (lp.absolute_degree === undefined || lp.absolute_degree === null) continue;
    const ldeg = fl(lp.absolute_degree);
    for (const rp of Array.isArray(right) ? right : []) {
      if (!rp || typeof rp !== "object") continue;
      const rkey = String(rp.key ?? "");
      if (!(ALLOWED as readonly string[]).includes(rkey)) continue;
      if (rp.absolute_degree === undefined || rp.absolute_degree === null) continue;
      const rdeg = fl(rp.absolute_degree);
      if (leftTag === rightTag && lkey === rkey) continue;
      const diff = angleDiff(ldeg, rdeg);
      let best: Obj | null = null;
      for (const [name, angle] of Object.entries(PRO_ANGLES)) {
        const limit = orbs[name] ?? 4.0;
        const dev = Math.abs(diff - angle);
        if (dev <= limit && (best === null || dev < best.orb)) {
          const key = aspectKeyOf(name);
          best = { aspect: name, aspect_key: key, aspect_vi: aspectViOf(key), orb: round(dev, 3), orb_limit: limit, weight: PRO_WEIGHTS[name] ?? 0.0, angle };
        }
      }
      if (best) {
        out.push({
          left_tag: leftTag,
          right_tag: rightTag,
          planet_left: String(lp.name_en ?? ucfirst(lkey)),
          planet_right: String(rp.name_en ?? ucfirst(rkey)),
          left_key: lkey,
          right_key: rkey,
          aspect: best.aspect,
          aspect_key: best.aspect_key,
          aspect_vi: best.aspect_vi,
          orb: best.orb,
          orb_limit: best.orb_limit,
          weight: best.weight,
          exact_degree: round(diff, 3),
          left_degree: round(ldeg, 4),
          right_degree: round(rdeg, 4),
        });
      }
    }
  }
  return out.sort((a, b) => a.orb - b.orb);
}

/** Điểm tương hợp synastry: 50 + Σ weight × 4 × (1 - orb/limit), kẹp 0..100 */
export function scoreSynastry(aspects: Obj[]): Obj {
  let score = 50.0;
  for (const a of aspects) {
    const weight = fl(a.weight ?? 0);
    const orb = fl(a.orb ?? 0);
    const limit = Math.max(0.0001, a.orb_limit === undefined ? 1.0 : fl(a.orb_limit));
    const force = Math.max(0.0, 1.0 - orb / limit);
    score += weight * 4.0 * force;
  }
  if (score < 0) score = 0;
  if (score > 100) score = 100;
  let label = "Balanced";
  if (score >= 75) label = "Very Strong";
  else if (score >= 62) label = "Strong";
  else if (score <= 35) label = "Challenging";
  return { total: round(score, 1), out_of: 100, label, aspect_count: aspects.length };
}

// ── house overlay ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Nhà chứa một độ (1..12); thiếu đủ 12 cusp ⇒ 0 */
export function locateHouse(degree: number, houses: unknown): number {
  const deg = norm360(degree);
  const cusp = new Map<number, number>();
  for (const h of Array.isArray(houses) ? houses : []) {
    if (!h || typeof h !== "object") continue;
    const hn = Math.trunc(fl(h.house ?? 0));
    if (hn < 1 || hn > 12) continue;
    const cd = h.cusp_degree !== undefined && h.cusp_degree !== null ? fl(h.cusp_degree) : fl(h.degree ?? 0);
    cusp.set(hn, norm360(cd));
  }
  if (cusp.size < 12) return 0;
  for (let i = 1; i <= 12; i++) {
    const next = i === 12 ? 1 : i + 1;
    const start = cusp.get(i);
    const end = cusp.get(next);
    if (start === undefined || end === undefined) continue;
    if (start <= end) {
      if (deg >= start && deg < end) return i;
    } else if (deg >= start || deg < end) return i;
  }
  return 12;
}

/** Hành tinh của `other` rơi vào nhà nào của `base` */
export function houseOverlay(base: Obj, other: Obj): Obj[] {
  const houses = Array.isArray(base.houses) ? base.houses : [];
  const planets = Array.isArray(other.planets) ? other.planets : [];
  if (houses.length === 0 || planets.length === 0) return [];
  const out: Obj[] = [];
  for (const p of planets) {
    if (!p || typeof p !== "object" || p.absolute_degree === undefined || p.absolute_degree === null) continue;
    const deg = fl(p.absolute_degree);
    const house = locateHouse(deg, houses);
    if (house <= 0) continue;
    out.push({ planet: String(p.name_en ?? ucfirst(String(p.key ?? ""))), planet_key: String(p.key ?? ""), house, degree: round(deg, 4) });
  }
  return out.sort((a, b) => (a.house === b.house ? (a.planet < b.planet ? -1 : a.planet > b.planet ? 1 : 0) : a.house - b.house));
}

// ── composite (điểm giữa) ────────────────────────────────────────────────────────────────────────────────────────────────────
export function buildMidpointChart(chartA: Obj, chartB: Obj, orbProfile: string): { chart: Obj; trace: Obj[] } {
  const mapOf = (c: Obj): Map<string, Obj> => {
    const m = new Map<string, Obj>();
    for (const p of Array.isArray(c.planets) ? c.planets : []) if (p && typeof p === "object" && p.key) m.set(String(p.key), p);
    return m;
  };
  const mapA = mapOf(chartA);
  const mapB = mapOf(chartB);
  const mid: Obj[] = [];
  const trace: Obj[] = [];
  for (const key of ALLOWED) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (!a || !b) continue;
    if (a.absolute_degree === undefined || a.absolute_degree === null || b.absolute_degree === undefined || b.absolute_degree === null) continue;
    const da = fl(a.absolute_degree);
    const db = fl(b.absolute_degree);
    const m = midpointDegree(da, db);
    const signNum = Math.min(12, Math.max(1, Math.floor(m / 30) + 1));
    const signKey = signKeyFromIndex(signNum);
    const signDeg = m - (signNum - 1) * 30;
    mid.push({
      key,
      name_en: String(a.name_en ?? ucfirst(key)),
      name_vi: planetVi(key),
      sign_key: signKey,
      sign_en: signEnFromKey(signKey),
      sign_vi: signViFromKey(signKey),
      sign_number: signNum,
      sign_degree: round(signDeg, 4),
      absolute_degree: round(m, 4),
      house: 0,
      retrograde: false,
      speed: null,
      degree_dms: degreesToDms(signDeg),
    });
    trace.push({ planet_key: key, a_degree: round(da, 4), b_degree: round(db, 4), mid_degree: round(m, 4) });
  }
  const housesOf = (c: Obj): Map<number, Obj> => {
    const m = new Map<number, Obj>();
    for (const h of Array.isArray(c.houses) ? c.houses : []) if (h && typeof h === "object" && h.house !== undefined && h.house !== null) m.set(Math.trunc(fl(h.house)), h);
    return m;
  };
  const hA = housesOf(chartA);
  const hB = housesOf(chartB);
  const midHouses: Obj[] = [];
  for (let i = 1; i <= 12; i++) {
    const a = hA.get(i);
    const b = hB.get(i);
    if (!a || !b) continue;
    if (a.cusp_degree === undefined || a.cusp_degree === null || b.cusp_degree === undefined || b.cusp_degree === null) continue;
    const m = midpointDegree(fl(a.cusp_degree), fl(b.cusp_degree));
    const signNum = Math.min(12, Math.max(1, Math.floor(m / 30) + 1));
    const signKey = signKeyFromIndex(signNum);
    midHouses.push({ house: i, sign_key: signKey, sign_en: signEnFromKey(signKey), sign_vi: signViFromKey(signKey), cusp_degree: round(m, 4) });
  }
  const internal: Obj[] = [];
  for (let i = 0; i < mid.length; i++) {
    for (let j = i + 1; j < mid.length; j++) {
      const pair = calcAspectsBetween([mid[i]], [mid[j]], orbProfile, "composite", "composite");
      if (pair.length > 0) internal.push(pair[0]!);
    }
  }
  internal.sort((a, b) => a.orb - b.orb);
  return { chart: { planets: mid, houses: midHouses, aspects: internal, big3: big3(mid) }, trace };
}

/** Khối biểu đồ gọn của synastry / return */
export const chartMin = (c: Obj): Obj => ({
  planets: Array.isArray(c.planets) ? c.planets : [],
  houses: Array.isArray(c.houses) ? c.houses : [],
  aspects: Array.isArray(c.aspects) ? c.aspects : [],
  big3: c.big3 ?? [],
});

// ── ngày giờ địa phương ──────────────────────────────────────────────────────────────────────────────────────────────────────
const FIXED = /^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i;
/** Múi giờ hợp lệ: IANA, `+07:00`, `UTC` */
export function validTz(tz: string): boolean {
  const t = tz.trim();
  if (!t) return false;
  if (/^(utc|gmt|z)$/i.test(t) || FIXED.test(t)) return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: t });
    return true;
  } catch {
    return false;
  }
}
export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const checkDate = (m: number, d: number, y: number): boolean => Number.isInteger(m) && Number.isInteger(d) && Number.isInteger(y) && m >= 1 && m <= 12 && y >= 1 && y <= 32767 && d >= 1 && d <= daysInMonth(y, m);

/** Giờ treo tường (y,mo,d,h,mi) ở `tz` → mốc UTC (ms) */
export function localToInstant(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  const o1 = zoneOffsetMinutes(tz, guess);
  let inst = guess - o1 * 60_000;
  const o2 = zoneOffsetMinutes(tz, inst);
  if (o2 !== o1) inst = guess - o2 * 60_000;
  return inst;
}
export type Wall = { y: number; mo: number; d: number; h: number; mi: number; s: number };
/** Mốc UTC → giờ treo tường ở `tz` */
export function instantToLocal(instant: number, tz: string): Wall {
  const l = new Date(instant + zoneOffsetMinutes(tz, instant) * 60_000);
  return { y: l.getUTCFullYear(), mo: l.getUTCMonth() + 1, d: l.getUTCDate(), h: l.getUTCHours(), mi: l.getUTCMinutes(), s: l.getUTCSeconds() };
}
const p2 = (n: number): string => String(n).padStart(2, "0");
export const fmtWall = (w: Wall): string => `${String(w.y).padStart(4, "0")}-${p2(w.mo)}-${p2(w.d)} ${p2(w.h)}:${p2(w.mi)}:${p2(w.s)}`;
export const fmtUtc = (instant: number): string => {
  const d = new Date(instant);
  return fmtWall({ y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() });
};

// ── subject / return_location ──────────────────────────────────────────────────────────────────────────────────────────────
export type Subject = { name: string; dob: string; year: number; month: number; day: number; hour: number; minute: number; lat: number; lon: number; tz: string };

const badParam = (msg: string): OpsError => invalidAstro(msg, "invalid_param");
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

/** parse_subject_payload() - lỗi ⇒ 422 invalid_request (Hub trả 200 success:false code invalid_param) */
export function parseSubject(raw: unknown, label: string): Subject {
  const r = obj(raw);
  const dob = String(typeof r.dob === "string" ? r.dob : "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw badParam(`${label}.dob phai theo dinh dang YYYY-MM-DD.`);
  const [year, month, day] = dob.split("-").map(Number) as [number, number, number];
  if (!checkDate(month, day, year)) throw badParam(`${label}.dob khong hop le.`);
  let time = String(typeof r.time === "string" ? r.time : "12:00").trim();
  if (!/^\d{1,2}:\d{2}/.test(time)) time = "12:00";
  const tp = time.split(":");
  const hour = Math.max(0, Math.min(23, Math.trunc(Number(tp[0]) || 0)));
  const minute = Math.max(0, Math.min(59, Math.trunc(Number(tp[1]) || 0)));
  const latRaw = r.lat ?? r.latitude;
  const lonRaw = r.lon ?? r.lng ?? r.longitude;
  if (!isNum(latRaw) || !isNum(lonRaw)) throw badParam(`${label}.lat/.lon khong hop le.`);
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw badParam(`${label}.lat/.lon nam ngoai bien hop le.`);
  let tz = String(r.tz ?? r.tz_str ?? "Asia/Ho_Chi_Minh").trim();
  if (tz === "") tz = "Asia/Ho_Chi_Minh";
  if (!validTz(tz)) throw badParam(`${label}.tz khong hop le.`);
  const name = String(typeof r.name === "string" ? r.name : ucfirst(label.replace(/_/g, " "))).slice(0, 120);
  return { name, dob, year, month, day, hour, minute, lat, lon, tz };
}

export type Loc = { lat: number; lon: number; tz: string };
/** parse_return_location(): không có / rỗng ⇒ dùng nơi sinh */
export function parseReturnLocation(raw: unknown, fallback: Subject): Loc {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw as Obj).length === 0) return { lat: fallback.lat, lon: fallback.lon, tz: fallback.tz };
  const r = raw as Obj;
  const latRaw = r.lat;
  const lonRaw = r.lon ?? r.lng;
  if (!isNum(latRaw) || !isNum(lonRaw)) throw badParam("return_location.lat/lon khong hop le.");
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw badParam("return_location.lat/lon nam ngoai bien hop le.");
  let tz = String(r.tz ?? r.tz_str ?? fallback.tz).trim();
  if (tz === "") tz = fallback.tz;
  if (!validTz(tz)) throw badParam("return_location.tz khong hop le.");
  return { lat, lon, tz };
}

/** Mốc địa phương hợp lệ (checkdate + múi giờ) → mốc UTC */
export function createLocalInstant(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  if (!validTz(tz)) throw badParam("Timezone khong hop le.");
  if (!checkDate(mo, d, y)) throw badParam("Ngay thang khong hop le.");
  return localToInstant(y, mo, d, h, mi, tz);
}

/** Một bước hiệu chỉnh Mặt Trời (tốc độ TB 0.985647°/ngày), kẹp ±search_days; |dịch| < 5 phút ⇒ không dịch */
export function solarShiftMinutes(natalSun: number, anchorSun: number, searchDays: number): number {
  const delta = signedAngleDelta(anchorSun, natalSun);
  let shift = round((delta / 0.985647) * 1440.0, 0);
  const max = searchDays * 24 * 60;
  if (shift > max) shift = max;
  if (shift < -max) shift = -max;
  return shift;
}
/** Một bước hiệu chỉnh Mặt Trăng (13.1764°/ngày), kẹp ±720 phút */
export function lunarShiftMinutes(natalMoon: number, anchorMoon: number): number {
  const delta = signedAngleDelta(anchorMoon, natalMoon);
  let shift = round((delta / 13.1764) * 1440.0, 0);
  if (shift > 720) shift = 720;
  if (shift < -720) shift = -720;
  return shift;
}
