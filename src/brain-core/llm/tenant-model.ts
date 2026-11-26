import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { LoiCauHinhLlm } from "../../agent/llm-config-error.js";
import { ROUTER_PROVIDER_OPTIONS_KEY, type ReasoningEffort } from "../../agent/reasoning-options.js";
import { getEffectiveLlmSettings } from "../../config/runtime-llm-settings.js";
import { peekSnapshot } from "../entitlement/store.js";
import { purposeConfig } from "../platform/config-store.js";
import { usageMetadataExtractor } from "../usage/read-usage.js";
import { allowedFallbacks, chooseModel, type ModelSource } from "./choose-model.js";
import { bizcityChatModelId } from "./chat-model-id.js";
import { BrainDeniedError } from "./errors.js";
import { outputCap } from "./output-cap.js";
import { chooseOpenAiDirectModel, isOpenAiDirect, openAiBodyCompat, openAiModelId, withOpenAiModelFallback } from "./openai-direct.js";
import { createLogger } from "../../shared/logger.js"; // [2026-11-26 Johnny Chu - Chu Hoàng Anh] gọi OpenAI trực tiếp

/**
 * A1.3 (D-S81-1, R-PF-8) - lượt của TENANT gọi thẳng provider từ cell bằng khoá nền tảng (cấu hình chung của cell,
 * khoá OpenRouter `sk-or…` trong runtime_settings), KHÔNG qua Hub Branch 21 on-behalf nữa. Quyền do snapshot C-1 quyết
 * (model_policy, max_tokens_cap), model theo mục đích do platform config C-2 quyết. Đây là chỗ DUY NHẤT dựng provider
 * client cho tenant (provider boundary, master §0.2).
 */

const log = createLogger("tenant-model");

export const DEFAULT_TENANT_PURPOSE = "bot_zalo";
export const OPENROUTER_TITLE = "BizCity zalo-hub";

export type TenantModelRequest = {
  tenantId: number;
  /** Model riêng của agent (bundle), rỗng = không đặt */
  agentModel?: string | null;
  /** Mục đích C-2; mặc định `bot_zalo` */
  purpose?: string | null;
};

export type TenantModelChoice = {
  model: string;
  source: ModelSource;
  purpose: string;
  fallbacks: string[];
  provider: "openrouter" | "openai-compatible";
  baseUrl: string;
  apiKey: string;
  domain: string;
  /** OpenAI trực tiếp: model của trang Providers (id trần) để gọi lại khi OpenAI báo `model_not_found` cho model mục đích; "" = không có */
  fallbackModel: string;
};

export function isOpenRouter(baseUrl: string | undefined): boolean {
  try {
    return /(^|\.)openrouter\.ai$/i.test(new URL(baseUrl ?? "").hostname);
  } catch {
    return false;
  }
}

/** Chọn model + endpoint cho một lượt tenant. Ném `LoiCauHinhLlm` (cell thiếu cấu hình) hoặc `BrainDeniedError` (không model nào được phép). */
export function chooseTenantModel(req: TenantModelRequest): TenantModelChoice {
  const base = getEffectiveLlmSettings();
  if (base.provider !== "openai-compatible") {
    throw new LoiCauHinhLlm(
      "base_url",
      "Lượt của tenant đi qua OpenRouter: cấu hình chung của cell phải là kiểu openai-compatible (base URL https://openrouter.ai/api/v1) - sửa ở trang Providers.",
    );
  }
  if (!base.apiKey) {
    throw new LoiCauHinhLlm(
      "api_key",
      base.apiKeyHong
        ? "Không giải mã được khoá OpenRouter nền tảng - CREDENTIALS_ENCRYPTION_KEY có thể đã đổi. Nhập lại ở trang Providers."
        : "Cell chưa có khoá OpenRouter nền tảng - nhập ở trang Providers.",
    );
  }
  if (!base.baseUrl) {
    throw new LoiCauHinhLlm("base_url", "Cell chưa có base URL cho OpenRouter - nhập ở trang Providers.");
  }
  const purpose = (req.purpose ?? "").trim() || DEFAULT_TENANT_PURPOSE;
  const snapshot = peekSnapshot(req.tenantId);
  const policy = snapshot?.model_policy ?? null;
  const pc = purposeConfig(purpose) ?? (purpose !== DEFAULT_TENANT_PURPOSE ? purposeConfig(DEFAULT_TENANT_PURPOSE) : null);
  // [2026-11-26 Johnny Chu - Chu Hoàng Anh] Base URL = api.openai.com: vẫn theo MỤC ĐÍCH nhưng chỉ nhận id OpenAI (id hãng khác bị bỏ qua), model của
  // trang Providers là chốt cuối; vẫn qua model_policy của gói. Xem openai-direct.ts.
  const direct = isOpenAiDirect(base.baseUrl);
  const r = direct
    ? chooseOpenAiDirectModel({ agentModel: req.agentModel, purpose: pc, policy, cellDefault: base.model })
    : chooseModel({ agentModel: req.agentModel, purpose: pc, policy, cellDefault: base.model });
  if (!r.ok) throw new BrainDeniedError("model_not_allowed", `đã thử ${r.tried.length} model`);
  return {
    // :batch là biến thể chỉ cho Batch API - mọi lời gọi của cell là chat (xem chat-model-id.ts)
    model: direct ? openAiModelId(bizcityChatModelId(r.model)) : bizcityChatModelId(r.model),
    source: r.source,
    purpose,
    fallbacks: direct ? [] : allowedFallbacks(r.model, pc, policy).map(bizcityChatModelId),
    provider: isOpenRouter(base.baseUrl) ? "openrouter" : "openai-compatible",
    baseUrl: base.baseUrl,
    apiKey: base.apiKey,
    domain: (snapshot?.key.domain ?? "").trim(),
    fallbackModel: direct && chooseOpenAiDirectModel({ cellDefault: base.model, policy }).ok ? openAiModelId(base.model) : "",
  };
}

