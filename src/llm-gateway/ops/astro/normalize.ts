/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: chuẩn hóa đầu vào + đầu ra chiêm tinh (cổng astrology của cell)
//
// Cổng bản Hub `bizcity-llm-router/includes/astro/` (class-astro-provider-interface.php `BizCity_Astro_Normalizer`, class-astro-normalizer-v2.php,
// class-astro-provider-faa2-base.php `parse_datetime / build_natal_payload / canonical_input`) sang TypeScript, GIỮ NGUYÊN hình dạng đáp ứng để bộ chuyển
// đổi Hub và bizcoach-pro không đổi. File này THUẦN (không HTTP, không DB): R4b dùng lại cho mọi route còn lại.
//
//   parseBirth()        đầu vào sinh → giờ ĐỊA PHƯƠNG + độ lệch múi giờ (float) - FAA2 cần giờ địa phương + offset, KHÔNG phải UTC
//   parseTransitDate()  ngày chuyển vận (YYYY-MM-DD) cho ảnh chụp bầu trời geocentric
//   faa2Planets/Houses/Aspects  chuẩn hóa đầu ra json.freeastrologyapi.com (FAA2)
//   faaWesternNatal/Transits    chuẩn hóa đầu ra api.freeastroapi.com (FAA, v1)
import { createHash } from "node:crypto";
import { OpsError } from "../common.js";

type Obj = Record<string, any>;

export const invalidAstro = (message: string, hint: string): OpsError => new OpsError(422, "invalid_request", message, { hint });

// ── hằng số (chép từ BizCity_Astro_Normalizer) ───────────────────────────────────────────────────────────────────────────
export const SIGN_KEYS = ["aries", "taurus", "gemini", "cancer", "leo", "virgo", "libra", "scorpio", "sagittarius", "capricorn", "aquarius", "pisces"] as const;
export const SIGN_EN = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"] as const;
export const SIGN_VI = ["Bạch Dương", "Kim Ngưu", "Song Tử", "Cự Giải", "Sư Tử", "Xử Nữ", "Thiên Bình", "Bọ Cạp", "Nhân Mã", "Ma Kết", "Bảo Bình", "Song Ngư"] as const;

const PLANET_KEY: Record<string, string> = {
  Sun: "sun", Moon: "moon", Mercury: "mercury", Venus: "venus", Mars: "mars", Jupiter: "jupiter", Saturn: "saturn", Uranus: "uranus", Neptune: "neptune", Pluto: "pluto",
  "North Node": "north_node", NNode: "north_node", Chiron: "chiron", Ascendant: "ascendant", Midheaven: "midheaven",
};
const PLANET_VI: Record<string, string> = {
  sun: "Mặt Trời", moon: "Mặt Trăng", mercury: "Sao Thủy", venus: "Sao Kim", mars: "Sao Hỏa", jupiter: "Sao Mộc", saturn: "Sao Thổ", uranus: "Sao Thiên Vương",
  neptune: "Sao Hải Vương", pluto: "Sao Diêm Vương", north_node: "Bắc Giao Điểm", chiron: "Chiron", ascendant: "Điểm Mọc", midheaven: "Thiên Đỉnh",
};
const ASPECT_KEY: Record<string, string> = {
  Conjunction: "conjunction", Opposition: "opposition", Trine: "trine", Square: "square", Sextile: "sextile", Quincunx: "quincunx", Inconjunct: "quincunx",
  "Semi-Sextile": "semi_sextile", Quintile: "quintile", Sesquiquadrate: "sesquiquadrate", Septile: "septile", Octile: "octile", Novile: "novile",
};
const ASPECT_VI: Record<string, string> = {
  conjunction: "Hội Tụ", opposition: "Đối Diện", trine: "Tam Hợp", square: "Vuông Góc", sextile: "Lục Phân", quincunx: "Không Điều Hòa", semi_sextile: "Bán Lục Phân",
  quintile: "Ngũ Phân", sesquiquadrate: "Bán Vuông", septile: "Thất Phân",
};
/** BizCity_Transit_Aspect_Calculator::ASPECT_ANGLES */
export const ASPECT_ANGLES: Record<string, number> = {
  Conjunction: 0, Opposition: 180, Trine: 120, Square: 90, Sextile: 60, "Semi-Sextile": 30, Quincunx: 150, Sesquiquadrate: 135, Quintile: 72, "Bi-Quintile": 144,
};

