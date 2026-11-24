/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 — W-R4a: lớp HTTP tới hai nhà cung cấp FreeAstrology (FAA2 + FAA), dùng lại cho R4b
//
// ╔═ LỚP NHÀ CUNG CẤP CHIÊM TINH (đọc file này trước khi thêm route) ═══════════════════════════════════════════════════════════════════════════════╗
// ║ Hai "họ" nhà cung cấp, mỗi họ một khoá trong cell (config.ts):                                                                                    ║
// ║   faa2  = https://json.freeastrologyapi.com   header `x-api-key`, POST JSON { year, month, date, hours, minutes, seconds, latitude, longitude,    ║
// ║           timezone (float giờ lệch), config{} } - đầu vào là GIỜ ĐỊA PHƯƠNG + offset, KHÔNG phải UTC. MỘT lần thử, không retry (như Hub).        ║
// ║   faa   = https://api.freeastroapi.com        header `x-api-key`, GET query / POST JSON. Retry 4 lần (429/502/503/504/408 + lỗi mạng), backoff    ║
// ║           250 ms ×2 trần 5 s ±20% (Retry-After được tôn trọng, trần 5 s); mạch ngắt: 3 lần `abuse_penalty_active` liên tiếp ⇒ mở 60 s.          ║
// ║ Mỗi lời gọi thành công (2xx + JSON hợp lệ) tăng `meter.calls` - đó là số ĐƠN VỊ tính tiền của op (retry thất bại KHÔNG tính).                      ║
// ║ Mọi lỗi nhà cung cấp ném OpsError đã ánh xạ: 503 astro_not_ready (thiếu khoá) · 503 provider_not_ready (nhà cung cấp từ chối khoá) ·              ║
// ║ 429 provider_busy (+retry_after_s) · 502 provider_error. KHÔNG bao giờ log / trả khoá hay thân yêu cầu.                                           ║
// ║                                                                                                                                                   ║
// ║ THÊM ROUTE MỚI (R4b): (1) viết hàm gọi trong providers-faa2.ts / providers-faa.ts nhận `meter` và gọi faa2Post / faaRequest;                      ║
// ║ (2) thêm một AstroOpDef vào ASTRO_OPS (gateway.ts): { id, method, path, tool, parse, exec } - route, capabilities.ops, ghi sổ, idempotency,        ║
// ║ ngân sách, trần đồng thời đều tự có; (3) thêm tên tool vào ASTRO_TOOLS nếu cần hàng sổ mới; (4) thêm ví dụ vào fixture astrology.                  ║
// ╚═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════╝
import { OpsError, opsFetch } from "../common.js";
import { astroKeyOf, type AstroFamily } from "./config.js";

type Obj = Record<string, any>;

export const FAA2_BASE = "https://json.freeastrologyapi.com";
export const FAA_BASE = "https://api.freeastroapi.com";
const NAME: Record<AstroFamily, string> = { faa2: "freeastrologyapi.com", faa: "freeastroapi.com" };

/** Đếm lời gọi nhà cung cấp THÀNH CÔNG trong MỘT op (đơn vị tính tiền) + nhà cung cấp đã thử */
export class AstroMeter {
  calls = 0;
  readonly tried: string[] = [];
  // [2026-10-13 10:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: trần cứng số lời gọi nhà cung cấp + hạn chót của MỘT op (timeline / quét Mặt Trăng / return gọi nhiều lần)
  /** số lời gọi nhà cung cấp ĐÃ BẮT ĐẦU (kể cả thất bại; retry nội bộ của FAA không tính thêm) */
  started = 0;
  readonly t0 = Date.now();
  /** gọi trước MỖI lời gọi nhà cung cấp; quá trần / quá hạn ⇒ ném (không nuốt: xem isBudgetStop) */
  begin(): void {
    if (this.started >= MAX_PROVIDER_CALLS) throw new OpsError(422, "invalid_request", `Một op chiêm tinh tối đa ${MAX_PROVIDER_CALLS} lời gọi nhà cung cấp`, { hint: "provider_call_cap" });
    if (Date.now() - this.t0 > OP_DEADLINE_MS) throw new OpsError(502, "provider_error", "Op chiêm tinh quá hạn (nhiều lời gọi tuần tự)", { hint: "op_deadline" });
    this.started++;
  }
}
export const MAX_PROVIDER_CALLS = 120;
export const OP_DEADLINE_MS = 150_000;
/** Lỗi trần / hạn chót - vòng lặp "bỏ qua ngày lỗi" PHẢI ném lại thay vì nuốt */
export const isBudgetStop = (err: unknown): boolean => err instanceof OpsError && (err.extra.hint === "provider_call_cap" || err.extra.hint === "op_deadline");

