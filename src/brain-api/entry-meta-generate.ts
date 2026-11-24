/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 07:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 (chủ, ảnh "Model không trả lời khi đọc tài liệu (summary_empty)" — nhiều tệp nằm ở bước Đọc ⇒ lỗi, kể cả tệp đang đọc lại tự động) —
// the reader of a saved document used the SAME generator as the chat summary (purpose `summary`, the tenant's reasoning effort, a 1 024-token cap by default). A reasoning model spends
// that cap on its thinking and returns an EMPTY answer ⇒ `summary_empty`. A document reading is a small JSON job (about + points): this generator asks with the reasoning OFF, a cap
// of 3 000 tokens (still bounded by the purpose / snapshot cap of the tenant), and — when the answer is still empty — ONE more try on the `fast` / `router` model of the tenant.
// An empty answer is logged with WHY (finish reason, tokens, cap, model) so the next trace says it instead of guessing. Same SummaryGenerator shape: a drop-in for entry-meta-extract.
import { streamText } from "ai";
import type { SummaryGenerator } from "../conversation/thread-summarizer.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("entry-meta-generate");

/** tokens asked for one document reading (JSON of about + points); the tenant caps still apply */
// [2026-10-25 11:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — 4 096 was too small once the prompt also asks for `doc` (18 types + fields): ledger row of TL-7257 = 4 096 completion tokens, 3 539 of them REASONING ⇒ the JSON was cut after about + points and `doc` was lost (doc_type null). Room for the thinking that still happens (OPS-LESSONS M-3) + the whole JSON.
export const DOC_READ_MAX_TOKENS = 12_288;

/**
 * EVIDENCE (zalo-hub/scripts/entry-meta-evidence.sh on the VPS, 2026-10-25 ~19:45, 3 h): 50 × summary_empty; the 97 side calls of the ledger end at exactly 1024 completion tokens with
 * 970 on average spent on REASONING (deepseek/deepseek-v4.1-flash), err = 0 — the model did not fail, it thought until the cap and had no room to answer.
 * "off" does NOT stop that on the OpenAI-compatible path (reasoning-options.ts: off ⇒ the parameter is OMITTED, the model keeps its own default). So: ask for the LOWEST effort
 * explicitly (reasoningEffort "low") AND leave room for the thinking that still happens. Pure.
 */
export function withLowEffort<T extends Record<string, Record<string, unknown>>>(opts: T | undefined, key: string): Record<string, Record<string, unknown>> {
  const cu = opts?.[key] ?? {};
  return { ...(opts ?? {}), [key]: { ...cu, reasoningEffort: "low" } };
}

/**
 * EVIDENCE 2 (the owner's "Mô hình theo mục đích" screen, 2026-10-25): `summary` = deepseek-v4.1-flash, thinking "Tắt", token cap 1024 — a hard cap (the code takes the MINIMUM of the caps), so raising
 * the cap in code cannot help. `json` ("đầu ra JSON có cấu trúc" — what a document reading is) and `fast` use the same model with NO cap. Purposes tried in this order, only those with a model set:
 */
export const READ_PURPOSES = ["json", "fast", "summary"] as const;
export type Attempt = { purpose: string };

/** the attempts, in order: every READ_PURPOSES entry the tenant configured a model for; none configured ⇒ `summary` (the old behaviour). Pure. */
export function attemptsOf(configured: readonly string[]): Attempt[] {
  const list = READ_PURPOSES.filter((p) => configured.includes(p)).map((purpose) => ({ purpose }));
  return list.length ? list : [{ purpose: "summary" }];
}

