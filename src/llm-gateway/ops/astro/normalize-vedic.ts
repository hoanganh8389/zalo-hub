/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: chuẩn hóa đầu ra Vedic (FAA2 + FAA v2) và Bát Tự (FAA Chinese) - THUẦN
//
// Cổng Astro_Provider_FAA2_Vedic (normalize_vedic_*), BizCity_Astro_Normalizer_V2::normalize_vedic_calculate / normalize_chinese_bazi. Giữ NGUYÊN tên khoá và hình dạng
// của Hub (bizcoach-pro đọc nguyên văn). Không mạng, không DB.
import { phpBool } from "./pro-charts.js";
import { degreesToDms, mapSubject, num, planetKey, planetVi, rawHash, round, signKeyFromName, signViFromKey, sstr } from "./normalize.js";

type Obj = Record<string, any>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isRow = (v: unknown): v is Obj => !!v && typeof v === "object";
const set = (v: unknown): boolean => v !== undefined && v !== null;
/** (array)$x của PHP: mảng giữ nguyên, object → các giá trị khoá giữ, null → [] */
const arr = (v: unknown): unknown => (Array.isArray(v) ? v : isObj(v) ? v : []);
const strOf = (v: unknown, d = ""): string => (set(v) ? sstr(v) : d);
const intKey = (k: string): boolean => /^(0|[1-9]\d*)$/.test(k);
const rowsOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : isObj(v) ? Object.values(v) : []);
const entriesOf = (v: unknown): [string, unknown][] => (Array.isArray(v) ? v.map((x, i) => [String(i), x] as [string, unknown]) : isObj(v) ? Object.entries(v) : []);

const VEDIC_SIGNS = ["", "Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"];
export const vedicSignEn = (n: number): string => VEDIC_SIGNS[n] ?? "";
const VEDIC_KEYS: Record<string, string> = {
  Ascendant: "ascendant", Sun: "sun", Moon: "moon", Mars: "mars", Mercury: "mercury", Jupiter: "jupiter", Venus: "venus", Saturn: "saturn", Rahu: "rahu", Ketu: "ketu", Uranus: "uranus", Neptune: "neptune", Pluto: "pluto",
};
export const vedicPlanetKey = (name: string): string => VEDIC_KEYS[name] ?? name.toLowerCase().replace(/ /g, "_");
const VEDIC_NAMES = ["Ascendant", "Sun", "Moon", "Mars", "Mercury", "Jupiter", "Venus", "Saturn", "Rahu", "Ketu", "Uranus", "Neptune", "Pluto"];
const retro = (v: unknown): boolean => (set(v) ? sstr(v) : "false").trim().toLowerCase() === "true";
const sgn = (v: unknown): number => Math.trunc(num(v));

// ── FAA2 Vedic ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * `output` của /planets: [ {0:{…},1:{…},ayanamsa…}, {Ascendant:{…},Sun:{…}} ] - ưu tiên phần tử [1] (map có tên), rồi [0], rồi chính `output`.
 * Phần tử khoá SỐ có `name` ⇒ dạng chỉ số; khoá chuỗi thuộc danh sách tên Jyotish ⇒ dạng tên. `ayanamsa` ⇒ `_ayanamsa` (kết quả thành object như PHP trộn khoá).
 */
