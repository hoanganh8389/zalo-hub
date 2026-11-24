/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: bộ nhớ đệm LRU có hạn cho tra cứu địa danh (24 giờ) và trăng (10 phút)
//
// Chỉ dữ liệu THAM CHIẾU (địa danh, pha trăng) - KHÔNG BAO GIỜ đệm kết quả bản đồ sao / chuyển vận. Trong RAM của tiến trình cell (mất khi khởi động lại, đúng
// như transient 24 giờ của Hub nhưng không cần DB). Trúng đệm = không gọi nhà cung cấp = KHÔNG tính tiền (0 đơn vị, không hàng sổ).
export const GEO_TTL_MS = 24 * 60 * 60_000;
export const MOON_TTL_MS = 10 * 60_000;
export const ASTRO_CACHE_MAX = 500;

type Entry = { at: number; ttl: number; value: unknown };
const map = new Map<string, Entry>();
let now = (): number => Date.now();

/** Chỉ cho test */
export function setAstroCacheClockForTest(f: (() => number) | undefined): void {
  now = f ?? ((): number => Date.now());
}
export function resetAstroCache(): void {
  map.clear();
}
export const astroCacheSize = (): number => map.size;

/** Bản sao sâu để người gọi sửa không làm bẩn đệm */
export function cacheGet<T>(key: string): T | null {
  const e = map.get(key);
  if (!e) return null;
  if (now() - e.at >= e.ttl) {
    map.delete(key);
    return null;
  }
  map.delete(key); // LRU: đưa lên cuối
  map.set(key, e);
  return structuredClone(e.value) as T;
}

export function cachePut(key: string, value: unknown, ttl: number): void {
  map.delete(key);
  map.set(key, { at: now(), ttl, value: structuredClone(value) });
  while (map.size > ASTRO_CACHE_MAX) {
    const oldest = map.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}
