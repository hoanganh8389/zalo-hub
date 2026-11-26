import { createAnthropic } from "@ai-sdk/anthropic";
import { bizcityChatModelId } from "../brain-core/llm/chat-model-id.js";
import {
  isOpenAiDirect,
  openAiBodyCompat,
  openAiModelId,
  openAiReasoningEffort,
  openAiSupportsReasoning,
} from "../brain-core/llm/openai-direct.js"; // [2026-11-26 Johnny Chu - Chu Hoàng Anh] gọi OpenAI trực tiếp (api.openai.com)
import { cachedSupportsReasoning } from "../brain-core/platform/models-catalog.js";
import { usageMetadataExtractor } from "../brain-core/usage/read-usage.js"; // [2026-10-13 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { getEffectiveLlmSettings } from "../config/runtime-llm-settings.js";
import type { LlmProviderKind } from "../config/llm-provider-kind.js";
import { createLogger } from "../shared/logger.js";
import { cacheSessionHeaders } from "./cache-session-id.js";
import { createSanitizingFetch } from "./llm-response-sanitizer.js";
import {
  reasoningProviderOptions,
  ROUTER_PROVIDER_OPTIONS_KEY,
  type ReasoningEffort,
  type ReasoningOptions,
} from "./reasoning-options.js";
import { LoiCauHinhLlm } from "./llm-config-error.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import {
  chooseTenantModel,
  tenantBodyExtras,
  tenantLanguageModel,
  tenantReasoningEffort,
} from "../brain-core/llm/tenant-model.js";
import { getPlatformConfig } from "../brain-core/platform/config-store.js";

const log = createLogger("llm-provider");

// Chỉ bọc cho đường router proxy - Anthropic trực tiếp không có bug này
const sanitizingFetch = createSanitizingFetch({
  onSanitized: () =>
    log.warn("Router trả JSON dính đuôi SSE 'data: [DONE]' - đã cắt bỏ (bug 9Router, nên fix tận gốc)"),
});

/**
 * Chốt chặn rò khóa API: chỉ nhận override provider khi TRÙNG provider chung.
 *
 * `apiKey` và `baseUrl` luôn lấy từ cấu hình chung (per-agent key chưa có). Nên
 * một agent khai `modelProvider: "anthropic"` trong khi cấu hình chung là router
 * sẽ khiến `createAnthropic({ apiKey: <khóa router> })` gửi khóa của router
 * thành header `x-api-key` tới `api.anthropic.com` - vừa lộ credential sang bên
 * thứ ba vừa làm bot câm vì 401.
 *
 * Chặn ở ĐÂY chứ không chỉ ở giao diện hay ở biên API, vì đây là chỗ duy nhất
 * mọi đường đều đi qua: bản ghi lệch đã nằm sẵn trong DB (sửa tay từ trước), một
 * route mới quên kiểm, hay lỗi tải cấu hình làm giao diện không kịp khóa ô chọn.
 *
 * Bỏ luôn `modelName` khi từ chối provider: tên model được chọn CHO provider kia
 * (vd `claude-opus-5` cho Anthropic), gửi sang router chỉ nhận 400. Rơi hẳn về
 * cấu hình chung mới là trạng thái chạy được.
 */
export function doiProviderAnToan<P extends string>(
  base: { provider: P; model: string },
  override?: { modelProvider?: P | null; modelName?: string | null },
): { provider: P; model: string } {
  const muon = override?.modelProvider;
  if (muon && muon !== base.provider) {
    log.error(
      { agentProvider: muon, providerChung: base.provider },
      "Agent khai nhà cung cấp khác cấu hình chung nhưng chưa có API key riêng - BỎ QUA override để không gửi khóa sang nhầm bên. Sửa lại ở trang Agents.",
    );
    return { provider: base.provider, model: base.model };
  }
  return { provider: muon ?? base.provider, model: override?.modelName ?? base.model };
}