export function faa2VedicPlanets(raw: unknown): Obj[] | Obj {
  let named: unknown = null;
  if (Array.isArray(raw) || isObj(raw)) {
    const r = raw as Obj;
    if (isRow(r[1])) named = r[1];
    else if (isRow(r[0])) named = r[0];
    else named = raw;
  }
  if (!isRow(named)) return [];
  const list: Obj[] = [];
  let ayanamsa: number | undefined;
  for (const [key, entry] of entriesOf(named)) {
    if (!isRow(entry)) continue;
    if (intKey(key) && set(entry.name)) {
      const name = sstr(entry.name);
      if (name === "ayanamsa") {
        ayanamsa = num(entry.value);
        continue;
      }
      list.push(vedicPlanetRow(name, entry));
    } else if (!intKey(key) && VEDIC_NAMES.includes(key)) list.push(vedicPlanetRow(key, entry));
  }
  if (ayanamsa === undefined) return list;
  const o: Obj = {};
  list.forEach((p, i) => (o[String(i)] = p));
  o._ayanamsa = ayanamsa;
  return o;
}
function vedicPlanetRow(name: string, e: Obj): Obj {
  return {
    name,
    key: vedicPlanetKey(name),
    sign_num: sgn(e.current_sign),
    sign_en: vedicSignEn(sgn(e.current_sign)),
    full_degree: round(num(e.fullDegree), 4),
    norm_degree: round(num(e.normDegree), 4),
    retrograde: retro(e.isRetro),
    house_number: 0,
    system: "vedic",
  };
}

/** `output` của /planets/extended: object khoá TÊN → bản ghi có nakshatra + nhà. Trả object (như PHP assoc). */
export function faa2VedicExtended(raw: unknown): Obj {
  const out: Obj = {};
  if (!Array.isArray(raw) && !isObj(raw)) return out;
  for (const [name, e] of entriesOf(raw)) {
    if (!isRow(e) || intKey(name)) continue;
    out[name] = {
      name,
      key: vedicPlanetKey(name),
      current_sign: sgn(e.current_sign),
      sign_en: strOf(e.zodiac_sign_name, vedicSignEn(sgn(e.current_sign))),
      sign_lord: strOf(e.zodiac_sign_lord),
      house_number: sgn(e.house_number),
      full_degree: round(num(e.fullDegree), 4),
      norm_degree: round(num(e.normDegree), 4),
      degrees: sgn(e.degrees),
      minutes_dms: sgn(e.minutes),
      seconds_dms: round(num(e.seconds), 2),
      retrograde: retro(e.isRetro),
      nakshatra_number: sgn(e.nakshatra_number),
      nakshatra_name: strOf(e.nakshatra_name),
      nakshatra_pada: sgn(e.nakshatra_pada),
      nakshatra_vimsottari_lord: strOf(e.nakshatra_vimsottari_lord),
      localized_name: strOf(e.localized_name, name),
      system: "vedic",
    };
  }
  return out;
}

/** `output` của /navamsa-chart-info: object chỉ số → {name, current_sign, house_number, isRetro} */
export function faa2VedicNavamsa(raw: unknown): Obj[] {
  const out: Obj[] = [];
  for (const e of rowsOf(raw)) {
    if (!isRow(e)) continue;
    const name = strOf(e.name);
    if (name === "") continue;
    out.push({ name, key: vedicPlanetKey(name), sign_num: sgn(e.current_sign), sign_en: vedicSignEn(sgn(e.current_sign)), house_number: sgn(e.house_number), retrograde: retro(e.isRetro), chart: "D9", system: "vedic" });
  }
  return out;
}

/** Gộp nakshatra / nhà / chủ cung vào hành tinh Rasi (theo tên) */
export function mergeVedicExtended(planets: Obj[] | Obj, extended: Obj): Obj[] | Obj {
  const merge = (p: Obj): Obj => {
    const name = strOf(p.name);
    const ext = name !== "" ? extended[name] : undefined;
    if (!ext) return p;
    return {
      ...p,
      house_number: sgn(ext.house_number),
      nakshatra_name: strOf(ext.nakshatra_name),
      nakshatra_pada: sgn(ext.nakshatra_pada),
      nakshatra_number: sgn(ext.nakshatra_number),
      nakshatra_vimsottari_lord: strOf(ext.nakshatra_vimsottari_lord),
      sign_lord: strOf(ext.sign_lord),
    };
  };
  if (Array.isArray(planets)) return planets.map(merge);
  const out: Obj[] = [];
  for (const [k, p] of Object.entries(planets)) if (k !== "_ayanamsa" && isRow(p)) out.push(merge(p));
  return out;
}