/** PHP round(): nửa ra xa 0 */
export const round = (v: number, digits: number): number => {
  const f = 10 ** digits;
  const x = Math.abs(v) * f;
  const r = Math.floor(x + 0.5 + 1e-9);
  return (v < 0 ? -r : r) / f;
};

const ucfirst = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
export const planetKey = (name: string): string => PLANET_KEY[name] ?? name.toLowerCase().replace(/ /g, "_");
export const planetVi = (key: string): string => PLANET_VI[key] ?? key;
export const signKeyFromIndex = (i: number): string => SIGN_KEYS[i - 1] ?? "";
export function signKeyFromName(name: string): string {
  const idx = SIGN_EN.indexOf(ucfirst(name.trim().toLowerCase()) as (typeof SIGN_EN)[number]);
  return idx >= 0 ? SIGN_KEYS[idx]! : name.toLowerCase();
}
export const signEnFromKey = (key: string): string => {
  const i = (SIGN_KEYS as readonly string[]).indexOf(key);
  return i >= 0 ? SIGN_EN[i]! : ucfirst(key);
};
export const signViFromKey = (key: string): string => {
  const i = (SIGN_KEYS as readonly string[]).indexOf(key);
  return i >= 0 ? SIGN_VI[i]! : key;
};
export const aspectKeyOf = (name: string): string => ASPECT_KEY[name] ?? name.toLowerCase().replace(/[- ]/g, "_");
export const aspectViOf = (key: string): string => ASPECT_VI[key] ?? key;
export function degreesToDms(deg: number): string {
  const d = Math.floor(deg);
  const min = Math.floor((deg - d) * 60);
  return `${d}° ${String(min).padStart(2, "0")}'`;
}
// [2026-10-13 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: num / asRows / sstr / rawHash / mapSubject được export cho normalize-vedic.ts (không đổi hành vi)
export const num = (v: unknown, d = 0): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : d;
};
export const asRows = (v: unknown): Obj[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v as Obj) : []).filter((x): x is Obj => !!x && typeof x === "object" && !Array.isArray(x));
export const sstr = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined || typeof v === "object" ? "" : String(v));

/** big3 {sun, moon, ascendant} - phần tử cuối thắng như bản PHP */
export function big3(planets: Obj[]): Record<"sun" | "moon" | "ascendant", Obj | null> {
  const b: Record<"sun" | "moon" | "ascendant", Obj | null> = { sun: null, moon: null, ascendant: null };
  for (const p of planets) {
    if (p.key !== "sun" && p.key !== "moon" && p.key !== "ascendant") continue;
    b[p.key as "sun" | "moon" | "ascendant"] = { sign_key: p.sign_key, sign_vi: p.sign_vi, degree_dms: p.degree_dms ?? "" };
  }
  return b;
}

// ── chuẩn hóa đầu ra FAA2 (json.freeastrologyapi.com) ────────────────────────────────────────────────────────────────────
/** `output[]` của /western/planets. CHÚ Ý: isRetro là CHUỖI "True"/"False". */
export function faa2Planets(raw: unknown): Obj[] {
  return asRows(raw).map((p) => {
    const nameEn = sstr(p.planet?.en ?? (typeof p.planet === "string" ? p.planet : ""));
    const abs = num(p.fullDegree);
    const signDeg = p.normDegree !== undefined ? num(p.normDegree) : abs % 30;
    const signNum = Math.trunc(num(p.zodiac_sign?.number));
    const signEn = sstr(p.zodiac_sign?.name?.en);
    const key = planetKey(nameEn);
    const signKey = signNum > 0 ? signKeyFromIndex(signNum) : signKeyFromName(signEn);
    return {
      key,
      name_en: nameEn,
      name_vi: planetVi(key),
      sign_key: signKey,
      sign_en: signEn || signEnFromKey(signKey),
      sign_vi: signViFromKey(signKey),
      sign_number: signNum,
      sign_degree: round(signDeg, 4),
      absolute_degree: round(abs, 4),
      house: 0,
      retrograde: sstr(p.isRetro || "false").trim().toLowerCase() === "true",
      speed: null,
      is_stationary: null,
      degree_dms: degreesToDms(signDeg),
      fullDegree: round(abs, 6),
      source_provider: "faa2",
    };
  });
}