/** Model của AI SDK cho lượt tenant. `fetchImpl` = fetch làm sạch của llm-provider (bug đuôi SSE). */
export function tenantLanguageModel(
  req: TenantModelRequest,
  sessionHeaders: Record<string, string>,
  fetchImpl?: typeof fetch,
): LanguageModel {
  const c = chooseTenantModel(req);
  const provider = createOpenAICompatible({
    name: ROUTER_PROVIDER_OPTIONS_KEY,
    baseURL: c.baseUrl,
    apiKey: c.apiKey,
    headers: {
      ...sessionHeaders,
      ...(c.domain ? { "HTTP-Referer": `https://${c.domain}` } : {}),
      "X-Title": OPENROUTER_TITLE,
    },
    ...(fetchImpl || c.fallbackModel
      ? {
          fetch: c.fallbackModel
            ? withOpenAiModelFallback(fetchImpl ?? globalThis.fetch, c.fallbackModel, (from, to) =>
                log.warn({ tenantId: req.tenantId, purpose: c.purpose, from, to }, "OpenAI báo model_not_found cho model mục đích - gọi lại bằng model của trang Providers"),
              )
            : fetchImpl!,
        }
      : {}),
    includeUsage: true,
    // OpenAI trực tiếp: max_tokens ⇒ max_completion_tokens (model mới từ chối max_tokens)
    ...(isOpenAiDirect(c.baseUrl) ? { transformRequestBody: openAiBodyCompat } : {}),
    metadataExtractor: usageMetadataExtractor,
  });
  return provider(c.model);
}

/** Mức suy nghĩ của lượt tenant: `purposes[p].reasoning` nếu platform có mục đích đó, không thì `fallback` */
export function tenantReasoningEffort(purpose: string | null | undefined, fallback: ReasoningEffort): ReasoningEffort {
  const pc = purposeConfig((purpose ?? "").trim() || DEFAULT_TENANT_PURPOSE);
  return pc ? pc.reasoning : fallback;
}

/**
 * Tham số thêm vào body OpenRouter (spread qua providerOptions của openai-compatible): ưu tiên provider (`provider.sort`
 * theo `provider_prefs.openrouter`), danh sách model dự phòng (`models`), bật usage accounting. Endpoint không phải
 * OpenRouter ⇒ không thêm gì (router khác có thể 400 với khoá lạ).
 */
export function tenantBodyExtras(choice: Pick<TenantModelChoice, "provider" | "fallbacks">, providerPrefs: Record<string, unknown> | undefined): Record<string, unknown> {
  if (choice.provider !== "openrouter") return {};
  const out: Record<string, unknown> = { usage: { include: true } };
  if (providerPrefs && Object.keys(providerPrefs).length > 0) out.provider = providerPrefs;
  if (choice.fallbacks.length > 0) out.models = choice.fallbacks;
  return out;
}

/**
 * [2026-10-09 08:55 PM Johnny Chu - Chu Hoàng Anh] ba nguồn của trần output, để log nói thẳng nguồn nào đang cắt (ca 0562 608 899 20:12: finishReason=length ở 1500 token
 * trong khi trang Cấu hình ghi 16384). Chỉ đọc, không đổi hành vi.
 */
export function tenantOutputCapSources(tenantId: number, purpose: string | null | undefined, tuningMax: number | undefined): { tuning: number | undefined; purposeMax: number | null | undefined; snapshotCap: number | null | undefined; effective: number | undefined } {
  const pc = tenantId > 0 ? purposeConfig((purpose ?? "").trim() || DEFAULT_TENANT_PURPOSE) : undefined;
  const snap = tenantId > 0 ? peekSnapshot(tenantId)?.max_tokens_cap : undefined;
  return { tuning: tuningMax, purposeMax: pc?.max_tokens, snapshotCap: snap, effective: tenantOutputCap(tenantId, purpose, tuningMax) };
}

/** A1.4 - trần output của lượt tenant = min(tuning, purpose.max_tokens, snapshot.max_tokens_cap) */
export function tenantOutputCap(tenantId: number, purpose: string | null | undefined, tuningMax: number | undefined): number | undefined {
  if (tenantId <= 0) return outputCap(tuningMax);
  const pc = purposeConfig((purpose ?? "").trim() || DEFAULT_TENANT_PURPOSE);
  return outputCap(tuningMax, pc?.max_tokens, peekSnapshot(tenantId)?.max_tokens_cap);
}