// ── FAA v2 Vedic /calculate ──────────────────────────────────────────────────────────────────────────────────────────────────
function mapPlanetsVedic(rows: unknown): Obj[] {
  const out: Obj[] = [];
  for (const p of rowsOf(rows)) {
    if (!isRow(p)) continue;
    const nameEn = strOf(p.name ?? p.id);
    const key = planetKey(nameEn);
    const signEn = strOf(p.sign ?? p.rasi);
    const signKey = signKeyFromName(signEn);
    const abs = num(p.longitude ?? p.abs_pos ?? p.absolute_degree);
    const signDeg = set(p.pos) ? num(p.pos) : set(p.degree_in_sign) ? num(p.degree_in_sign) : abs % 30;
    out.push({
      key,
      id: strOf(p.id, key),
      name_en: nameEn,
      name_vi: planetVi(key),
      sign_key: signKey,
      sign_en: signEn,
      sign_vi: signViFromKey(signKey),
      sign_lord: strOf(p.sign_lord ?? p.rasi_lord),
      sign_degree: signDeg,
      absolute_degree: abs,
      house: set(p.house) ? sgn(p.house) : null,
      nakshatra: strOf(p.nakshatra),
      nakshatra_lord: strOf(p.nakshatra_lord),
      nakshatra_pada: set(p.nakshatra_pada) ? sgn(p.nakshatra_pada) : null,
      dignity: strOf(p.dignity),
      retrograde: phpBool(p.retrograde),
      speed: set(p.speed) ? num(p.speed) : null,
      degree_dms: degreesToDms(signDeg),
    });
  }
  return out;
}
function mapHousesVedic(rows: unknown): Obj[] {
  const out: Obj[] = [];
  for (const h of rowsOf(rows)) {
    if (!isRow(h)) continue;
    const signEn = strOf(h.sign ?? h.rasi);
    const signKey = signKeyFromName(signEn);
    out.push({ house: sgn(h.house ?? 0), sign_key: signKey, sign_en: signEn, sign_vi: signViFromKey(signKey), sign_lord: strOf(h.sign_lord ?? h.rasi_lord), cusp: set(h.cusp) ? num(h.cusp) : null, planets: arr(h.planets) });
  }
  return out;
}
function mapLagnaVedic(l: unknown): Obj | null {
  if (!isRow(l) || Object.keys(l).length === 0) return null;
  const signEn = strOf(l.sign ?? l.rasi);
  const signKey = signKeyFromName(signEn);
  return {
    sign_key: signKey,
    sign_en: signEn,
    sign_vi: signViFromKey(signKey),
    sign_lord: strOf(l.sign_lord ?? l.rasi_lord),
    absolute_degree: set(l.longitude) ? num(l.longitude) : set(l.abs_pos) ? num(l.abs_pos) : null,
    nakshatra: strOf(l.nakshatra),
    nakshatra_lord: strOf(l.nakshatra_lord),
    nakshatra_pada: set(l.nakshatra_pada) ? sgn(l.nakshatra_pada) : null,
  };
}