/** `output` của /western/houses (mảng, hoặc `{Houses:[…]}`) */
export function faa2Houses(raw: unknown): Obj[] {
  let rows: unknown = raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw) && Array.isArray((raw as Obj).Houses)) rows = (raw as Obj).Houses;
  const out: Obj[] = [];
  let n = 1;
  for (const h of Array.isArray(rows) ? rows : []) {
    if (!h || typeof h !== "object") {
      n++;
      continue;
    }
    const signNum = Math.trunc(num(h.zodiac_sign?.number));
    const signEn = sstr(h.zodiac_sign?.name?.en);
    const signKey = signNum > 0 ? signKeyFromIndex(signNum) : signKeyFromName(signEn);
    out.push({
      house: Math.trunc(num(h.House, n)),
      sign_key: signKey,
      sign_en: signEn || signEnFromKey(signKey),
      sign_vi: signViFromKey(signKey),
      cusp_degree: round(num(h.degree), 4),
      norm_degree: round(num(h.normDegree), 4),
    });
    n++;
  }
  return out;
}

/** `output[]` của /western/aspects (FAA2 không trả orb ⇒ tính từ fullDegree của hành tinh) */
export function faa2Aspects(planetsRaw: unknown, aspectsRaw: unknown): Obj[] {
  const deg = new Map<string, number>();
  for (const p of asRows(planetsRaw)) {
    const name = sstr(p.planet?.en ?? (typeof p.planet === "string" ? p.planet : ""));
    if (name) deg.set(name, num(p.fullDegree));
  }
  return asRows(aspectsRaw).map((a) => {
    const p1 = sstr(a.planet_1?.en ?? (typeof a.planet_1 === "string" ? a.planet_1 : ""));
    const p2 = sstr(a.planet_2?.en ?? (typeof a.planet_2 === "string" ? a.planet_2 : ""));
    const asp = sstr(a.aspect?.en ?? (typeof a.aspect === "string" ? a.aspect : ""));
    let orb: number | null = null;
    const d1 = deg.get(p1);
    const d2 = deg.get(p2);
    const ang = ASPECT_ANGLES[asp];
    if (d1 !== undefined && d2 !== undefined && ang !== undefined) {
      let diff = Math.abs(d1 - d2);
      if (diff > 180) diff = 360 - diff;
      orb = round(Math.abs(diff - ang), 3);
    }
    const key = aspectKeyOf(asp);
    return {
      planet1: p1,
      planet2: p2,
      planet1_key: planetKey(p1),
      planet2_key: planetKey(p2),
      aspect: asp,
      aspect_key: key,
      aspect_vi: ASPECT_VI[key] ?? asp,
      orb,
      is_major: ["Conjunction", "Opposition", "Trine", "Square", "Sextile"].includes(asp),
    };
  });
}

// ── chuẩn hóa đầu ra FAA (api.freeastroapi.com, v1 - BizCity_Astro_Normalizer_V2) ────────────────────────────────────────
export const rawHash = (raw: Obj): string => {
  const c: Obj = { ...raw };
  delete c.cache;
  delete c.rate;
  delete c.rate_limit;
  if (c.metadata && typeof c.metadata === "object") {
    c.metadata = { ...c.metadata };
    delete c.metadata.generated_at;
  }
  return createHash("sha256").update(JSON.stringify(c)).digest("hex").slice(0, 32);
};

