/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: nhà cung cấp FAA2 (json.freeastrologyapi.com) - natal · transit · geo-details
//
// Cổng Astro_Provider_FAA2_Western::natal / transit + BizCity_Astro_Provider_FAA2_Base::geo_search của Hub. Mỗi hàm nhận `meter` (đếm lời gọi thành công)
// và trả ĐÚNG envelope Hub (chưa gắn fallback_chain / latency_ms - gateway.ts gắn). Xem http.ts để biết cách thêm route.
import { astroTimeoutS } from "./config.js";
import { AstroMeter, faa2Post } from "./http.js";
import { big3, faa2Aspects, faa2HouseSystem, faa2Houses, faa2Planets, invalidAstro, type Birth } from "./normalize.js";

type Obj = Record<string, any>;

export const FAA2_ID = "faa2_western";
export const FAA2_PATH = { planets: "western/planets", houses: "western/houses", aspects: "western/aspects", geo: "geo-details" } as const;

/** Payload natal topocentric. house_system CHỈ nằm trong config{} (đặt ở top-level ⇒ FAA2 trả 400 - Hub FIX-3). */
export function faa2NatalPayload(b: Birth): Obj {
  return {
    year: b.year,
    month: b.month,
    date: b.day,
    hours: b.hour,
    minutes: b.minute,
    seconds: b.second,
    latitude: b.lat,
    longitude: b.lon,
    timezone: b.offsetHours,
    config: { observation_point: "topocentric", ayanamsha: "tropical", language: "en", house_system: faa2HouseSystem(b.houseSystem) },
  };
}

/** Payload ảnh chụp bầu trời chuyển vận: geocentric, 12:00 UTC (vị trí hành tinh không phụ thuộc nơi sinh) */
export function faa2TransitPayload(date: string): Obj {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) throw invalidAstro("Ngày chuyển vận phải là YYYY-MM-DD", "invalid_transit_date");
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    date: Number(m[3]),
    hours: 12,
    minutes: 0,
    seconds: 0,
    latitude: 0.0,
    longitude: 0.0,
    timezone: 0.0,
    config: { observation_point: "geocentric", ayanamsha: "tropical", language: "en" },
  };
}

const arr = (v: unknown): unknown => v ?? [];

/** Bản đồ sao: 3 lời gọi TUẦN TỰ (planets bắt buộc; houses và aspects không chí tử - lỗi ⇒ mảng rỗng) */
export async function faa2Natal(meter: AstroMeter, b: Birth): Promise<Obj> {
  const payload = faa2NatalPayload(b);
  const t = astroTimeoutS();
  const rawPlanets = await faa2Post(meter, FAA2_PATH.planets, payload, t);
  const planetsRaw = arr(rawPlanets.output);
  let housesRaw: unknown = [];
  try {
    const r = await faa2Post(meter, FAA2_PATH.houses, payload, t);
    housesRaw = r.output ?? r.Houses ?? [];
  } catch {
    /* Hub: ghi log rồi đi tiếp với houses rỗng */
  }
  let aspectsRaw: unknown = [];
  try {
    aspectsRaw = arr((await faa2Post(meter, FAA2_PATH.aspects, payload, t)).output);
  } catch {
    /* aspects rỗng */
  }
  const planets = faa2Planets(planetsRaw);
  return {
    success: true,
    provider: FAA2_ID,
    system: "western",
    schema_version: "2.0",
    input: { datetime_utc: b.datetimeUtc, lat: b.lat, lon: b.lon, tz: b.tz, house_system: b.houseSystem || "Placidus", tz_offset: b.offsetHours },
    planets,
    houses: faa2Houses(housesRaw),
    aspects: faa2Aspects(planetsRaw, aspectsRaw),
    big3: big3(planets),
    raw_provider: FAA2_ID,
    raw_endpoint: `${FAA2_PATH.planets}|${FAA2_PATH.houses}|${FAA2_PATH.aspects}`,
  };
}

/** Ảnh chụp bầu trời (1 lời gọi /western/planets) */
export async function faa2Transit(meter: AstroMeter, date: string): Promise<Obj> {
  const raw = await faa2Post(meter, FAA2_PATH.planets, faa2TransitPayload(date), astroTimeoutS());
  const planetsRaw = arr(raw.output);
  return { success: true, provider: FAA2_ID, system: "western", kind: "transit_snapshot", transit_date: date, planets: faa2Planets(planetsRaw), planets_raw: planetsRaw };
}

/** Tên có dấu → ASCII (iconv TRANSLIT của Hub): "Hà Nội" → "Ha Noi" */
export function toAsciiQuery(q: string): string {
  const folded = q.replace(/đ/g, "d").replace(/Đ/g, "D").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const ascii = folded.replace(/[^A-Za-z0-9\s,.-]/g, "").trim();
  return ascii !== "" ? ascii : q;
}

/** POST /geo-details {location} → mảng trần các địa danh. KHÔNG đệm ở đây (gateway.ts đệm 24 giờ). */
export async function faa2GeoSearch(meter: AstroMeter, q: string, limit: number): Promise<Obj> {
  const qApi = toAsciiQuery(q);
  const resp = await faa2Post(meter, FAA2_PATH.geo, { location: qApi }, 8);
  // /geo-details trả MẢNG TRẦN; faa2Post bọc không được vì JSON.parse giữ mảng - Array.isArray xử lý cả hai dạng
  const bare = resp as unknown;
  let items: unknown[] = [];
  if (Array.isArray(bare)) items = bare;
  else if (Array.isArray(resp.output)) items = resp.output;
  if (limit > 0 && items.length > limit) items = items.slice(0, limit);
  return { success: true, provider: FAA2_ID, system: "utilities", kind: "geo_search", query: q, q_api: qApi, results: items, cache_hit: false };
}