export type ModelOverride = {
  modelProvider?: LlmProviderKind | null;
  modelName?: string | null;
  /** Chỉ có nghĩa khi modelApiKey cũng có giá trị - xem `taiCauHinhRieng` */
  modelBaseUrl?: string | null;
  /**
   * Khóa API RIÊNG của agent (đã giải mã). Có giá trị = agent này chạy hẳn
   * provider/model/baseUrl của chính nó, KHÔNG merge với cấu hình chung -
   * khác `modelProvider`/`modelName` suông (vốn bị `doiProviderAnToan` chặn
   * nếu lệch provider chung, vì trước đây không có khóa riêng để dùng).
   */
  modelApiKey?: string | null;
  /** Mức suy nghĩ riêng của agent; null/undefined = theo mức mặc định chung */
  reasoningEffort?: ReasoningEffort | null;
  /**
   * PHASE-0.87 - mức người dùng CHỌN cho lượt này (web: Nhanh/Vừa/Cao/Sâu). Chỉ hạ được, không nâng: hiệu lực =
   * min(chọn, mức của agent/mục đích); model không hỗ trợ suy nghĩ ⇒ off. Vắng = hành vi cũ.
   */
  requestedEffort?: ReasoningEffort | null;
  /**
   * Tenant của LƯỢT (key_id > 0) - PHASE-0.81 D-S81-1: brain-core gọi thẳng OpenRouter bằng khoá nền tảng của cell,
   * model chọn theo snapshot C-1 + platform config C-2 (`src/brain-core/llm/tenant-model.ts`). Caller đặt bằng
   * `tenantOfTurn(account, agent)` - tenant của ACCOUNT, không phải của agent (R-BRAIN-CORE §2 #4). 0/null = cell-local.
   */
  tenantId?: number | null;
  /** Mục đích C-2 của lời gọi (`bot_zalo` | `summary` | `vision` | `test_turn` | `scheduled`); chỉ có nghĩa với tenant */
  purpose?: string | null;
};

/**
 * Agent có khóa API riêng thì dùng THẲNG provider/model/baseUrl/key của chính
 * nó, không đi qua `doiProviderAnToan` (đường đó chỉ tồn tại để chặn override
 * lệch KHI CHƯA CÓ khóa riêng - có khóa riêng rồi thì lệch provider là ĐÚNG Ý,
 * không phải rò rỉ credential nữa).
 */
function taiCauHinhRieng(
  override: ModelOverride,
): { provider: LlmProviderKind; model: string; baseUrl: string | undefined; apiKey: string } | null {
  if (!override.modelApiKey) return null;
  if (!override.modelProvider || !override.modelName) return null;
  return {
    provider: override.modelProvider,
    model: override.modelName,
    baseUrl: override.modelBaseUrl ?? undefined,
    apiKey: override.modelApiKey,
  };
}

/**
 * Chọn model theo thứ tự ưu tiên: khóa RIÊNG của agent (nếu có) -> override
 * agent + runtime_settings chung (qua `doiProviderAnToan`) -> env. Gọi mỗi
 * lượt agent nên đổi từ UI có hiệu lực ngay.
 * - openai-compatible: router proxy (9Router, LiteLLM, OpenRouter...) qua base URL
 * - anthropic: gọi thẳng API Anthropic
 * Agent có `modelApiKey` riêng (mã hóa, xem `agent-store.ts`) thì dùng THẲNG
 * provider/model/baseUrl/key của chính nó, không đụng cấu hình chung. Không có
 * khóa riêng thì API key/base URL vẫn luôn lấy từ cấu hình chung như cũ.
 */