function mapPlanetsWestern(rows: unknown): Obj[] {
  return asRows(rows).map((p) => {
    const nameEn = sstr(p.name ?? p.id);
    const key = planetKey(nameEn);
    const signEn = sstr(p.sign);
    const signKey = signKeyFromName(signEn);
    const abs = num(p.abs_pos ?? p.absolute_degree ?? p.longitude);
    const signDeg = num(p.pos ?? p.degree_in_sign, abs % 30);
    return {
      key,
      id: p.id ?? key,
      name_en: nameEn,
      name_vi: planetVi(key),
      sign_key: signKey,
      sign_en: signEn || signEnFromKey(signKey),
      sign_vi: signViFromKey(signKey),
      sign_degree: round(signDeg, 4),
      absolute_degree: round(abs, 4),
      house: Math.trunc(num(p.house)),
      retrograde: Boolean(p.retrograde ?? false),
      is_stationary: Boolean(p.is_stationary ?? false),
      speed: num(p.speed),
      degree_dms: degreesToDms(signDeg),
    };
  });
}

function mapHousesWestern(rows: unknown): Obj[] {
  return asRows(rows).map((h) => {
    const signEn = sstr(h.sign ?? h.sign_en);
    const signKey = signKeyFromName(signEn);
    const cusp = num(h.cusp ?? h.degree_cusp ?? h.cusp_degree ?? h.abs_pos ?? h.absolute_degree ?? h.longitude ?? h.degree);
    return { house: Math.trunc(num(h.house)), sign_key: signKey, sign_en: signEn || signEnFromKey(signKey), sign_vi: signViFromKey(signKey), cusp_degree: round(cusp, 4) };
  });
}

function mapAnglesWestern(angles: Obj, details: Obj): Obj {
  const out: Obj = {};
  for (const k of ["asc", "mc", "ic", "dc", "vertex"]) {
    const a = angles[k];
    const d = details[k];
    if ((a === undefined || a === null) && (d === undefined || d === null)) continue;
    let abs = 0;
    if (a && typeof a === "object") abs = num(a.abs_pos ?? a.degree);
    else if (a !== undefined && a !== null) abs = num(a);
    if (d && typeof d === "object" && d.abs_pos !== undefined) abs = num(d.abs_pos);
    let signEn = "";
    let house = 0;
    if (d && typeof d === "object") {
      signEn = sstr(d.sign_id ?? d.sign);
      house = Math.trunc(num(d.house));
    } else if (a && typeof a === "object") signEn = sstr(a.sign);
    const signKey = signKeyFromName(signEn);
    out[k] = { absolute_degree: round(abs, 4), sign_key: signKey, sign_en: signEn || signEnFromKey(signKey), sign_vi: signViFromKey(signKey), house, degree_dms: degreesToDms(abs % 30) };
  }
  return out;
}

function mapAspectsWestern(rows: unknown): Obj[] {
  return asRows(rows).map((a) => {
    const typeEn = sstr(a.type ?? a.aspect ?? a.name);
    const typeKey = aspectKeyOf(typeEn);
    const orb = num(a.orb ?? a.orbit ?? a.delta ?? a.diff ?? a.orb_value);
    return {
      p1: planetKey(sstr(a.p1 ?? a.planet1 ?? a.aspecting)),
      p2: planetKey(sstr(a.p2 ?? a.planet2 ?? a.aspected)),
      type_key: typeKey,
      type_en: typeEn,
      type_vi: aspectViOf(typeKey),
      angle: num(a.deg ?? a.angle ?? a.degrees),
      orb: round(orb, 4),
      is_major: Boolean(a.is_major ?? true),
    };
  });
}

export function mapSubject(s: Obj): Obj {
  return {
    name: sstr(s.name),
    datetime: sstr(s.datetime ?? s.birth_datetime),
    tz: sstr(s.tz_str ?? s.timezone),
    lat: s.lat !== undefined && s.lat !== null ? num(s.lat) : null,
    lng: s.lng !== undefined && s.lng !== null ? num(s.lng) : s.lon !== undefined && s.lon !== null ? num(s.lon) : null,
    city: sstr(s.city),
    country: sstr(s.country),
  };
}

