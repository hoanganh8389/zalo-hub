/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B43 — cấu hình LLM theo mục đích THUỘC CELL (Q107-44: cell là nơi cấu hình duy nhất)
//
// Một khoá JSON `llm_purposes` trong runtime_settings: { version, updated_at, purposes{p:{primary,fallback[],no_fallback,reasoning,max_tokens}},
// provider_prefs{openrouter{sort}} }. `version` tăng sau MỖI lần lưu. Module này chỉ phụ thuộc settings-cache để config-store.ts (C-2)
// import được mà không vòng; việc nhập một lần từ bản C-2 đã kéo nằm ở `config-import.ts`.
//
// `llm_config_source` = `cell` (mặc định) | `hub`. `hub` là ĐƯỜNG LÙI có tài liệu: bỏ qua cấu hình cell, mọi đường đọc
// `getPlatformConfig()` lại thấy đúng bản C-2 Hub đẩy như trước vòng 6.
import { z } from "zod";
import { readSetting, writeSetting } from "../config/settings-cache.js";

export const LLM_PURPOSES = [
  "chat", "fast", "router", "json", "reasoning", "answer", "agent", "vision", "image", "rerank", "embedding", "transcribe",
  "summary", "bot_zalo", "harness_job", "code", "planner", "executor", "slot_extract", "slide",
  // [2026-10-21 11:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18a — the names the background job really asks for (quest-live QUEST_PLAN_PURPOSE / QUEST_REVIEW_PURPOSE);
  // before this the planner read "plan" (absent ⇒ chat model) and the "planner" box steered nothing. "planner" stays as a READ alias of "plan".
  // No "compact" / "assemble" box: session-compact is built by code (no model call, AC-11) and the final assembly runs as a normal step turn.
  "plan", "review",
  // [2026-10-25 09:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B1 (D140-2) — the OCR box: the gateway OCR op already asks ["ocr","vision"] (ops/vision.ts OCR_SPEC) but had no box to set;
  // empty ⇒ vision ⇒ the image sidecar, as before. Read pages of scans, photos of invoices / handwriting, video frames (PHASE-0.140 doc 10 §4).
  "ocr",
] as const;

/** [2026-10-21 11:27 PM Johnny Chu - Chu Hoàng Anh] S127-B18a — purposes read through another one while their own box is empty (old data keeps working) */
export const PURPOSE_READ_ALIAS: Readonly<Record<string, string>> = { plan: "planner" };

/** Mục đích mặc định khi client gửi mục đích lạ (client không bao giờ lỗi vì cấu hình thiếu) */
export const FALLBACK_PURPOSE = "chat";

export const cellPurposeSchema = z
  .object({
    primary: z.string().max(191).default(""),
    fallback: z.array(z.string().max(191)).max(20).default([]),
    no_fallback: z.boolean().default(false),
    reasoning: z.enum(["off", "low", "medium", "high"]).default("off"),
    max_tokens: z.number().int().min(1).nullable().default(null),
  })
  .passthrough();

/**
 * [2026-11-26 Johnny Chu - Chu Hoàng Anh] Hai bộ mục đích song song, chọn bằng `provider_mode`:
 *   `openrouter` (mặc định, như trước): `purposes` — id kiểu OpenRouter (`openai/gpt-5-mini`, `deepseek/…`, `google/…`)
 *   `openai`: `openai_purposes` — id của OpenAI Platform API (`gpt-4.1-mini`, `gpt-5.6-luna`), mỗi mục đích tự chọn model riêng
 * Ca thật 2026-11-25: OpenRouter từ chối chat từ Việt Nam; chủ Cell chuyển sang OpenAI trực tiếp nhưng bảng mục đích toàn id OpenRouter.
 * Cả hai bộ được giữ nguyên khi đổi qua lại, đổi chế độ không mất cấu hình bộ kia.
 */
export const PROVIDER_MODES = ["openrouter", "openai"] as const;
export type ProviderMode = (typeof PROVIDER_MODES)[number];

