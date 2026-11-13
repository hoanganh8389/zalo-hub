/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: BizCity_Transit_Aspect_Calculator (Hub) sang TypeScript - toán THUẦN trên hai bộ hành tinh
//
// Cổng NGUYÊN VĂN `bizcity-llm-router/includes/astro/class-astro-transit-aspect-calculator.php`: bảng góc, bảng orb mặc định, danh sách hành tinh chuyển vận ngoài,
// danh sách điểm sinh được xét, thứ tự duyệt, làm tròn (round 3 / 4 chữ số), sắp xếp theo orb tăng dần (ổn định như usort của PHP 8) và `enrich_forming`.
// KHÔNG gọi mạng, KHÔNG DB: transit_range / transit_with_aspects của Hub gọi hàm này trong tiến trình; cell cũng vậy.
import { ASPECT_ANGLES, round } from "./normalize.js";

type Obj = Record<string, any>;

/** Hành tinh chuyển vận chậm - chế độ `outer_only` (mặc định) chỉ xét các hành tinh này (TRANSIT_OUTER) */
export const TRANSIT_OUTER = ["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto", "Chiron", "True Node", "Mean Node"] as const;
/** Hành tinh cá nhân (TRANSIT_INNER) - chỉ để tham chiếu, calc() không dùng */
export const TRANSIT_INNER = ["Sun", "Moon", "Mercury", "Venus", "Mars"] as const;
/** Điểm sinh được xét (NATAL_POINTS) */
export const NATAL_POINTS = [
  "Sun", "Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune", "Pluto",
  "Ascendant", "ASC", "MC", "IC", "Descendant", "DSC", "Chiron", "Lilith", "True Node", "Mean Node",
] as const;

/** ASPECT_KEY của BizCity_Astro_Normalizer (calc() dùng `?? strtolower(name)` - KHÔNG thay `-` bằng `_`) */
const ASPECT_KEY_PHP: Record<string, string> = {
  Conjunction: "conjunction", Opposition: "opposition", Trine: "trine", Square: "square", Sextile: "sextile", Quincunx: "quincunx", Inconjunct: "quincunx",
  "Semi-Sextile": "semi_sextile", Quintile: "quintile", Sesquiquadrate: "sesquiquadrate", Septile: "septile", Octile: "octile", Novile: "novile",
};

/** get_default_orbs(): orb chặt cho huấn luyện chuyển vận ngoài → natal */
export const defaultOrbs = (): Record<string, number> => ({
  Conjunction: 4.0, Opposition: 4.0, Trine: 3.0, Square: 3.0, Sextile: 2.0, "Semi-Sextile": 1.5, Quincunx: 1.5, Sesquiquadrate: 1.0, Quintile: 1.0, "Bi-Quintile": 1.0,
});

export type TransitAspect = {
  transit_planet: string;
  natal_planet: string;
  aspect: string;
  aspect_key: string;
  orb: number;
  exact_degree: number;
  transit_deg: number;
  natal_deg: number;
  forming: boolean | null;
};

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isRow = (v: unknown): v is Obj => !!v && typeof v === "object";
/** (float) của PHP trên giá trị JSON: số, chuỗi số; còn lại 0 */
const fl = (v: unknown): number => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(v);
    return m ? Number(m[0]) : 0;
  }
  return 0;
};
const set = (v: unknown): boolean => v !== undefined && v !== null;
const pstr = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");

/** extract_planet_name(): FAA2 `planet:{en}` · `planet:"Sun"` · legacy `name:"Sun"` */
function planetName(it: Obj): string {
  const p = it.planet;
  if (isObj(p)) {
    if (set(p.en)) return pstr(p.en).trim();
    const first = Object.values(p)[0];
    return pstr(first).trim();
  }
  if (typeof p === "string") return p.trim();
  if (typeof it.name === "string") return it.name.trim();
  return "";
}

/** extract_degree(): fullDegree → full_degree → absolute_degree → abs_pos → 0 */
function planetDegree(it: Obj): number {
  for (const k of ["fullDegree", "full_degree", "absolute_degree", "abs_pos"]) if (set(it[k])) return fl(it[k]);
  return 0;
}

/** PHP foreach: mảng → khoá số (không phải chuỗi), object → khoá chuỗi (tên hành tinh khi thiếu tên trong phần tử) */
function entries(v: unknown): [string | null, unknown][] {
  if (Array.isArray(v)) return v.map((x) => [null, x] as [null, unknown]);
  if (isObj(v)) return Object.entries(v).map(([k, x]) => [/^(0|[1-9]\d*)$/.test(k) ? null : k, x] as [string | null, unknown]);
  return [];
}

/**
 * calc(): bảng aspect transit × natal. `outerOnly` = true ⇒ chỉ TRANSIT_OUTER. orbOverrides đè bảng mặc định theo tên aspect (khoá lạ vẫn giữ nhưng không dùng).
 * Kết quả sắp theo `orb` TĂNG (ổn định). `forming` = null (không có tốc độ - enrichForming đặt sau).
 */
export function calcTransitAspects(transitPlanets: unknown, natalPlanets: unknown, orbOverrides: Obj = {}, outerOnly = true): TransitAspect[] {
  const orbs: Obj = { ...defaultOrbs(), ...(isObj(orbOverrides) ? orbOverrides : {}) };
  const out: TransitAspect[] = [];
  for (const [tpKey, tp] of entries(transitPlanets)) {
    if (!isRow(tp)) continue;
    let tpName = planetName(tp);
    if (tpName === "" && tpKey !== null) tpName = tpKey.trim();
    if (tpName === "") continue;
    if (outerOnly && !(TRANSIT_OUTER as readonly string[]).includes(tpName)) continue;
    const tpDeg = planetDegree(tp);
    for (const [npKey, np] of entries(natalPlanets)) {
      if (!isRow(np)) continue;
      let npName = planetName(np);
      if (npName === "" && npKey !== null) npName = npKey.trim();
      if (npName === "") continue;
      if (!(NATAL_POINTS as readonly string[]).includes(npName)) continue;
      const npDeg = planetDegree(np);
      let diff = Math.abs(tpDeg - npDeg);
      if (diff > 180.0) diff = 360.0 - diff;
      for (const [aspName, aspAngle] of Object.entries(ASPECT_ANGLES)) {
        const orb = set(orbs[aspName]) ? fl(orbs[aspName]) : 2.0;
        const deviation = Math.abs(diff - aspAngle);
        if (deviation <= orb) {
          out.push({
            transit_planet: tpName,
            natal_planet: npName,
            aspect: aspName,
            aspect_key: ASPECT_KEY_PHP[aspName] ?? aspName.toLowerCase(),
            orb: round(deviation, 3),
            exact_degree: round(diff, 3),
            transit_deg: round(tpDeg, 4),
            natal_deg: round(npDeg, 4),
            forming: null,
          });
        }
      }
    }
  }
  return out.sort((a, b) => a.orb - b.orb);
}

/** enrich_forming(): đặt forming = orb hôm nay < orb hôm qua; aspect mới (không có hôm qua) = true. Trả bản sao, không sửa đầu vào. */
export function enrichForming(today: TransitAspect[], yesterday: TransitAspect[]): TransitAspect[] {
  const lookup = new Map<string, number>();
  for (const a of yesterday) lookup.set(`${a.transit_planet}|${a.natal_planet}|${a.aspect}`, a.orb);
  return today.map((a) => {
    const prev = lookup.get(`${a.transit_planet}|${a.natal_planet}|${a.aspect}`);
    return { ...a, forming: prev !== undefined ? a.orb < prev : true };
  });
}