/** POST /api/v1/natal/calculate → envelope chuẩn V2 (chưa có success / provider - caller thêm) */
export function faaWesternNatal(raw: Obj): Obj {
  const planets = mapPlanetsWestern(raw.planets);
  return {
    system: "western",
    schema_version: "2.0",
    subject: mapSubject(raw.subject && typeof raw.subject === "object" ? raw.subject : {}),
    planets,
    houses: mapHousesWestern(raw.houses),
    angles: mapAnglesWestern(raw.angles && typeof raw.angles === "object" ? raw.angles : {}, raw.angles_details && typeof raw.angles_details === "object" ? raw.angles_details : {}),
    angles_details: raw.angles_details ?? null,
    aspects: mapAspectsWestern(raw.aspects),
    stelliums: raw.stelliums ?? [],
    confidence: raw.confidence ?? null,
    big3: big3(planets),
    interpretation: raw.interpretation ?? null,
    raw_provider: "faa_western",
    raw_endpoint: "/api/v1/natal/calculate",
    raw_hash: rawHash(raw),
  };
}

/** POST /api/v1/transits/calculate → envelope chuẩn V2 */
export function faaWesternTransits(raw: Obj): Obj {
  return {
    system: "western",
    schema_version: "2.0",
    kind: "transits",
    mode: raw.mode ?? null,
    transit_date: raw.transit_date ?? null,
    transits: mapPlanetsWestern(raw.transit_planets ?? raw.transits ?? raw.planets),
    natal: mapPlanetsWestern(raw.natal_planets ?? raw.natal),
    aspects: mapAspectsWestern(raw.aspects),
    aspects_summary: raw.aspects_summary ?? null,
    interpretation: raw.interpretation ?? null,
    raw_provider: "faa_western",
    raw_endpoint: "/api/v1/transits/calculate",
    raw_hash: rawHash(raw),
  };
}

// ── đầu vào: ngày giờ sinh + múi giờ ─────────────────────────────────────────────────────────────────────────────────────────
const FIXED_TZ = /^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i;
const dtfCache = new Map<string, Intl.DateTimeFormat | null>();
function dtf(tz: string): Intl.DateTimeFormat | null {
  if (dtfCache.has(tz)) return dtfCache.get(tz)!;
  let f: Intl.DateTimeFormat | null = null;
  try {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  } catch {
    f = null;
  }
  dtfCache.set(tz, f);
  return f;
}

/** Độ lệch (phút) của múi giờ tại một thời điểm UTC. IANA (Asia/Ho_Chi_Minh), `+07:00`, `UTC+7`, số giờ float; không nhận ra ⇒ UTC (như Hub). */
export function zoneOffsetMinutes(tz: string | number, instantMs: number): number {
  if (typeof tz === "number") return Math.round(tz * 60);
  const name = tz.trim();
  if (!name || /^(utc|gmt|z)$/i.test(name)) return 0;
  const m = FIXED_TZ.exec(name);
  if (m) return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  const f = dtf(name);
  if (!f) return 0;
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(instantMs))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / 60000);
}

export type Birth = {
  year: number; month: number; day: number; hour: number; minute: number; second: number;
  /** giờ lệch so với UTC (float, 7.0 · 5.5) tại thời điểm sinh */
  offsetHours: number;
  lat: number; lon: number;
  /** múi giờ như khách gửi (mặc định UTC) - echo trong `input.tz` */
  tz: string;
  /** `tz_str` của FAA (ưu tiên tz_str, rồi tz) */
  tzStr: string;
  houseSystem: string;
  /** `datetime_utc` khách gửi ('' khi khách gửi giờ địa phương) */
  datetimeUtc: string;
  name: string; city: string; country: string;
  timeKnown: boolean;
  /** cờ tùy chọn chuyển thẳng sang FAA v1 (include_*, orb_settings, interpretation, sidereal_ayanamsa …) */
  passthrough: Obj;
};

const PASS_KEYS = ["sidereal_ayanamsa", "include_speed", "include_dignity", "include_minor_aspects", "include_stelliums", "include_features", "include_declination_aspects", "orb_settings", "interpretation"];

