import { TENANT_UNAVAILABLE_TOOLS, type CapReason } from "../../brain-core/entitlement/capability.js";
import { hydrateSpend } from "../../brain-core/entitlement/spend-counter.js";
import { getSnapshot } from "../../brain-core/entitlement/store.js";
import { quotaReachedText } from "../../brain-core/entitlement/cap-reason-text.js";
import { capabilityOfTool, openCapabilityOfTool } from "../../brain-core/providers/capability-keys.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import type { ProviderScope } from "../../brain-core/providers/registry.js";
import { TOOL_DEFINITIONS } from "./tool-catalog.js";
import { toolDecisionForTenant } from "./tenant-tool-policy.js";

/**
 * "Kiểm tra gói quyền" (owner request 2026-10-01) - read-only view of what the cell's plan gate says for ONE number.
 * Served as `plan` inside each `accounts[]` entry of GET /wp/brain/overview (additive; no new route). The decisions are the
 * SAME `toolDecisionForTenant` the turn uses, so the panel can never disagree with the bot. Never carries the key hash,
 * domain, model policy or any secret: plan/tier/budget/dates, a `has_capabilities` bool and tools[{key,label,ok,reason}].
 */

export type PlanViewTool = { key: string; label: string; ok: boolean; reason?: CapReason; resets_at?: string; reason_text?: string };

export type PlanView = {
  contract: "bizcity-plan-view@1.0.0";
  /** tenant_id 0 = the cell owner's own number: no commercial plan, every tool decision is "ok" here */
  cell_owner: boolean;
  has_snapshot: boolean;
  snapshot_contract: string | null;
  plan: string;
  tier: string;
  allowed: boolean | null;
  deny_reason: string;
  budget: { state: string; remaining_usd: number | null; period: string | null; resets_at: string | null } | null;
  updated_at: string | null;
  expires_at: string | null;
  expired: boolean;
  /** snapshot 1.1 carries `capabilities`; false = legacy 1.0, the cell falls back to the hard-coded block list */
  has_capabilities: boolean;
  tools: PlanViewTool[];
};

/** Tools the plan gate can switch off (own capability key, or the legacy hard block list), in catalog order, de-duplicated. */
export function meteredTools(): Array<{ key: string; label: string }> {
  const seen = new Set<string>();
  const out: Array<{ key: string; label: string }> = [];
  for (const t of TOOL_DEFINITIONS) {
    // S89-C2: the "open" capabilities (create_file, zalo_action, ...) are plan-switchable too - reported with the rest
    if (seen.has(t.key) || !(capabilityOfTool(t.key) || openCapabilityOfTool(t.key) || TENANT_UNAVAILABLE_TOOLS.includes(t.key))) continue;
    seen.add(t.key);
    out.push({ key: t.key, label: t.label });
  }
  return out;
}

export async function planViewForTenant(tenantId: number, agent: ProviderScope["agent"], now = new Date()): Promise<PlanView> {
  const snap = tenantId > 0 ? await getSnapshot(tenantId, now.getTime()) : null;
  if (snap) await hydrateSpend(tenantId, snap.updated_at); // warm the sync spend cache the decision reads
  const tools = meteredTools().map((t): PlanViewTool => {
    const d = toolDecisionForTenant(t.key, tenantId, agent, now);
    if (d.ok) return { key: t.key, label: t.label, ok: true };
    // S89-Q3: quota_reached carries the reset time + the sentence the refusal uses
    return d.reason === "quota_reached"
      ? { key: t.key, label: t.label, ok: false, reason: d.reason, ...(d.resets_at ? { resets_at: d.resets_at } : {}), reason_text: quotaReachedText(d.resets_at, t.label, botTimeZone()) }
      : { key: t.key, label: t.label, ok: false, reason: d.reason };
  });
  return {
    contract: "bizcity-plan-view@1.0.0",
    cell_owner: tenantId <= 0,
    has_snapshot: snap !== null,
    snapshot_contract: snap?.contract ?? null,
    plan: snap?.plan ?? "",
    tier: snap?.tier ?? "",
    allowed: snap ? snap.allowed : null,
    deny_reason: snap?.reason ?? "",
    budget: snap
      ? { state: snap.budget.state, remaining_usd: snap.budget.remaining_usd ?? null, period: snap.budget.period ?? null, resets_at: snap.budget.resets_at ?? null }
      : null,
    updated_at: snap?.updated_at ?? null,
    expires_at: snap?.expires_at ?? null,
    expired: snap ? now.getTime() > Date.parse(snap.expires_at) : false,
    has_capabilities: Boolean(snap?.capabilities),
    tools,
  };
}