/** POST /api/v2/vedic/calculate → envelope V2 (chưa có success / provider) */
export function faaVedicCalculate(raw: Obj): Obj {
  const chart = isObj(raw.chart) ? raw.chart : {};
  const planets = mapPlanetsVedic(chart.planets ?? raw.planets ?? []);
  const houses = mapHousesVedic(chart.houses ?? raw.houses ?? []);
  const lagna = mapLagnaVedic(chart.ascendant ?? chart.lagna ?? raw.ascendant ?? raw.lagna ?? {});
  const wrap = raw.vargas ?? raw.divisional_charts ?? raw.divisionals ?? [];
  let src: Obj = {};
  if (isRow(wrap)) {
    if (isRow((wrap as Obj).vargas)) src = (wrap as Obj).vargas;
    else for (const [k, v] of entriesOf(wrap)) if (isRow(v) && k !== "metadata") src[k] = v;
  }
  const vargas: Obj = {};
  for (const [code, sub] of entriesOf(src)) {
    if (!isRow(sub)) continue;
    vargas[code] = { planets: mapPlanetsVedic(sub.planets ?? []), houses: mapHousesVedic(sub.houses ?? []) };
  }
  let dasha: unknown = null;
  if (isRow(raw.vimshottari_dasha)) dasha = raw.vimshottari_dasha;
  else if (isRow(raw.vimshottari)) dasha = raw.vimshottari;
  else if (isRow(raw.dasha?.vimshottari)) dasha = raw.dasha.vimshottari;
  else if (isRow(raw.dasha)) dasha = raw.dasha;
  const yogas: Obj[] = [];
  for (const y of rowsOf(raw.yogas)) {
    if (!isRow(y)) continue;
    yogas.push({
      name: strOf(y.name ?? y.en),
      name_vi: strOf(y.name_vi ?? y.vi),
      description: strOf(y.description ?? y.desc),
      score: set(y.score) ? num(y.score) : null,
      type: strOf(y.type),
      planets: arr(y.planets),
    });
  }
  return {
    system: "vedic",
    schema_version: "2.0",
    subject: mapSubject(isObj(raw.subject) ? raw.subject : isObj(raw.metadata) ? raw.metadata : {}),
    ayanamsha: strOf(raw.ayanamsha),
    house_system: strOf(raw.house_system),
    node_type: strOf(raw.node_type),
    lagna,
    planets,
    houses,
    vargas,
    yogas,
    panchang: raw.panchang ?? null,
    shadbala: raw.shadbala ?? null,
    ashtakavarga: raw.ashtakavarga ?? null,
    dasha,
    aspects: raw.aspects ?? null,
    interpretation: raw.interpretation ?? null,
    raw_provider: "faa_vedic",
    raw_endpoint: "/api/v2/vedic/calculate",
    raw_hash: rawHash(raw),
  };
}

