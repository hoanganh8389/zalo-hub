import { capabilityOfTool } from "../providers/capability-keys.js";
import type { TenantSnapshot, ToolCapability } from "./schema.js";

/**
 * Cổng capability theo tool (PHASE-0.85 §Z2, S85-A2) - thay `isToolBlockedForTenant` (danh sách
 * chặn cứng cũ). Module THUẦN: chỉ đọc snapshot + tên tool, không chạm DB/registry - test nhanh,
 * không cần mock. `toolDecisionForTenant` (tenant-tool-policy.ts) gộp thêm registry (Z1) + đồng bộ
 * với `evaluate()` (entitlement/store.ts, cổng LLM).
 */

export type CapReason = "snapshot_missing" | "snapshot_expired" | "plan_excludes_tool" | "provider_not_configured" | "budget_exhausted";

export type CapDecision = { ok: true; cap: ToolCapability | null } | { ok: false; reason: CapReason };

/**
 * Danh sách chặn cứng CŨ (trước PHASE-0.85) - giữ lại làm lối lùi khi Hub gửi snapshot 1.0 (chưa có
 * `capabilities`): cell KHÔNG tự ý nới quyền cho một Hub cũ hơn nó. Nguồn xưa: `tenant-tool-policy.ts`
 * (di chuyển về đây để `decideCapability` dùng được mà không tạo vòng import agent/tools ↔ brain-core).
 */
export const TENANT_UNAVAILABLE_TOOLS: readonly string[] = [
  "create_image",
  "create_voice",
  "create_music",
  "create_video",
  "scrape_social_data",
  "web_search",
  "search_arxiv",
  "search_scholar",
  "search_github",
  "search_stackexchange",
  "search_hackernews",
  "search_wikipedia",
  "read_image",
];

/**
 * Thuần: snapshot 1.0 (không có `capabilities`) ⇒ quay về `TENANT_UNAVAILABLE_TOOLS`.
 * Tool không có capability trong C85-1 (vd `web_fetch`, `schedule_task`, `save_memory`) ⇒ không bị
 * chặn theo gói (gói chỉ khống chế tool media/search tốn tiền nhà cung cấp) - và KHÔNG chờ snapshot:
 * tool không tốn phí nhà cung cấp thì không có lý do gì để tắt hết vì Hub tạm mất kết nối/snapshot
 * hết hạn/hết ngân sách - cổng đó chỉ có ý nghĩa với tool THỰC SỰ tốn tiền qua nhà cung cấp.
 */
export function decideCapability(snapshot: TenantSnapshot | null, toolKey: string, now: Date): CapDecision {
  const capKey = capabilityOfTool(toolKey);
  const legacyBlocked = TENANT_UNAVAILABLE_TOOLS.includes(toolKey);
  if (!capKey && !legacyBlocked) return { ok: true, cap: null };

  if (!snapshot) return { ok: false, reason: "snapshot_missing" };
  if (now.getTime() > Date.parse(snapshot.expires_at)) return { ok: false, reason: "snapshot_expired" };
  if (snapshot.budget.state === "exhausted") return { ok: false, reason: "budget_exhausted" };

  if (!snapshot.capabilities) {
    return legacyBlocked ? { ok: false, reason: "plan_excludes_tool" } : { ok: true, cap: null };
  }
  if (!capKey) return { ok: true, cap: null };

  const cap = snapshot.capabilities[capKey];
  if (!cap || !cap.allowed) return { ok: false, reason: "plan_excludes_tool" };
  return { ok: true, cap };
}

/**
 * PHASE-0.87 BC-4 (owner-agent-block@1 §3, agent-mode-access@1 §3 "plans are applied after access") - snapshot gate of
 * one agent mode: key `owner_agent.<mode>`. Only an EXPLICIT `allowed:false` removes the mode: the site already projected
 * the modes the principal may use, and owner tools cost no provider money, so a Hub that does not know these keys yet
 * (or a missing snapshot) must not switch the owner's own data off. Pure.
 */
export function decideOwnerMode(snapshot: TenantSnapshot | null, mode: string): boolean {
  return snapshot?.capabilities?.[`owner_agent.${mode}`]?.allowed !== false;
}