// ── test seam: ngủ giữa các lần retry + giờ ─────────────────────────────────────────────────────────────────────────────────
let sleepImpl: ((ms: number) => Promise<void>) | undefined;
let clock: () => number = () => Date.now();
export function setAstroHttpForTest(o: { sleep?: (ms: number) => Promise<void>; now?: () => number } | undefined): void {
  sleepImpl = o?.sleep;
  clock = o?.now ?? (() => Date.now());
}
const sleep = (ms: number): Promise<void> => (sleepImpl ? sleepImpl(ms) : new Promise((r) => setTimeout(r, ms)));

const notReady = (f: AstroFamily): OpsError =>
  new OpsError(503, "astro_not_ready", `Cell chưa cấu hình khoá FreeAstrology (${f === "faa2" ? "FAA2" : "FAA"})`, { hint: f === "faa2" ? "platform_astro_faa2_api_key" : "platform_astro_faa_api_key" });

function msgOf(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: unknown; error?: unknown; detail?: unknown };
    const e = typeof j.error === "object" && j.error ? (j.error as { message?: unknown }).message : j.error;
    return String(e ?? j.message ?? j.detail ?? text);
  } catch {
    return text;
  }
}
const safe = (s: string): string => s.replace(/(x-api-key[^,}\s]*|[A-Za-z0-9_-]{32,})/gi, "***").replace(/\s+/g, " ").trim().slice(0, 200);

/** 429 → provider_busy (+Retry-After); 401/403 → provider_not_ready (khoá của cell bị từ chối); còn lại provider_error */
export function astroHttpFail(f: AstroFamily, status: number, text: string, retryAfterS?: number): OpsError {
  const name = NAME[f];
  if (status === 429) return new OpsError(429, "provider_busy", `${name} 429: ${safe(msgOf(text))}`, { retry_after_s: Math.min(60, Math.max(1, retryAfterS || 5)) });
  if (status === 401 || status === 403) return new OpsError(503, "provider_not_ready", `${name}: khoá của cell bị nhà cung cấp từ chối`, { hint: "Kiểm tra khoá FreeAstrology trong cấu hình cell" });
  return new OpsError(502, "provider_error", `${name} ${status}: ${safe(msgOf(text))}`);
}
const netFail = (f: AstroFamily, err: unknown): OpsError => {
  const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  return new OpsError(502, "provider_error", `${NAME[f]}: ${timeout ? "timeout" : safe(err instanceof Error ? err.message : String(err))}`);
};
const retryAfterS = (res: Response): number | undefined => {
  const v = res.headers.get("retry-after");
  if (!v) return undefined;
  if (/^\d+$/.test(v.trim())) return Number(v);
  const t = Date.parse(v);
  return Number.isFinite(t) && t > clock() ? Math.ceil((t - clock()) / 1000) : undefined;
};

