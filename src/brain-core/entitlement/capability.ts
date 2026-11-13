import { capabilityOfTool, openCapabilityOfTool, type OpenCapabilityKey } from "../providers/capability-keys.js";
import type { TenantSnapshot, ToolCapability } from "./schema.js";

/**
 * Cổng capability theo tool (PHASE-0.85 §Z2, S85-A2) - thay `isToolBlockedForTenant` (danh sách
 * chặn cứng cũ). Module THUẦN: chỉ đọc snapshot + tên tool, không chạm DB/registry - test nhanh,
 * không cần mock. `toolDecisionForTenant` (tenant-tool-policy.ts) gộp thêm registry (Z1) + đồng bộ
 * với `evaluate()` (entitlement/store.ts, cổng LLM).
 */

export type CapReason = "snapshot_missing" | "snapshot_expired" | "plan_excludes_tool" | "provider_not_configured" | "budget_exhausted" | "quota_reached";

/** `resets_at` (only with `quota_reached`, PHASE-0.89 S89-Q3): when the Hub will reopen the tool - display only, the cell never counts quotas */
export type CapDecision = { ok: true; cap: ToolCapability | null } | { ok: false; reason: CapReason; resets_at?: string };

/** The Hub's own "daily quota used up" flag on a capability entry (`reason:"quota_reached"`) - else the plan simply excludes the tool */
function deniedEntry(cap: ToolCapability | undefined): CapDecision & { ok: false } {
  if (cap && cap.allowed === false && cap.reason === "quota_reached") {
    const at = typeof cap.resets_at === "string" && cap.resets_at ? cap.resets_at : undefined;
    return at ? { ok: false, reason: "quota_reached", resets_at: at } : { ok: false, reason: "quota_reached" };
  }
  return { ok: false, reason: "plan_excludes_tool" };
}

/**
 * PHASE-0.89 S89-C2: decision for a capability key of the "open" family (create_file, zalo_action, group_admin, poll,
 * memory_schedule, basic_read, mcp_site). Only an EXPLICIT `allowed:false` of a snapshot we hold removes the tool; a snapshot
 * (or key, or `capabilities`) that is missing/expired/silent leaves it running as before this phase. Pure.
 */
export function decideOpenCapability(snapshot: TenantSnapshot | null, key: OpenCapabilityKey): CapDecision {
  const cap = snapshot?.capabilities?.[key];
  if (!cap) return { ok: true, cap: null };
  return cap.allowed ? { ok: true, cap } : deniedEntry(cap);
}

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
  "create_photo_video", // [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 - snapshot 1.0 (chưa có capabilities) vẫn đóng, như create_video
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
  if (!capKey && !legacyBlocked) {
    const open = openCapabilityOfTool(toolKey);
    return open ? decideOpenCapability(snapshot, open) : { ok: true, cap: null };
  }

  if (!snapshot) return { ok: false, reason: "snapshot_missing" };
  if (now.getTime() > Date.parse(snapshot.expires_at)) return { ok: false, reason: "snapshot_expired" };
  if (snapshot.budget.state === "exhausted") return { ok: false, reason: "budget_exhausted" };

  if (!snapshot.capabilities) {
    return legacyBlocked ? { ok: false, reason: "plan_excludes_tool" } : { ok: true, cap: null };
  }
  if (!capKey) return { ok: true, cap: null };

  const cap = snapshot.capabilities[capKey];
  if (!cap || !cap.allowed) return deniedEntry(cap);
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

/**
 * PHASE-0.89 S89-B11 (doc 41 §1, `capability: vertical.<id>`): is this vertical brain mode in the tenant's plan? The Hub decides
 * (plan form S89-Q2), the cell only obeys the flag: an explicit `allowed:false` blocks, a snapshot that does not mention the key
 * (older Hub, plan not saved yet) runs as today - never a guess in either direction.
 */
export function decideVertical(snapshot: TenantSnapshot | null, verticalId: string): boolean {
  return snapshot?.capabilities?.[`vertical.${verticalId}`]?.allowed !== false;
}
