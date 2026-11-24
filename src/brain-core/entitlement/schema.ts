import { z } from "zod";

/**
 * C-1 `bizcity-provider-plane/1.0|1.1` - snapshot quyền thương mại theo key (Hub → cell). Hình dạng đúng 01-CONTRACTS §C-1
 * + PHASE-0.85 §C85-1 (1.1 chỉ THÊM `capabilities`/`currency`/`tz`); trường lạ được giữ lại trong `body` (passthrough)
 * để Hub thêm trường mà cell cũ không vỡ.
 */
export const PROVIDER_PLANE_CONTRACT = "bizcity-provider-plane/1.0";
export const PROVIDER_PLANE_CONTRACT_V11 = "bizcity-provider-plane/1.1";

const isoDate = z.string().min(10).max(40).refine((s) => Number.isFinite(Date.parse(s)), "không phải thời điểm ISO-8601");

export const modelPolicySchema = z
  .object({
    mode: z.enum(["deny_prefixes", "allow_list", "all"]),
    prefixes: z.array(z.string().max(191)).max(500).optional(),
    models: z.array(z.string().max(191)).max(2000).optional(),
  })
  .passthrough();

/** PHASE-0.85 §C85-1 - quyền dùng MỘT tool theo gói. `allowed:false` luôn kèm `reason` (fail closed, đúng luật "thiếu tool ⇒ chặn"). */
export const toolCapabilitySchema = z
  .object({
    allowed: z.boolean(),
    reason: z.string().max(64).optional(),
    per_day: z.number().nonnegative().optional(),
    per_thread_day: z.number().nonnegative().optional(),
    unit: z.string().max(16).optional(),
    // PHASE-0.89 S89-Q3: with `reason:"quota_reached"` - when the Hub reopens the tool (ISO-8601). Lenient on purpose: an
    // unparsable value is dropped (never fails the whole snapshot - the refusal text then just omits the time).
    resets_at: z.string().max(40).refine((s) => Number.isFinite(Date.parse(s))).optional().catch(undefined),
  })
  .passthrough();

export type ToolCapability = z.infer<typeof toolCapabilitySchema>;

export const tenantSnapshotSchema = z
  .object({
    contract: z.union([z.literal(PROVIDER_PLANE_CONTRACT), z.literal(PROVIDER_PLANE_CONTRACT_V11)]),
    key_id: z.number().int().min(1),
    allowed: z.boolean(),
    reason: z.string().max(64).default(""),
    tier: z.string().max(64).default(""),
    plan: z.string().max(64).default(""),
    model_policy: modelPolicySchema,
    max_tokens_cap: z.number().int().min(1).nullable().default(null),
    budget: z
      .object({
        state: z.enum(["ok", "low", "exhausted"]),
        remaining_usd: z.number().nullable().default(null),
        period: z.string().max(32).optional(),
        resets_at: z.string().max(40).nullable().optional(),
      })
      .passthrough(),
    soft_caps: z.record(z.string(), z.unknown()).default({}),
    knowledge_max_bytes: z.number().int().min(0).nullable().default(null),
    key: z.object({ hash: z.string().max(100).default(""), domain: z.string().max(253).default("") }).passthrough(),
    // PHASE-0.85 §C85-1 - chỉ có ở 1.1. Snapshot 1.0 (Hub cũ) không gửi field này ⇒ undefined,
    // và `decideCapability()` (entitlement/capability.ts) coi undefined như "chưa nâng cấp", quay
    // về `TENANT_UNAVAILABLE_TOOLS` (danh sách chặn cứng cũ) thay vì tự ý nới quyền.
    capabilities: z.record(z.string(), toolCapabilitySchema).optional(),
    currency: z.object({ code: z.string().max(8), display: z.string().max(8).optional(), rate: z.number().positive().optional() }).passthrough().optional(),
    tz: z.string().max(64).optional(),
    updated_at: isoDate,
    expires_at: isoDate,
  })
  .passthrough();

export type TenantSnapshot = z.infer<typeof tenantSnapshotSchema>;
export type ModelPolicy = z.infer<typeof modelPolicySchema>;

/** Lý do im lặng của cổng snapshot (trace `ai_denied:<reason>`) */
export type SnapshotDenyReason = "snapshot_missing" | "snapshot_expired" | "budget_exhausted" | string;