// ── FAA2: MỘT lần thử ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** POST JSON tới FAA2 (`path` như `western/planets`). Trả JSON đã giải mã (trường `output` mã hoá hai lần được giải mã). */
export async function faa2Post(meter: AstroMeter, path: string, payload: Obj, timeoutS: number): Promise<Obj> {
  const key = astroKeyOf("faa2");
  if (!key) throw notReady("faa2");
  meter.begin(); // [2026-10-13 10:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — trần lời gọi / op
  let res: Response;
  let text: string;
  try {
    res = await opsFetch()(`${FAA2_BASE}/${path.replace(/^\/+/, "")}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutS * 1000),
    });
    text = await res.text();
  } catch (err) {
    throw netFail("faa2", err);
  }
  if (res.status !== 200) throw astroHttpFail("faa2", res.status, text, retryAfterS(res));
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!data || typeof data !== "object") throw new OpsError(502, "provider_error", "freeastrologyapi.com: phản hồi không phải JSON");
  const d = data as Obj;
  if (typeof d.output === "string") {
    try {
      const inner: unknown = JSON.parse(d.output);
      if (inner && typeof inner === "object") d.output = inner;
    } catch {
      /* giữ chuỗi (natal-wheel-chart trả URL) */
    }
  }
  meter.calls++;
  return d;
}

// ── FAA: retry + backoff + mạch ngắt ────────────────────────────────────────────────────────────────────────────────────────
const BASE_DELAY = 250;
const MAX_DELAY = 5000;
const BREAKER_MS = 60_000;
const BREAKER_THRESHOLD = 3;
let breakerUntil = 0;
let abuseCount = 0;
let abuseWindowEnd = 0;

/** Chỉ cho test */
export function resetAstroHttpState(): void {
  breakerUntil = 0;
  abuseCount = 0;
  abuseWindowEnd = 0;
}
export const astroBreakerOpen = (): boolean => breakerUntil > clock();

const RETRYABLE = new Set([408, 429, 502, 503, 504]);

export type FaaOpts = { timeoutS?: number; maxAttempts?: number };

/** GET (payload = query) hoặc POST (payload = JSON) tới FAA (`path` bắt đầu bằng `/api/...`). Trả JSON object. */
export async function faaRequest(meter: AstroMeter, method: "GET" | "POST", path: string, payload: Obj, o: FaaOpts = {}): Promise<Obj> {
  const key = astroKeyOf("faa");
  if (!key) throw notReady("faa");
  if (breakerOpen()) throw new OpsError(429, "provider_busy", "freeastroapi.com: mạch ngắt đang mở (nhà cung cấp phạt lạm dụng)", { retry_after_s: Math.max(1, Math.ceil((breakerUntil - clock()) / 1000)) });
  meter.begin(); // [2026-10-13 10:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — trần lời gọi / op
  const timeoutS = o.timeoutS ?? 12;
  const maxAttempts = o.maxAttempts ?? 4;
  let url = `${FAA_BASE}${path.startsWith("/") ? path : `/${path}`}`;
  let body: string | undefined;
  if (method === "GET") {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(payload)) {
      if (v === undefined || v === null) continue;
      qs.append(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
    }
    const s = qs.toString();
    if (s) url += `${url.includes("?") ? "&" : "?"}${s}`;
  } else body = JSON.stringify(payload);
  let last: OpsError = new OpsError(502, "provider_error", "freeastroapi.com: lỗi không rõ");
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    let text: string;
    try {
      res = await opsFetch()(url, {
        method,
        headers: { accept: "application/json", "content-type": "application/json", "x-api-key": key },
        ...(body !== undefined ? { body } : {}),
        signal: AbortSignal.timeout(timeoutS * 1000),
      });
      text = await res.text();
    } catch (err) {
      last = netFail("faa", err);
      if (attempt >= maxAttempts) break;
      await backoff(attempt, undefined);
      continue;
    }
    if (res.status >= 200 && res.status < 300) {
      abuseCount = 0;
      const raw = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
      let j: unknown = {};
      if (raw !== "") {
        try {
          j = JSON.parse(raw);
        } catch {
          throw new OpsError(502, "provider_error", "freeastroapi.com: JSON không hợp lệ");
        }
      }
      meter.calls++;
      return j && typeof j === "object" && !Array.isArray(j) ? (j as Obj) : { data: j };
    }
    let errCode = "";
    try {
      const b = JSON.parse(text) as Obj;
      errCode = String(b?.error?.code ?? b?.code ?? (typeof b?.error === "string" ? b.error : "") ?? "");
    } catch {
      /* không phải JSON */
    }
    const ra = retryAfterS(res);
    if (res.status === 429 && errCode === "abuse_penalty_active") {
      if (clock() > abuseWindowEnd) abuseCount = 0;
      abuseCount++;
      abuseWindowEnd = clock() + BREAKER_MS * 2;
      if (abuseCount >= BREAKER_THRESHOLD) {
        breakerUntil = clock() + BREAKER_MS;
        abuseCount = 0;
        throw new OpsError(429, "provider_busy", "freeastroapi.com: abuse_penalty_active - mạch ngắt mở 60 s", { retry_after_s: 60 });
      }
    }
    last = astroHttpFail("faa", res.status, text, ra);
    if (!RETRYABLE.has(res.status) || attempt >= maxAttempts) break;
    await backoff(attempt, ra);
  }
  throw last;
}

const breakerOpen = (): boolean => breakerUntil > clock();

async function backoff(attempt: number, retryAfter: number | undefined): Promise<void> {
  let ms: number;
  if (retryAfter && retryAfter > 0) ms = Math.min(retryAfter * 1000, MAX_DELAY);
  else {
    ms = Math.min(BASE_DELAY * 2 ** (attempt - 1), MAX_DELAY);
    const jitter = Math.floor(ms * 0.2);
    ms = Math.max(0, ms + Math.floor(Math.random() * (2 * jitter + 1)) - jitter);
  }
  if (ms > 0) await sleep(ms);
}