export const generateDocumentReading: SummaryGenerator = async (prompt, ctx) => {
  // dynamic imports: the same cycle the thread summarizer avoids (llm-provider ⇒ … ⇒ thread-store)
  const { resolveLanguageModel, resolveReasoningOptions } = await import("../agent/llm-provider.js");
  const { getAccount } = await import("../config/account-store.js");
  const { getAgentForAccount } = await import("../config/agent-store.js");
  const { tenantOfTurn } = await import("../brain-core/tenant-of-turn.js");
  const { evaluate } = await import("../brain-core/entitlement/store.js");
  const { BrainDeniedError } = await import("../brain-core/llm/errors.js");
  const { tenantOutputCap } = await import("../brain-core/llm/tenant-model.js");
  const { sumUsage } = await import("../brain-core/usage/read-usage.js");
  const { recordSideCallUsage } = await import("../brain-core/usage/record.js");
  const { purposeConfig } = await import("../brain-core/platform/config-store.js");
  const { ROUTER_PROVIDER_OPTIONS_KEY } = await import("../agent/reasoning-options.js");
  const { chayStream } = await import("../agent/stream-text-result.js");
  const account = await getAccount(ctx.accountId);
  const agent = await getAgentForAccount(account?.agentId ?? "");
  const tenantId = account ? tenantOfTurn(account, agent) : 0;
  if (tenantId > 0) {
    const quyen = await evaluate(tenantId);
    if (!quyen.ok) throw new BrainDeniedError(quyen.reason);
  }
  // a tenant turn uses the model of the PURPOSE (modelName null drops the agent's own model, as fastModelOverride does); no tenant ⇒ the agent's model as before
  const configured = READ_PURPOSES.filter((p) => (purposeConfig(p)?.primary ?? "").trim() !== "");
  let lastWhy = "";
  for (const at of attemptsOf(tenantId > 0 ? configured : [])) {
    const override = tenantId > 0 && at.purpose !== "summary" ? { ...agent, tenantId, modelName: null, purpose: at.purpose } : { ...agent, tenantId, purpose: "summary" };
    const cap = tenantOutputCap(tenantId, String(override.purpose), DOC_READ_MAX_TOKENS);
    const t0 = Date.now();
    // the purpose / snapshot cap of the tenant can pull the 4 096 back down (outputCap = the minimum): say so instead of failing quietly
    if (cap !== undefined && cap < 2048) log.warn({ purpose: override.purpose, cap }, "Đọc tài liệu: trần token của mục đích quá thấp cho một model suy luận — nâng ở trang Mô hình theo mục đích (hoặc đặt model cho mục đích json / fast)");
    try {
      const result = await chayStream(
        (onError) =>
          streamText({
            model: resolveLanguageModel(override, { accountId: ctx.accountId, threadId: ctx.threadId }),
            prompt,
            maxOutputTokens: cap,
            ...(tenantId > 0 ? { providerOptions: withLowEffort(resolveReasoningOptions(override), ROUTER_PROVIDER_OPTIONS_KEY) as never } : {}),
            maxRetries: 1,
            onError,
          }),
        (loi) => log.warn({ err: loi, purpose: override.purpose }, "streamText phát lỗi khi đọc tài liệu"),
      );
      await recordSideCallUsage({ tenantId, accountId: ctx.accountId, purpose: "summary", model: result.response.modelId, usage: sumUsage(result.steps), startedAt: t0 }); // the cost bucket is the `summary` one whichever model answered
      const text = result.text.trim();
      if (text) return text;
      // empty ⇒ say why (finish reason · tokens out · cap · model), then try the next model
      const u = sumUsage(result.steps);
      lastWhy = `purpose=${override.purpose} model=${result.response.modelId} finish=${String(result.finishReason)} out=${u.completion_tokens} cap=${cap ?? "none"} ms=${Date.now() - t0}`;
      log.warn({ why: lastWhy }, "Đọc tài liệu: model trả về rỗng");
    } catch (err) {
      if (err instanceof BrainDeniedError) throw err;
      lastWhy = `purpose=${override.purpose} error=${err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120)}`;
      log.warn({ why: lastWhy }, "Đọc tài liệu: lời gọi model lỗi");
    }
  }
  log.warn({ why: lastWhy }, "Đọc tài liệu: mọi lần thử đều rỗng");
  return "";
};
