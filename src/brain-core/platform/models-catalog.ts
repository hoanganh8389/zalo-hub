import { getEffectiveLlmSettings } from "../../config/runtime-llm-settings.js";
import { peekSnapshot, getSnapshot } from "../entitlement/store.js";
import { isAllowed } from "../llm/model-allowed.js";
import { isOpenRouter } from "../llm/tenant-model.js";
import { brainLogger } from "../log.js";

const log = brainLogger("models-catalog");

/**
 * A8.5 (mở khoá B4.4) - danh mục model của provider nền tảng mà CELL đang dùng, để bộ chọn "Model theo mục đích" của ops
 * console chỉ đưa ra model thật sự gọi được. Kéo `GET <openrouter>/models` bằng khoá nền tảng (không tốn token), cache
 * 10 phút; lỗi mạng ⇒ trả bản cache cũ kèm `stale:true`. Chỉ trường mô tả - không khoá, không URL provider.
 * Có `key_id` ⇒ thêm `allowed` theo `model_policy` của snapshot C-1 của key đó.
 */

export const MODELS_CACHE_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;

export type CatalogModel = {
  id: string;
  name: string;
  context_length: number | null;
  input_modalities: string[];
  output_modalities: string[];
  prompt_usd_per_mtok: number | null;
  completion_usd_per_mtok: number | null;
  supports_tools: boolean;
  supports_reasoning: boolean;
};

let cache: { at: number; models: CatalogModel[] } | null = null;

function perMillion(v: unknown): number | null {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e4) / 1e4 : null;
}

function strs(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Một phần tử `data[]` của OpenRouter `/models` → CatalogModel; thiếu `id` ⇒ null */
export function mapOpenRouterModel(raw: unknown): CatalogModel | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, any>;
  if (typeof m.id !== "string" || !m.id) return null;
  const params = strs(m.supported_parameters);
  return {
    id: m.id,
    name: typeof m.name === "string" ? m.name : m.id,
    context_length: Number.isFinite(Number(m.context_length)) ? Number(m.context_length) : null,
    input_modalities: strs(m.architecture?.input_modalities),
    output_modalities: strs(m.architecture?.output_modalities),
    prompt_usd_per_mtok: perMillion(m.pricing?.prompt),
    completion_usd_per_mtok: perMillion(m.pricing?.completion),
    supports_tools: params.includes("tools"),
    supports_reasoning: params.includes("reasoning") || params.includes("include_reasoning"),
  };
}

export type CatalogResult =
  | { ok: true; provider: "openrouter"; stale: boolean; fetched_at: string; models: (CatalogModel & { allowed?: boolean })[] }
  | { ok: false; status: 503 | 502; code: "provider_not_configured" | "provider_unreachable"; message: string; hint: string };

