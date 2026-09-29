import { z } from "zod";

/**
 * C-1 `bizcity-provider-plane/1.0` - snapshot quyền thương mại theo key (Hub → cell). Hình dạng đúng 01-CONTRACTS §C-1;
 * trường lạ được giữ lại trong `body` (passthrough) để Hub thêm trường mà cell cũ không vỡ.
 */
export const PROVIDER_PLANE_CONTRACT = "bizcity-provider-plane/1.0";

const isoDate = z.string().min(10).max(40).refine((s) => Number.isFinite(Date.parse(s)), "không phải thời điểm ISO-8601");

export const modelPolicySchema = z
  .object({
    mode: z.enum(["deny_prefixes", "allow_list", "all"]),
    prefixes: z.array(z.string().max(191)).max(500).optional(),
    models: z.array(z.string().max(191)).max(2000).optional(),
  })
  .passthrough();

export const tenantSnapshotSchema = z
  .object({
    contract: z.literal(PROVIDER_PLANE_CONTRACT),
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
    updated_at: isoDate,
    expires_at: isoDate,
  })
  .passthrough();

export type TenantSnapshot = z.infer<typeof tenantSnapshotSchema>;
export type ModelPolicy = z.infer<typeof modelPolicySchema>;

/** Lý do im lặng của cổng snapshot (trace `ai_denied:<reason>`) */
export type SnapshotDenyReason = "snapshot_missing" | "snapshot_expired" | "budget_exhausted" | string;
