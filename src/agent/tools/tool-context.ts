// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B1 — ngữ cảnh lượt cho công tắc tool theo phạm vi (chủ: "Zalo riêng, kênh khác riêng; chủ riêng, khách riêng; nhóm riêng").
// Lưu bằng TIỀN TỐ trong chính `disabledTools` (không bảng mới, R-TABLE-FREEZE): `zalo.customer:web_search` = tắt riêng cho khách Zalo 1-1; `web_search` trần = tắt mọi nơi (như cũ).
import type { ToolDefinition } from "./tool-catalog-types.js";
import { CHANNEL_ONLY_TOOLS } from "./tool-scope-rules.js";
import { TOOL_SCOPE } from "./tool-scope.data.js";
import type { Flow } from "./tool-scope-rules.js";

export const TOOL_CONTEXTS = ["zalo.owner", "zalo.customer", "zalo.group", "channel.customer"] as const;
export type ToolContextId = (typeof TOOL_CONTEXTS)[number];

/** ngữ cảnh ⇒ (luồng, bề mặt) của tool-scope */
const CTX_FRAME: Record<ToolContextId, { flow: Flow; surface: string }> = {
  "zalo.owner": { flow: "owner_chat", surface: "zalo_personal" },
  "zalo.customer": { flow: "care", surface: "zalo_personal" },
  "zalo.group": { flow: "group", surface: "zalo_personal" },
  "channel.customer": { flow: "care", surface: "channel" },
};

/**
 * PURE — ngữ cảnh của một lượt. Chỉ bốn ngữ cảnh có công tắc; bề mặt khác (TwinChat, Twin GPT) và lượt
 * nền / theo lịch ⇒ null (chỉ danh sách tắt trần áp dụng, như trước).
 */
export function contextOfTurn(t: { surface?: string | null; flow?: Flow | null }): ToolContextId | null {
  if (!t.flow || t.flow === "background" || t.flow === "scheduled") return null;
  if (t.surface === "channel") return t.flow === "care" ? "channel.customer" : null;
  if (t.surface !== "zalo_personal") return null;
  return t.flow === "owner_chat" ? "zalo.owner" : t.flow === "care" ? "zalo.customer" : "zalo.group";
}

/** mục tắt theo ngữ cảnh */
export function ctxEntry(ctx: ToolContextId, key: string): string {
  return `${ctx}:${key}`;
}

/** `zalo.customer:web_search` ⇒ { ctx, key }; mục trần ⇒ null */
export function parseCtxEntry(entry: string): { ctx: ToolContextId; key: string } | null {
  const i = entry.indexOf(":");
  if (i <= 0) return null;
  const ctx = entry.slice(0, i) as ToolContextId;
  const key = entry.slice(i + 1);
  return (TOOL_CONTEXTS as readonly string[]).includes(ctx) && /^[a-z][a-z0-9_]*$/.test(key) ? { ctx, key } : null;
}

/** tool tắt ở ngữ cảnh này? (mục trần tắt mọi nơi; mục có tiền tố chỉ tắt đúng ngữ cảnh) */
export function offInContext(list: readonly string[] | undefined, key: string, ctx: ToolContextId | null): boolean {
  if (!list?.length) return false;
  return list.includes(key) || (ctx !== null && list.includes(ctxEntry(ctx, key)));
}

export type CtxCell = "ok" | "na" | "owner_only";

/**
 * PURE — ô của một tool ở một ngữ cảnh (trang Tools): "na" = không bao giờ vào lượt ở đây (luồng / bề mặt của
 * tool-scope, chỉ Zalo, chỉ kênh chăm sóc, tool của chủ trong nhóm); "owner_only" = khách không bao giờ có; "ok" = công tắc.
 */
export function contextCell(def: Pick<ToolDefinition, "key" | "platform" | "ownerGate" | "mode">, ctx: ToolContextId): CtxCell {
  const f = CTX_FRAME[ctx];
  const s = TOOL_SCOPE[def.key];
  if (s && (!s.flows.includes(f.flow) || !s.surfaces.includes(f.surface))) return "na";
  if (def.platform === "zalo" && f.surface !== "zalo_personal") return "na";
  if (CHANNEL_ONLY_TOOLS.has(def.key) && f.surface !== "channel") return "na";
  if (f.flow === "group") {
    if (def.ownerGate === "owner_dm" || def.mode) return "na"; // tool của chủ không bao giờ dùng trong nhóm (R-TWIN-AGENT-AXIS)
    return "ok"; // owner_any / group_tier: chủ / người được giao ra lệnh ngay trong nhóm
  }
  if (f.flow === "care" && (def.ownerGate || def.mode)) return "owner_only";
  return "ok";
}