export function resolveLanguageModel(
  override?: ModelOverride,
  /**
   * Thread đang xử lý - dùng dựng header phiên ổn định để router bật prompt
   * caching. Bỏ trống (summarizer, nút test kết nối) thì không gửi header:
   * đó là lượt một lần, không có prefix nào để tái dùng.
   */
  thread?: { accountId: string; threadId: string; contextEpoch?: number },
): LanguageModel {
  const sessionHeadersSom = thread
    ? cacheSessionHeaders(getTuning("LLM_CACHE_SESSION_ENABLED"), thread.accountId, thread.threadId, thread.contextEpoch ?? 0)
    : {};
  // Tenant: brain-core gọi OpenRouter bằng khoá nền tảng, model theo C-1/C-2 (D-S81-1). Không đi qua `doiProviderAnToan`:
  // bundle của tenant không mang khoá nên không có gì để rò; endpoint luôn là cấu hình chung của cell.
  if ((override?.tenantId ?? 0) > 0) {
    return tenantLanguageModel(
      { tenantId: override!.tenantId!, agentModel: override!.modelName, purpose: override!.purpose },
      sessionHeadersSom,
      sanitizingFetch,
    );
  }

  const rieng = override && taiCauHinhRieng(override);
  const base = getEffectiveLlmSettings();
  // Agent tự giải mã key hỏng thì `taiCauHinhRieng` trả null (coi như không có
  // key riêng) - rơi về cấu hình chung là kết cục AN TOÀN, khác hẳn khóa chung
  // hỏng (không còn đường nào khác để chạy nên phải throw, xem nhánh dưới).
  const settings = rieng
    ? { ...rieng, hasOverride: true, apiKeyHong: false }
    : { ...base, ...doiProviderAnToan(base, override) };
  if (!settings.apiKey) {
    // Khóa CÓ trong DB nhưng giải mã hỏng là chuyện khác hẳn "chưa nhập": nói
    // sai bệnh thì người dùng đi nhập lại key trong khi gốc rễ là
    // CREDENTIALS_ENCRYPTION_KEY đã đổi - và lúc đó cookie Zalo cũng hỏng theo.
    throw new LoiCauHinhLlm(
      "api_key",
      settings.apiKeyHong
        ? "Không giải mã được LLM API key đã lưu - CREDENTIALS_ENCRYPTION_KEY có thể đã đổi so với lúc lưu. Nhập lại key ở trang Providers, và kiểm tra cả phiên đăng nhập Zalo."
        : "Chưa cấu hình LLM API key - nhập ở trang Providers trên dashboard (hoặc LLM_API_KEY trong .env)",
    );
  }
  // Cùng nếp với API key: thiếu model thì báo ở ĐÂY chứ không chết lúc boot.
  // Không có nhánh này thì provider nhận model rỗng và người dùng nhận một lỗi
  // HTTP khó hiểu từ router thay vì câu nói rõ mình cần làm gì.
  if (!settings.model) {
    throw new LoiCauHinhLlm(
      "model",
      "Chưa cấu hình model - nhập ở trang Providers trên dashboard (hoặc LLM_MODEL trong .env)",
    );
  }

  const sessionHeaders = thread
    ? cacheSessionHeaders(
        getTuning("LLM_CACHE_SESSION_ENABLED"),
        thread.accountId,
        thread.threadId,
        thread.contextEpoch ?? 0,
      )
    : {};

  switch (settings.provider) {
    case "openai-compatible": {
      if (!settings.baseUrl) {
        throw new LoiCauHinhLlm(
          "base_url",
          "Chưa cấu hình base URL cho provider openai-compatible - nhập ở trang Providers trên dashboard",
        );
      }
      const provider = createOpenAICompatible({
        // Đổi name phải đổi cả ROUTER_PROVIDER_OPTIONS_KEY (reasoning-options.ts)
        name: ROUTER_PROVIDER_OPTIONS_KEY,
        baseURL: settings.baseUrl,
        apiKey: settings.apiKey,
        headers: sessionHeaders,
        fetch: sanitizingFetch,
        // Gửi `stream_options: {include_usage: true}`. Lượt agent đi đường
        // streaming (xem stream-text-result.ts), mà provider này mặc định KHÔNG
        // gửi cờ đó - với provider chỉ trả usage khi được hỏi thì mọi số token
        // của bot âm thầm về 0: log sai, bảng usage sai, trần token mất tác dụng.
        // Đo trên 9Router thì nó trả usage kể cả khi không hỏi, nhưng cả điểm
        // của `openai-compatible` là đổi provider bằng env mà không sửa code -
        // LiteLLM/OpenRouter/vLLM đều đòi cờ này.
        includeUsage: true,
        // [2026-11-26 Johnny Chu - Chu Hoàng Anh] OpenAI trực tiếp: max_tokens ⇒ max_completion_tokens (gpt-5.x / gpt-6.x / o-series từ chối max_tokens)
        ...(isOpenAiDirect(settings.baseUrl) ? { transformRequestBody: openAiBodyCompat } : {}),
        // [2026-10-13 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B34 (G4) — tenant 0 (chủ cell) cũng đọc `usage.cost` THẬT của OpenRouter như lượt tenant (tenant-model.ts) ⇒ `cost_usd` trong sổ cái không còn luôn null
        metadataExtractor: usageMetadataExtractor,
      });
      const chatId = bizcityChatModelId(settings.model); // :batch chỉ cho Batch API, cell gọi chat
      return provider(isOpenAiDirect(settings.baseUrl) ? openAiModelId(chatId) : chatId); // OpenAI viết id trần (không có "openai/")
    }
    case "anthropic": {
      // Gọi thẳng Anthropic thì header phiên vô nghĩa (không có router đọc),
      // nhưng gửi kèm cũng vô hại và giữ hành vi đồng nhất giữa 2 nhánh.
      const provider = createAnthropic({ apiKey: settings.apiKey, headers: sessionHeaders });
      return provider(bizcityChatModelId(settings.model)); // :batch chỉ cho Batch API, cell gọi chat
    }
    case "google": {
      // PHẢI đi provider riêng của Google, KHÔNG dùng shim OpenAI của họ qua
      // `openai-compatible`. Gemini 3 trả kèm mỗi function call một
      // "thought_signature" và BẮT BUỘC nhận lại nó ở lượt sau; shim đưa chữ ký
      // đó ở `tool_calls[].extra_content.google.thought_signature`, mà
      // `@ai-sdk/openai-compatible` chỉ đọc các trường chuẩn OpenAI nên vứt mất.
      // Hệ quả đo thật 06/08/2026: mọi lượt CÓ GỌI TOOL chết bằng 400
      // "Function call is missing a thought_signature in functionCall parts",
      // chat chay thì vẫn sống. Provider này giữ chữ ký giúp (vercel/ai#10344,
      // #11413 - đã đóng).
      const provider = createGoogleGenerativeAI({
        apiKey: settings.apiKey,
        headers: sessionHeaders,
        // Bỏ trống thì SDK tự dùng endpoint của Google - xem `baseUrlChoGoogle`
        ...(baseUrlChoGoogle(settings.baseUrl) ? { baseURL: baseUrlChoGoogle(settings.baseUrl)! } : {}),
      });
      return provider(bizcityChatModelId(settings.model)); // :batch chỉ cho Batch API, cell gọi chat
    }
  }
}