const purposeMapSchema = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,47}$/), cellPurposeSchema);

export const cellLlmConfigSchema = z
  .object({
    version: z.number().int().min(1),
    updated_at: z.string().max(40).default(""),
    provider_mode: z.enum(PROVIDER_MODES).default("openrouter"),
    openai_purposes: purposeMapSchema.default({}),
    purposes: purposeMapSchema.default({}),
    provider_prefs: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
  })
  .passthrough();

export type CellLlmConfig = z.infer<typeof cellLlmConfigSchema>;
export type CellPurposeConfig = z.infer<typeof cellPurposeSchema>;

const CONFIG_KEY = "llm_purposes";
const SOURCE_KEY = "llm_config_source";

let memoRaw: string | undefined;
let memo: CellLlmConfig | null = null;

/** Nguồn cấu hình: `cell` (mặc định) hoặc `hub` (đường lùi - dùng lại bản C-2) */
export function configSource(): "cell" | "hub" {
  return readSetting(SOURCE_KEY)?.trim().toLowerCase() === "hub" ? "hub" : "cell";
}

/** Bản cell đang giữ (đồng bộ, parse lại chỉ khi chuỗi đổi); chưa có / hỏng ⇒ null */
export function readCellLlmConfig(): CellLlmConfig | null {
  const raw = readSetting(CONFIG_KEY);
  if (raw === memoRaw) return memo;
  memoRaw = raw;
  memo = null;
  if (raw) {
    try {
      const r = cellLlmConfigSchema.safeParse(JSON.parse(raw));
      if (r.success) memo = r.data;
    } catch {
      /* hỏng JSON ⇒ coi như chưa có, rơi về bản C-2 */
    }
  }
  return memo;
}

export function cellConfigVersion(): number {
  return readCellLlmConfig()?.version ?? 0;
}

/** Chế độ đang chạy: `openai` ⇒ bộ `openai_purposes`; còn lại (kể cả chưa có cấu hình) ⇒ `openrouter` như trước */
export function providerMode(): ProviderMode {
  return readCellLlmConfig()?.provider_mode ?? "openrouter";
}

/** Bộ mục đích đang HIỆU LỰC theo chế độ (đọc đồng bộ) */
export function activeCellPurposes(cfg: CellLlmConfig): CellLlmConfig["purposes"] {
  return cfg.provider_mode === "openai" ? cfg.openai_purposes : cfg.purposes;
}

/**
 * Lưu cả cấu hình; `version` = bản cũ + 1. Trả bản đã lưu.
 * `purposes` (bộ OpenRouter), `openai_purposes` và `provider_mode` vắng ⇒ giữ nguyên giá trị đang lưu: lưu bộ này không đụng bộ kia.
 */
export async function saveCellLlmConfig(next: {
  purposes?: Record<string, unknown>;
  openai_purposes?: Record<string, unknown>;
  provider_mode?: ProviderMode;
  provider_prefs?: Record<string, Record<string, unknown>>;
}): Promise<CellLlmConfig> {
  const held = readCellLlmConfig();
  const parsed = cellLlmConfigSchema.parse({
    version: cellConfigVersion() + 1,
    updated_at: new Date().toISOString(),
    provider_mode: next.provider_mode ?? held?.provider_mode ?? "openrouter",
    purposes: next.purposes ?? held?.purposes ?? {},
    openai_purposes: next.openai_purposes ?? held?.openai_purposes ?? {},
    provider_prefs: next.provider_prefs ?? held?.provider_prefs ?? {},
  });
  await writeSetting(CONFIG_KEY, JSON.stringify(parsed));
  return parsed;
}

export async function setConfigSource(source: "cell" | "hub"): Promise<void> {
  await writeSetting(SOURCE_KEY, source);
}

/** Chỉ cho test */
export function resetCellLlmConfigMemo(): void {
  memoRaw = undefined;
  memo = null;
}