/** `YYYY-MM-DD[T ]HH:MM[:SS[.fff]]` không múi giờ ⇒ coi là UTC (PHP: new DateTime($s, UTC)); có Z / ±hh:mm ⇒ theo đó */
export function parseUtc(s: string): number {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return Date.parse(`${t}T00:00:00Z`);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(t)) return Date.parse(`${t.replace(" ", "T")}Z`);
  return Date.parse(t.replace(" ", "T"));
}

const pickNum = (...v: unknown[]): number | null => {
  for (const x of v) {
    if (x === undefined || x === null || x === "") continue;
    const n = num(x, NaN);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const pickStr = (...v: unknown[]): string => {
  for (const x of v) if (typeof x === "string" && x.trim() !== "") return x.trim();
  return "";
};

export function readCoords(b: Obj, required: boolean): { lat: number; lon: number } {
  const lat = pickNum(b.lat, b.latitude);
  const lon = pickNum(b.lon, b.longitude, b.lng);
  if (required && lat === null) throw invalidAstro("Thiếu hoặc sai kiểu lat", "missing_lat");
  if (required && lon === null) throw invalidAstro("Thiếu hoặc sai kiểu lon", "missing_lon");
  if (lat !== null && Math.abs(lat) > 90) throw invalidAstro("lat phải trong khoảng -90..90", "lat_out_of_range");
  if (lon !== null && Math.abs(lon) > 180) throw invalidAstro("lon phải trong khoảng -180..180", "lon_out_of_range");
  return { lat: lat ?? 0, lon: lon ?? 0 };
}

/**
 * Ba dạng đầu vào sinh (cùng tập Hub nhận):
 *   A) router chuẩn: `{datetime_utc, lat, lon, tz?, house_system?}` - UTC → đổi sang giờ địa phương của `tz`
 *   B) bizcoach: `{year, month, day?, hour?, minute?, lat, lng|lon, tz_str|tz, …}` - giờ địa phương dùng thẳng, offset tính theo ngày sinh (DST lịch sử đúng)
 *   C) mu-plugin: `{date:"YYYY-MM-DD", time?:"HH:MM", timezone, latitude, longitude}` - giờ địa phương
 * Sai ⇒ 422 invalid_request + hint (Hub âm thầm dùng "bây giờ" / (0,0); cell không đoán).
 */
export function parseBirth(body: Obj, now = Date.now()): Birth {
  void now;
  const { lat, lon } = readCoords(body, true);
  const tzRaw = body.tz ?? body.tz_str ?? body.timezone;
  const tz: string | number = typeof tzRaw === "number" && Number.isFinite(tzRaw) ? tzRaw : pickStr(tzRaw) || "UTC";
  const tzName = String(tz);
  let local: { y: number; mo: number; d: number; h: number; mi: number; s: number };
  let offsetMin: number;
  const datetimeUtc = pickStr(body.datetime_utc);
  if (body.year !== undefined && body.month !== undefined) {
    const y = Math.trunc(num(body.year, NaN));
    const mo = Math.trunc(num(body.month, NaN));
    const d = Math.trunc(num(body.day ?? body.date, 1));
    const h = Math.trunc(num(body.hour ?? body.hours, 0));
    const mi = Math.trunc(num(body.minute ?? body.minutes, 0));
    if (![y, mo, d, h, mi].every(Number.isFinite)) throw invalidAstro("year/month/day/hour/minute phải là số", "invalid_birth_fields");
    local = { y, mo, d, h, mi, s: 0 };
    offsetMin = zoneOffsetMinutes(tz, Date.UTC(y, mo - 1, d, h, mi));
  } else if (datetimeUtc) {
    const ms = parseUtc(datetimeUtc);
    if (!Number.isFinite(ms)) throw invalidAstro("datetime_utc không đọc được (ISO 8601)", "invalid_datetime_utc");
    offsetMin = zoneOffsetMinutes(tz, ms);
    const l = new Date(ms + offsetMin * 60_000);
    local = { y: l.getUTCFullYear(), mo: l.getUTCMonth() + 1, d: l.getUTCDate(), h: l.getUTCHours(), mi: l.getUTCMinutes(), s: l.getUTCSeconds() };
  } else if (typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(body.date)) {
    const [y, mo, d] = body.date.slice(0, 10).split("-").map(Number) as [number, number, number];
    const t = /^(\d{1,2}):(\d{2})/.exec(typeof body.time === "string" ? body.time.trim() : "12:00");
    const h = t ? Number(t[1]) : 12;
    const mi = t ? Number(t[2]) : 0;
    local = { y, mo, d, h, mi, s: 0 };
    offsetMin = zoneOffsetMinutes(tz, Date.UTC(y, mo - 1, d, h, mi));
  } else {
    throw invalidAstro("Thiếu ngày giờ sinh: gửi datetime_utc, hoặc year+month(+day,hour,minute), hoặc date(+time)", "missing_datetime");
  }
  if (local.y < 1000 || local.y > 3000) throw invalidAstro("Năm sinh ngoài khoảng 1000..3000", "year_out_of_range");
  const probe = new Date(Date.UTC(local.y, local.mo - 1, local.d, local.h, local.mi, local.s));
  if (local.mo < 1 || local.mo > 12 || local.h < 0 || local.h > 23 || local.mi < 0 || local.mi > 59 || probe.getUTCMonth() !== local.mo - 1 || probe.getUTCDate() !== local.d) {
    throw invalidAstro("Ngày giờ sinh không hợp lệ", "invalid_date");
  }
  const passthrough: Obj = {};
  for (const k of PASS_KEYS) if (body[k] !== undefined) passthrough[k] = body[k];
  return {
    year: local.y, month: local.mo, day: local.d, hour: local.h, minute: local.mi, second: local.s,
    offsetHours: offsetMin / 60,
    lat, lon,
    tz: tzName,
    tzStr: pickStr(body.tz_str, body.tz, body.timezone) || "UTC",
    houseSystem: pickStr(body.house_system),
    datetimeUtc,
    name: pickStr(body.name),
    city: pickStr(body.city, body.birth_place),
    country: pickStr(body.country),
    timeKnown: body.time_known === undefined ? true : Boolean(body.time_known),
    passthrough,
  };
}

const HS_FAA2: Record<string, string> = {
  placidus: "Placidus", koch: "Koch", "whole signs": "Whole Signs", whole_sign: "Whole Signs", whole_signs: "Whole Signs", "equal houses": "Equal Houses",
  equal_houses: "Equal Houses", equal: "Equal Houses", regiomontanus: "Regiomontanus", vehlow: "Vehlow",
};
/** FAA2 kiểm house_system nghiêm: chuẩn hóa về đúng chữ hoa; mặc định Placidus; tên lạ giữ nguyên */
export const faa2HouseSystem = (raw: string): string => HS_FAA2[raw.toLowerCase()] ?? (raw || "Placidus");

/**
 * Ngày chuyển vận `YYYY-MM-DD`. Thứ tự: transit_datetime_utc → transit_date → (date [+time + timezone] của mu-plugin, đổi sang UTC) → bây giờ (UTC).
 * Hub lấy 10 ký tự đầu của chuỗi (không đổi múi giờ) - giữ nguyên với ba khóa đầu.
 */
export function parseTransitDate(b: Obj, now = Date.now()): string {
  for (const k of ["transit_datetime_utc", "transit_date"]) {
    const v = pickStr(b[k]);
    if (!v) continue;
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
    if (m) return m[1]!;
    const ms = parseUtc(v);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
    throw invalidAstro(`${k} không đọc được (YYYY-MM-DD hoặc ISO 8601)`, "invalid_transit_date");
  }
  const date = pickStr(b.date);
  if (date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!m) throw invalidAstro("date phải là YYYY-MM-DD", "invalid_transit_date");
    const t = /^(\d{1,2}):(\d{2})/.exec(pickStr(b.time));
    if (!t) return date;
    const tz = pickStr(b.timezone, b.tz, b.tz_str) || "UTC";
    const local = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]));
    return new Date(local - zoneOffsetMinutes(tz, local) * 60_000).toISOString().slice(0, 10);
  }
  return new Date(now).toISOString().slice(0, 10);
}