/**
 * Base URL dùng được cho provider Google, hoặc `undefined` để SDK tự dùng
 * endpoint mặc định của hãng.
 *
 * Làm HAI việc, cả hai đều vì base URL cũ nằm lại trong DB khi người dùng đổi ô
 * "Kiểu kết nối":
 *
 * 1. GỠ ĐUÔI "/openai". Google có hai endpoint trên cùng host: API riêng ở
 *    `/v1beta` và lớp giả OpenAI ở `/v1beta/openai`. Provider này nói API
 *    riêng, trỏ vào lớp giả kia là 404. Nút chọn nhanh "Google Gemini" trước
 *    đây điền đúng cái đuôi ấy, nên cấu hình đang lưu chắc chắn có.
 * 2. BỎ HẲN base URL của hãng KHÁC. Người đang chạy OpenRouter hay 9Router mà
 *    đổi sang Google thì URL cũ vẫn còn - gửi khóa Google sang đó là vừa lộ
 *    khóa sang bên thứ ba vừa nhận 401 khó hiểu. Cùng loại tai nạn mà
 *    `doiProviderAnToan` chặn ở tầng provider, nên chặn theo cùng cách: thà bỏ
 *    qua cấu hình lệch để rơi về trạng thái chạy được.
 */
export function baseUrlChoGoogle(baseUrl: string | undefined): string | undefined {
  if (!baseUrl) return undefined;
  const sach = baseUrl.trim().replace(/\/+$/, "").replace(/\/openai$/i, "");
  if (!sach) return undefined;
  try {
    // Chỉ nhận đúng host của Google; chuỗi không parse được cũng bỏ qua
    if (!/(^|\.)googleapis\.com$/i.test(new URL(sach).hostname)) return undefined;
  } catch {
    return undefined;
  }
  return sach;
}