// ── FAA Chinese /bazi ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** POST /api/v1/chinese/bazi → envelope V2 (chưa có success / provider) */
export function faaBazi(raw: Obj): Obj {
  const slots = ["year", "month", "day", "hour"];
  const pillarsRaw = arr(raw.pillars ?? raw.four_pillars ?? []);
  const pillars: Obj = {};
  let idx = 0;
  for (const [key, p] of entriesOf(pillarsRaw)) {
    if (!isRow(p)) {
      idx++;
      continue;
    }
    const slot = !intKey(key) && slots.includes(key) ? key : (slots[idx] ?? `pillar_${idx}`);
    const gi = isObj(p.gan_info) ? p.gan_info : {};
    const zi = isObj(p.zhi_info) ? p.zhi_info : {};
    pillars[slot] = {
      label: strOf(p.label, slot),
      stem_cn: strOf(p.gan ?? p.stem),
      stem_pinyin: strOf(p.gan_pinyin ?? p.stem_pinyin),
      stem_vi: strOf(gi.vi ?? p.stem_vi),
      stem_element: strOf(gi.element ?? p.stem_element),
      stem_yin_yang: strOf(gi.yin_yang),
      branch_cn: strOf(p.zhi ?? p.branch),
      branch_pinyin: strOf(p.zhi_pinyin),
      branch_vi: strOf(zi.vi ?? p.branch_vi),
      branch_animal: strOf(zi.animal ?? p.animal),
      branch_element: strOf(zi.element),
      hidden_stems: arr(zi.hidden_stems ?? p.hidden_stems ?? []),
      nayin: strOf(p.nayin),
      life_stage: strOf(p.life_stage),
      ten_gods: arr(p.ten_gods ?? []),
      interpretation: p.interpretation ?? null,
    };
    idx++;
  }
  const fiveRaw = arr(raw.elements ?? raw.five_elements ?? raw.element_distribution ?? []) as Obj;
  let five: Obj = {};
  for (const el of ["wood", "fire", "earth", "metal", "water"]) {
    if (set(fiveRaw[el])) {
      const v = fiveRaw[el];
      five[el] = typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) ? Number(v) : v;
    }
  }
  if (Object.keys(five).length === 0 && Object.keys(fiveRaw).length > 0) five = fiveRaw;
  const dmRaw = raw.day_master ?? null;
  let dmText = "";
  let dmElem = strOf(raw.day_master_element);
  let dmYy = strOf(raw.day_master_yin_yang);
  if (isRow(dmRaw)) {
    dmText = strOf(dmRaw.gan ?? dmRaw.stem);
    if (dmElem === "") dmElem = strOf(dmRaw.element);
    if (dmYy === "") dmYy = strOf(dmRaw.yin_yang);
  } else if (typeof dmRaw === "string") dmText = dmRaw;
  const lc = isObj(raw.luck_cycle) ? raw.luck_cycle : null;
  let luckSrc: unknown = [];
  if (lc && isRow(lc.pillars)) luckSrc = lc.pillars;
  else if (isRow(raw.luck_pillars)) luckSrc = raw.luck_pillars;
  else if (isRow(raw.major_luck)) luckSrc = raw.major_luck;
  const currentIdx = lc && set(lc.current_index) ? sgn(lc.current_index) : -1;
  const luck: Obj[] = [];
  for (const [k, lp] of entriesOf(luckSrc)) {
    if (!isRow(lp)) continue;
    const gi = isObj(lp.gan_info) ? lp.gan_info : {};
    const zi = isObj(lp.zhi_info) ? lp.zhi_info : {};
    const index = intKey(k) ? Number(k) : k;
    luck.push({
      index,
      age_start: sgn(lp.age_start ?? lp.start_age ?? 0),
      year_start: sgn(lp.year_start ?? 0),
      stem_cn: strOf(lp.gan ?? lp.stem),
      stem_vi: strOf(gi.vi ?? lp.stem_vi),
      branch_cn: strOf(lp.zhi ?? lp.branch),
      branch_vi: strOf(zi.vi ?? lp.branch_vi),
      element: strOf(gi.element ?? lp.element),
      is_current: currentIdx >= 0 ? index === currentIdx : lp.is_current === true || lp.is_current === 1 || lp.is_current === "1" || lp.is_current === "true",
    });
  }
  const meta = isObj(raw.metadata) ? raw.metadata : {};
  const summary = isObj(raw.summary) ? raw.summary : {};
  return {
    system: "chinese",
    schema_version: "2.0",
    subject: mapSubject(isObj(raw.subject) ? raw.subject : isObj(raw.metadata) ? raw.metadata : {}),
    gender: strOf(raw.gender ?? meta.gender),
    calendar_type: strOf(raw.calendar_type ?? meta.calendar_type, "solar"),
    day_master: dmText,
    day_master_element: dmElem,
    day_master_yin_yang: dmYy,
    pillars,
    five_elements: five,
    favorable_elements: arr(raw.favorable_elements ?? summary.favorable_elements ?? []),
    unfavorable_elements: arr(raw.unfavorable_elements ?? summary.unfavorable_elements ?? []),
    luck_pillars: luck,
    luck_cycle: raw.luck_cycle ?? null,
    current_luck: raw.current_luck ?? null,
    yearly_fleeting: raw.yearly_fleeting ?? null,
    stars: raw.stars ?? null,
    interactions: raw.interactions ?? null,
    professional: raw.professional ?? null,
    xun_kong: raw.xun_kong ?? null,
    summary: raw.summary ?? null,
    interpretation: raw.interpretation ?? null,
    raw_provider: "faa_chinese",
    raw_endpoint: "/api/v1/chinese/bazi",
    raw_hash: rawHash(raw),
  };
}
