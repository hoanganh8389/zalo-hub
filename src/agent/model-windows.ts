/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-19 03:52 PM Johnny Chu - Chu Hoàng Anh] doc 122 §8 (W6, R-CTX-BUDGET) — cửa sổ ngữ cảnh THẬT của từng model trong chuỗi (chính + dự phòng).

/**
 * Vì sao: ngân sách cắt ngữ cảnh từng tính theo MỘT số chung (LLM_CONTEXT_WINDOW = 128k) trong khi OpenRouter có thể chạy lượt trên model dự phòng nhỏ hơn
 * (ca 12811: luna-pro 1,1 triệu → deepseek-chat trên DeepInfra, trần 32.768, lượt gửi 136.143 token). Cell cắt theo cửa sổ NHỎ NHẤT trong chuỗi.
 *
 * Nguồn: danh mục model công khai của OpenRouter (`/api/v1/models`: `context_length`, `supported_parameters`). Giữ trong bộ nhớ, lưu bền vào settings (sống qua khởi động lại),
 * làm mới sau 24 giờ. Không lấy được ⇒ KHÔNG đoán: trả `undefined` và ngân sách chỉ theo cấu hình như trước (không cắt oan model 1 triệu token vì mạng chập).
 */
import { readSetting, writeSetting } from "../config/settings-cache.js";

export type ModelInfo = { context: number; tools: boolean };

const KEY = "model_catalog";
const TTL_MS = 24 * 60 * 60_000;
const URL = "https://openrouter.ai/api/v1/models";

let mem: { at: number; map: Map<string, ModelInfo> } | null = null;
let inflight: Promise<void> | null = null;
/** lấy hỏng ⇒ nghỉ 10 phút (không để MỖI lượt chờ thêm vài giây vì mạng chập) */
let failedAt = 0;
const BACKOFF_MS = 10 * 60_000;

/** `openai/gpt-5.6-luna:nitro` → `openai/gpt-5.6-luna` (hậu tố là biến thể định tuyến, cùng cửa sổ); `:batch` không chạy chat nhưng cùng id gốc */
export const baseModelId = (id: string): string => id.trim().toLowerCase().replace(/:[a-z0-9_-]+$/, "");

export function parseOpenRouterModels(json: unknown): Map<string, ModelInfo> {
  const out = new Map<string, ModelInfo>();
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return out;
  for (const m of data) {
    const o = m as { id?: unknown; context_length?: unknown; supported_parameters?: unknown; top_provider?: { context_length?: unknown } } | null;
    if (!o || typeof o.id !== "string") continue;
    const ctx = [o.top_provider?.context_length, o.context_length].find((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 1000);
    if (!ctx) continue;
    const params = Array.isArray(o.supported_parameters) ? (o.supported_parameters as unknown[]) : [];
    out.set(baseModelId(o.id), { context: Math.floor(ctx), tools: params.includes("tools") });
  }
  return out;
}

export type CatalogDeps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  read?: (k: string) => string | undefined;
  write?: (k: string, v: string) => Promise<void>;
  /** chỉ gọi mạng khi base URL của cell là OpenRouter */
  enabled?: boolean;
  timeoutMs?: number;
};

const serialize = (map: Map<string, ModelInfo>): string => JSON.stringify(Object.fromEntries([...map].map(([k, v]) => [k, [v.context, v.tools ? 1 : 0]])));
function deserialize(raw: string | undefined): Map<string, ModelInfo> {
  const out = new Map<string, ModelInfo>();
  if (!raw) return out;
  try {
    for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) {
      if (Array.isArray(v) && typeof v[0] === "number") out.set(k, { context: v[0], tools: v[1] === 1 });
    }
  } catch {
    /* hỏng ⇒ coi như chưa có */
  }
  return out;
}

/**
 * Bảo đảm danh mục đã có trong bộ nhớ. Lần đầu: nạp bản lưu bền, nếu không có thì CHỜ lấy (tối đa `timeoutMs`). Các lần sau: bản trong bộ nhớ; quá 24 giờ thì làm mới ở NỀN
 * (lượt không bao giờ phải chờ). Không ném.
 */
export async function ensureModelCatalog(d: CatalogDeps = {}): Promise<void> {
  const now = (d.now ?? Date.now)();
  const read = d.read ?? readSetting;
  if (!mem) {
    const saved = deserialize(read(KEY));
    const at = Number(read(`${KEY}_at`) ?? 0) || 0;
    if (saved.size > 0) mem = { at, map: saved };
  }
  const fresh = mem && now - mem.at < TTL_MS;
  if (fresh || d.enabled === false || (failedAt > 0 && now - failedAt < BACKOFF_MS)) return;
  const refresh = (): Promise<void> => {
    inflight ??= (async () => {
      try {
        const res = await (d.fetchImpl ?? fetch)(URL, { signal: AbortSignal.timeout(d.timeoutMs ?? 4000) });
        if (!res.ok) {
          failedAt = now;
          return;
        }
        const map = parseOpenRouterModels(await res.json());
        if (map.size < 20) {
          failedAt = now; // danh mục rỗng / hỏng: giữ bản cũ
          return;
        }
        failedAt = 0;
        mem = { at: now, map };
        const write = d.write ?? writeSetting;
        await write(KEY, serialize(map));
        await write(`${KEY}_at`, String(now));
      } catch {
        failedAt = now; // mạng chập: giữ bản cũ, thử lại sau 10 phút
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };
  if (mem) {
    void refresh(); // có bản cũ: làm mới ở nền
    return;
  }
  await refresh(); // chưa có gì: chờ (có trần thời gian)
}

export const modelInfo = (model: string): ModelInfo | undefined => mem?.map.get(baseModelId(model));
export const modelWindow = (model: string): number | undefined => modelInfo(model)?.context;

/** cửa sổ NHỎ NHẤT trong chuỗi model đã biết; `unknown` = model không có trong danh mục (không đoán) */
export function chainWindow(chain: readonly string[], lookup: (m: string) => number | undefined = modelWindow): { min: number | undefined; per: { model: string; window: number | undefined }[]; unknown: string[] } {
  const per = chain.map((model) => ({ model, window: lookup(model) }));
  const known = per.map((p) => p.window).filter((w): w is number => typeof w === "number");
  return { min: known.length > 0 ? Math.min(...known) : undefined, per, unknown: per.filter((p) => p.window === undefined).map((p) => p.model) };
}

export function resetModelCatalogForTest(): void {
  mem = null;
  inflight = null;
  failedAt = 0;
}
export function seedModelCatalogForTest(entries: Record<string, ModelInfo>, at = Date.now()): void {
  mem = { at, map: new Map(Object.entries(entries).map(([k, v]) => [baseModelId(k), v])) };
}