/**
 * providerOptions bật thinking cho lượt agent, theo provider ĐANG hiệu lực
 * (override của agent thắng runtime settings thắng env - cùng thứ tự với
 * resolveLanguageModel để không bao giờ lệch model một đằng options một nẻo).
 * Summarizer và nút test kết nối không truyền options này - việc nhẹ, không
 * cần đốt token thinking.
 */
export function resolveReasoningOptions(override?: ModelOverride) {
  // Agent có khóa riêng thì provider THẬT SỰ chạy là provider của chính nó -
  // đọc qua `doiProviderAnToan` trong ca này sẽ SAI (nó không biết gì về khóa
  // riêng, chỉ so lệch với cấu hình chung). Không có khóa riêng thì vẫn đi qua
  // `doiProviderAnToan` như cũ: agent khai provider lệch mà không có khóa thì
  // override bị bỏ qua ở `resolveLanguageModel`, đọc thô ở đây sẽ dựng
  // `providerOptions` cho namespace của provider KHÔNG chạy.
  const { provider, model } = modelHieuLuc(override);
  const effort = resolveReasoningEffort(override);
  let opts: ReasoningOptions | undefined;
  if (provider === "openai-compatible" && isOpenAiDirect(baseUrlHieuLuc(override))) {
    // OpenAI trực tiếp: model thường (gpt-4.1, gpt-4o) trả 400 với reasoning_effort ⇒ chỉ gửi cho model suy nghĩ, và chỉ low|medium|high
    const e = openAiSupportsReasoning(model) ? openAiReasoningEffort(effort) : undefined;
    opts = e ? { [ROUTER_PROVIDER_OPTIONS_KEY]: { reasoningEffort: e } } : undefined;
  } else {
    opts = reasoningProviderOptions(provider, effort);
  }
  if ((override?.tenantId ?? 0) <= 0) return opts;
  // Tenant (A8.2): ưu tiên provider + model dự phòng + usage accounting của OpenRouter, spread vào body
  let extras: Record<string, unknown> = {};
  try {
    const c = chooseTenantModel({ tenantId: override!.tenantId!, agentModel: override!.modelName, purpose: override!.purpose });
    extras = tenantBodyExtras(c, getPlatformConfig()?.provider_prefs.openrouter);
  } catch {
    // Chọn model hỏng thì resolveLanguageModel ném đúng lỗi - options không phải chỗ báo
  }
  if (Object.keys(extras).length === 0) return opts;
  const cu = opts?.[ROUTER_PROVIDER_OPTIONS_KEY] ?? {};
  return { ...(opts ?? {}), [ROUTER_PROVIDER_OPTIONS_KEY]: { ...cu, ...(extras as typeof cu) } };
}

/**
 * Provider + model THẬT SỰ sẽ chạy, sau khi đã bỏ qua override không an toàn.
 *
 * Mọi nơi cần suy ra "model nào đang chạy" phải gọi hàm này thay vì tự đọc
 * `override?.modelProvider ?? base.provider` - đó là cách bốn chỗ trong repo
 * từng trôi khỏi nhau.
 */
export function modelHieuLuc(override?: ModelOverride): { provider: LlmProviderKind; model: string } {
  if ((override?.tenantId ?? 0) > 0) {
    try {
      const c = chooseTenantModel({ tenantId: override!.tenantId!, agentModel: override!.modelName, purpose: override!.purpose });
      return { provider: "openai-compatible", model: c.model };
    } catch {
      return { provider: "openai-compatible", model: "" };
    }
  }
  const rieng = override && taiCauHinhRieng(override);
  if (rieng) return { provider: rieng.provider, model: rieng.model };
  return doiProviderAnToan(getEffectiveLlmSettings(), override);
}