export async function modelsCatalog(opts: { keyId?: number; q?: string; fetch?: typeof fetch; now?: () => number } = {}): Promise<CatalogResult> {
  const now = opts.now ?? Date.now;
  const llm = getEffectiveLlmSettings();
  if (llm.provider !== "openai-compatible" || !isOpenRouter(llm.baseUrl) || !llm.apiKey) {
    return {
      ok: false,
      status: 503,
      code: "provider_not_configured",
      message: "Cell chưa cấu hình OpenRouter nền tảng",
      hint: "Nhập base URL https://openrouter.ai/api/v1 và khoá sk-or… ở trang Providers của cell.",
    };
  }
  let stale = false;
  if (!cache || now() - cache.at >= MODELS_CACHE_MS) {
    try {
      const res = await (opts.fetch ?? globalThis.fetch)(`${llm.baseUrl!.replace(/\/+$/, "")}/models`, {
        headers: { authorization: `Bearer ${llm.apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => null)) as { data?: unknown[] } | null;
      if (!res.ok || !Array.isArray(body?.data)) throw new Error(`http_${res.status}`);
      cache = { at: now(), models: body!.data.map(mapOpenRouterModel).filter((m): m is CatalogModel => m !== null) };
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không lấy được danh mục model của OpenRouter");
      if (!cache) {
        return { ok: false, status: 502, code: "provider_unreachable", message: "Không lấy được danh mục model từ OpenRouter", hint: "Kiểm tra mạng ra ngoài của cell và khoá nền tảng (xem /wp/providers/health)." };
      }
      stale = true;
    }
  }
  const q = (opts.q ?? "").trim().toLowerCase();
  let models: (CatalogModel & { allowed?: boolean })[] = q ? cache!.models.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) : [...cache!.models];
  if (opts.keyId && opts.keyId > 0) {
    const snap = peekSnapshot(opts.keyId) ?? (await getSnapshot(opts.keyId));
    models = models.map((m) => ({ ...m, allowed: snap ? isAllowed(m.id, snap.model_policy) : false }));
  }
  return { ok: true, provider: "openrouter", stale, fetched_at: new Date(cache!.at).toISOString(), models };
}

/**
 * PHASE-0.87 (mức suy nghĩ theo lượt) - `supports_reasoning` của một model đọc từ bộ nhớ đệm, không gọi mạng.
 * null = không có trong bộ nhớ đệm (chưa tải danh mục / model ngoài OpenRouter) ⇒ người gọi giữ mức, không đoán.
 */
export function cachedSupportsReasoning(modelId: string): boolean | null {
  const m = cache?.models.find((x) => x.id === modelId);
  return m ? m.supports_reasoning : null;
}

/**
 * [2026-10-13 01:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B6 — giá vốn từ bảng giá OpenRouter của cell khi provider không báo `usage.cost`
 * (`cost_source = price_table`). Chỉ đọc bộ nhớ đệm (gọi trong luồng ghi sổ, không chờ mạng); null = model chưa có trong đệm ⇒ người gọi
 * ghi 0 kèm `cost_source = none` và hâm đệm cho lần sau (`warmModelsCatalog`).
 */
export function priceFromCatalog(modelId: string, promptTokens: number, completionTokens: number): number | null {
  const m = cache?.models.find((x) => x.id === modelId);
  if (!m || m.prompt_usd_per_mtok === null || m.completion_usd_per_mtok === null) return null;
  return (Math.max(0, promptTokens) * m.prompt_usd_per_mtok + Math.max(0, completionTokens) * m.completion_usd_per_mtok) / 1e6;
}

// [2026-10-13 07:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B35 (G6) — đệm nguội thì `priceFromCatalog` luôn null ⇒ giá 0 âm thầm. `ensureModelsCatalog` CHỜ (có trần) đệm ấm TRƯỚC khi định giá; lần kéo
// hỏng thì nghỉ 30 giây rồi mới thử lại (không chặn mọi lượt ghi sổ khi OpenRouter / mạng chết).
const WARM_WAIT_MS = 3_000;
const WARM_RETRY_MS = 30_000;
let warmFailedAt = 0;
let warmInflight: Promise<void> | null = null;

export function isModelsCatalogWarm(now: number = Date.now()): boolean {
  return !!cache && now - cache.at < MODELS_CACHE_MS;
}

/** Chờ đệm danh mục ấm (tối đa `maxWaitMs`); không ném. true = đệm có dữ liệu sau khi chờ (kể cả đệm cũ). */
export async function ensureModelsCatalog(maxWaitMs: number = WARM_WAIT_MS): Promise<boolean> {
  if (isModelsCatalogWarm()) return true;
  if (cache && Date.now() - warmFailedAt < WARM_RETRY_MS) return true; // đệm cũ còn dùng được, vừa thử hỏng
  if (!cache && Date.now() - warmFailedAt < WARM_RETRY_MS) return false;
  if (!warmInflight) {
    warmInflight = modelsCatalog()
      .then((r) => {
        if (!r.ok || r.stale) warmFailedAt = Date.now();
      })
      .catch(() => {
        warmFailedAt = Date.now();
      })
      .finally(() => {
        warmInflight = null;
      });
  }
  await Promise.race([warmInflight, new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs).unref?.())]);
  return !!cache;
}

/** Hâm đệm danh mục (nền, không ném) - bảng giá cho lần ghi sổ sau */
export function warmModelsCatalog(): void {
  if (cache && Date.now() - cache.at < MODELS_CACHE_MS) return;
  void modelsCatalog().catch(() => undefined);
}

/** Chỉ cho test */
export function setModelsCatalogForTest(models: CatalogModel[]): void {
  cache = { at: Date.now(), models };
}

/** Chỉ cho test */
export function resetModelsCatalog(): void {
  cache = null;
  warmFailedAt = 0;
  warmInflight = null;
}
