import { decideCapability, decideOpenCapability, decideOwnerMode, decideVertical, TENANT_UNAVAILABLE_TOOLS, type CapReason } from "../../brain-core/entitlement/capability.js";
import { peekSnapshot } from "../../brain-core/entitlement/store.js";
import { photoVideoEnabled } from "../../video/moneyprinter-client.js"; // [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4
import { spentSince } from "../../brain-core/entitlement/spend-counter.js";
import {
  resolveApify,
  resolveImage,
  resolveMusic,
  resolveStt,
  resolveTts,
  resolveVideo,
  resolveVisionSidecar,
  type ProviderScope,
} from "../../brain-core/providers/registry.js";

/**
 * Cổng capability cho tool của tenant (`tenant_id > 0`) - PHASE-0.85 §Z2 (S85-A2), thay danh sách
 * chặn cứng trước đây. `TENANT_UNAVAILABLE_TOOLS` giữ lại (định nghĩa thật ở
 * `brain-core/entitlement/capability.ts` để tránh vòng import agent/tools ↔ brain-core) chỉ làm
 * LỐI LÙI khi Hub còn gửi snapshot 1.0 (chưa có `capabilities`) - cell không tự nới quyền cho một
 * Hub cũ hơn nó.
 *
 * [2026-09-30, PHASE-0.85 S85-A2] Trước đây file này khoá cứng 14 tool "tới khi Hub có đường
 * on-behalf" (3c-2, VB-2…4) - lý do đó đã lỗi thời từ D-OB-8/8b (brain-core gọi thẳng nhà cung
 * cấp, Hub chỉ cấp quyền + giữ sổ). Xem `PHASE-0.85-TENANT-TOOL-METERING/00-MASTER-PLAN.md`.
 */
export { TENANT_UNAVAILABLE_TOOLS };

/** @deprecated dùng `toolDecisionForTenant(...).ok` - giữ lại 1 bản mỏng cho chỗ chưa có `ProviderScope` sẵn. */
export function isToolBlockedForTenant(toolKey: string, tenantId: number | undefined): boolean {
  return (tenantId ?? 0) > 0 && TENANT_UNAVAILABLE_TOOLS.includes(toolKey);
}

const REGISTRY_CHECK: Partial<Record<string, (scope: ProviderScope) => { ok: boolean }>> = {
  create_image: resolveImage,
  create_voice: resolveTts,
  stt: resolveStt,
  create_music: resolveMusic,
  create_video: resolveVideo,
  // [2026-10-14 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4: nhà cung cấp của video từ ảnh là MoneyPrinter của chính cell (env), không phải registry OpenRouter của create_video
  create_photo_video: () => ({ ok: photoVideoEnabled() }),
  scrape_social_data: resolveApify,
  read_image: resolveVisionSidecar,
};

export type ToolDecision = { ok: true; cap: import("../../brain-core/entitlement/schema.js").ToolCapability | null } | { ok: false; reason: CapReason; resets_at?: string };

/**
 * Quyết định MỘT tool cho MỘT account của tenant, tại thời điểm gọi (đọc snapshot cache đồng bộ -
 * `evaluate()` đã chạy đầu lượt nên cache luôn tươi, xem `entitlement/store.ts`). Gộp 3 lớp:
 *   1. `decideCapability()` - snapshot còn hạn/ngân sách/gói có cho tool này không (thuần, Z2).
 *   2. registry (Z1) - nhà cung cấp NỀN TẢNG đã cấu hình cho tool này chưa (chỉ áp cho tool có
 *      backend nhà cung cấp: TTS/STT/nhạc/video/Apify/sidecar ảnh; search/llm/tool đọc thường bỏ qua).
 * Chủ cell (`tenantId <= 0`) luôn `ok` ở đây - lớp agent/account (`tool-registry.ts`) đã đủ cho họ.
 */
export function toolDecisionForTenant(toolKey: string, tenantId: number, agent: ProviderScope["agent"], now = new Date()): ToolDecision {
  if (tenantId <= 0) return { ok: true, cap: null };

  const snapshot = peekSnapshot(tenantId);
  const spent = snapshot ? spentSince(tenantId, snapshot.updated_at) : 0;
  const remaining = snapshot?.budget.remaining_usd;
  if (snapshot && typeof remaining === "number" && spent > 0 && spent >= remaining) {
    return { ok: false, reason: "budget_exhausted" };
  }

  const cap = decideCapability(snapshot, toolKey, now);
  if (!cap.ok) return cap;

  const checkRegistry = REGISTRY_CHECK[toolKey];
  if (checkRegistry && !checkRegistry({ tenantId, agent }).ok) {
    return { ok: false, reason: "provider_not_configured" };
  }
  return cap;
}

/** PHASE-0.87 BC-4 - plan gate of an agent mode for a tenant (cell owner `tenantId <= 0` ⇒ always allowed) */
export function ownerModeAllowedForTenant(mode: string, tenantId: number): boolean {
  return tenantId <= 0 || decideOwnerMode(peekSnapshot(tenantId), mode);
}

/** PHASE-0.89 S89-C2: the plan lets this tenant use the whole site-MCP tool group (`mcp_site`); silent snapshot ⇒ yes; cell-local tenant 0 always */
export function mcpSiteAllowedForTenant(tenantId: number): boolean {
  return tenantId <= 0 || decideOpenCapability(peekSnapshot(tenantId), "mcp_site").ok;
}

/** PHASE-0.89 S89-B11: the plan lets this tenant use the vertical brain mode (cell-local tenant 0 always can) */
export function verticalAllowedForTenant(verticalId: string, tenantId: number): boolean {
  return tenantId <= 0 || decideVertical(peekSnapshot(tenantId), verticalId);
}