/**
 * Mức suy nghĩ hiệu lực: agent đặt riêng thắng mức mặc định ở trang Cấu hình. Tenant (A1.4): mức của mục đích trong
 * platform config C-2 (ops console quyết chi phí suy nghĩ); platform chưa có mục đích đó thì theo agent/tuning như cũ.
 */
export function resolveReasoningEffort(override?: ModelOverride): ReasoningEffort {
  return explainReasoningEffort(override).effective;
}

/** Vì sao mức chạy thật thấp hơn mức người dùng chọn (null = không bị hạ) */
export type EffortLimit = "effort_model_unsupported" | "effort_capped";

export type EffortDecision = {
  effective: ReasoningEffort;
  /** mức người dùng chọn cho lượt (vắng = lượt không chọn) */
  requested: ReasoningEffort | null;
  /** chỉ có khi effective THẤP HƠN requested: model không hỗ trợ suy nghĩ thắng trần của agent */
  limit: EffortLimit | null;
};

/**
 * PHASE-0.87 - mức suy nghĩ hiệu lực kèm lý do bị hạ, để adapter báo rõ cho client (không âm thầm chạy mức thấp hơn).
 *   trần = mức của agent / mục đích tenant; chọn > trần ⇒ `effort_capped`;
 *   danh mục OpenRouter đã đệm nói model không suy nghĩ ⇒ off + `effort_model_unsupported`;
 *   model không có trong danh mục ⇒ giữ mức, không đoán, không báo.
 */
export function explainReasoningEffort(override?: ModelOverride): EffortDecision {
  const rieng = override?.reasoningEffort ?? getTuning("LLM_REASONING_EFFORT");
  const tran = (override?.tenantId ?? 0) > 0 ? tenantReasoningEffort(override?.purpose, rieng) : rieng;
  const requested = override?.requestedEffort ?? null;
  if (!requested) return { effective: tran, requested: null, limit: null };
  let effective = minEffort(requested, tran);
  let limit: EffortLimit | null = EFFORT_RANK[effective] < EFFORT_RANK[requested] ? "effort_capped" : null;
  if (effective !== "off" && modelSupportsReasoning(override!) === false) {
    effective = "off";
    limit = "effort_model_unsupported";
  }
  return { effective, requested, limit };
}

const EFFORT_RANK: Record<ReasoningEffort, number> = { off: 0, low: 1, medium: 2, high: 3, xhigh: 4 };

/** Mức thấp hơn của hai mức (trần của agent luôn thắng lựa chọn của người dùng) */
export function minEffort(a: ReasoningEffort, b: ReasoningEffort): ReasoningEffort {
  return EFFORT_RANK[a] <= EFFORT_RANK[b] ? a : b;
}

/** Model của lượt có hỗ trợ suy nghĩ không, theo danh mục OpenRouter đã đệm; null = không biết */
function modelSupportsReasoning(override: ModelOverride): boolean | null {
  let model = "";
  try {
    model = (override.tenantId ?? 0) > 0
      ? chooseTenantModel({ tenantId: override.tenantId!, agentModel: override.modelName, purpose: override.purpose }).model
      : modelHieuLuc(override).model;
  } catch {
    return null;
  }
  if (!model) return null;
  // Danh mục OpenRouter không biết id trần của OpenAI (trả null ⇒ "giữ mức"): ở chế độ trực tiếp tự quyết bằng id
  if (isOpenAiDirect(baseUrlHieuLuc(override))) return openAiSupportsReasoning(model);
  return cachedSupportsReasoning(model);
}

/**
 * Base URL THẬT của lượt: agent có khoá riêng thì của chính nó; còn lại (kể cả tenant) là của trang Providers. Khớp với
 * `resolveLanguageModel` / `chooseTenantModel`.
 */
function baseUrlHieuLuc(override?: ModelOverride): string | undefined {
  if ((override?.tenantId ?? 0) <= 0) {
    const rieng = override && taiCauHinhRieng(override);
    if (rieng) return rieng.baseUrl;
  }
  return getEffectiveLlmSettings().baseUrl;
}
