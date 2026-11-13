/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: cấu hình nhà cung cấp chiêm tinh của cell (khoá + thứ tự + bật/tắt + timeout)
//
// Khoá: `platform_astro_faa2_api_key` / `platform_astro_faa_api_key` (đã có từ S107-C13, mã hoá, che) - đọc qua getPlatformAstroKeys(). Hub dùng thêm
// nhiều khoá lịch sử (bcr_astro_key_freeastrology, bccm_astro_api_key …): cell CHỈ có hai khoá trên, không có fallback khoá cũ.
//
// Thứ tự / bật tắt: MỘT khoá runtime_settings `platform_astro_providers` (JSON, không phải bí mật):
//   {"order":["faa2","faa"],"enabled":{"faa2":true,"faa":true},"timeout_ms":8000}
// Mặc định = chuỗi của Hub: faa2_western (chính, western/vedic) → faa_western (dự phòng). Hai nhà cung cấp cũ `freeastrology` / `freeastroapi` (đánh dấu
// deprecating) và `local` KHÔNG được port. Chưa có giao diện sửa - dashboard đọc/ghi sau qua getAstroProviderConfig() / setAstroProviderConfig().
import { getPlatformAstroKeys } from "../../../config/runtime-platform-media-settings.js";
import { readSetting, writeSetting } from "../../../config/settings-cache.js";

export type AstroFamily = "faa2" | "faa";
export const ASTRO_PROVIDERS_KEY = "platform_astro_providers";
export const DEFAULT_ASTRO_TIMEOUT_MS = 8000;

export type AstroProviderConfig = { order: AstroFamily[]; enabled: Record<AstroFamily, boolean>; timeout_ms: number };

const FAMILIES: AstroFamily[] = ["faa2", "faa"];
export const defaultAstroProviderConfig = (): AstroProviderConfig => ({ order: ["faa2", "faa"], enabled: { faa2: true, faa: true }, timeout_ms: DEFAULT_ASTRO_TIMEOUT_MS });

/** Đọc cấu hình; JSON hỏng / thiếu trường ⇒ mặc định của Hub. `order` thiếu họ nào thì họ đó nối cuối. */
export function getAstroProviderConfig(): AstroProviderConfig {
  const d = defaultAstroProviderConfig();
  const raw = readSetting(ASTRO_PROVIDERS_KEY);
  if (!raw) return d;
  let j: { order?: unknown; enabled?: Record<string, unknown>; timeout_ms?: unknown };
  try {
    j = JSON.parse(raw) as typeof j;
  } catch {
    return d;
  }
  const order = (Array.isArray(j.order) ? j.order : []).filter((x): x is AstroFamily => x === "faa2" || x === "faa").filter((x, i, a) => a.indexOf(x) === i);
  for (const f of FAMILIES) if (!order.includes(f)) order.push(f);
  const enabled = { faa2: j.enabled?.faa2 !== false, faa: j.enabled?.faa !== false };
  const t = Math.trunc(Number(j.timeout_ms));
  return { order, enabled, timeout_ms: Number.isFinite(t) && t >= 1000 && t <= 60_000 ? t : d.timeout_ms };
}

export async function setAstroProviderConfig(c: Partial<AstroProviderConfig>): Promise<AstroProviderConfig> {
  const cur = getAstroProviderConfig();
  const next: AstroProviderConfig = { order: c.order ?? cur.order, enabled: { ...cur.enabled, ...(c.enabled ?? {}) }, timeout_ms: c.timeout_ms ?? cur.timeout_ms };
  await writeSetting(ASTRO_PROVIDERS_KEY, JSON.stringify(next));
  return getAstroProviderConfig();
}

export const astroTimeoutS = (): number => Math.ceil(getAstroProviderConfig().timeout_ms / 1000);

/** Khoá thô của một họ (rỗng = chưa có). KHÔNG log, KHÔNG trả ra ngoài. */
export const astroKeyOf = (f: AstroFamily): string => getPlatformAstroKeys()[f].trim();

/** Họ đủ điều kiện gọi NGAY BÂY GIỜ: có khoá + đang bật, theo thứ tự cấu hình */
export function readyFamilies(): AstroFamily[] {
  const c = getAstroProviderConfig();
  return c.order.filter((f) => c.enabled[f] && astroKeyOf(f) !== "");
}

/** `ready.astrology`: ít nhất một nhà cung cấp bật và có khoá */
export const astrologyReady = (): boolean => readyFamilies().length > 0;

// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — một họ gọi được NGAY: bật + có khoá
export const familyReady = (f: AstroFamily): boolean => getAstroProviderConfig().enabled[f] && astroKeyOf(f) !== "";
