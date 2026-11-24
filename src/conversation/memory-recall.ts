/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @mcp bizcity-mcp-standard@1 cell-client
// [2026-10-08 01:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 (doc 80 §4.3, doc 81) — đầu lượt đọc ghi nhớ lâu dài của NGƯỜI đang nhắn từ client
// (MCP `memory.recall`, R-M595-5) rồi gộp với bản của cell. Cell chỉ đệm 10 phút; site là nơi giữ.
//
// Ai được đọc: lượt Zalo (chủ, nhân sự, KHÁCH) ⇒ principal hệ thống của số = owner agent (như memory-push): khách không có quyền MCP,
// nhưng ghi nhớ về khách là của cửa hàng; site kiểm `contact` đúng là người của SỐ này. Lượt web (TwinChat, /gpt/) ⇒ principal của lượt,
// contact để trống ⇒ chính người gọi. Nhóm ⇒ không đọc (ghi nhớ cá nhân không bao giờ hiện trong nhóm, R-CH-IDMEM).
// Mọi lỗi ⇒ [] (lượt chạy như cũ với bản của cell) — ghi nhớ là phần thêm, không bao giờ làm hỏng câu trả lời.
import type { AccountConfig } from "../config/account-store.js";
import { callSiteTool, listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import type { MemoryContext } from "./memory-store.js";
import { bizcityOwnerSiteScope } from "./memory-push.js";
import { interpretMcpResult } from "../agent/tools/mcp-result.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("memory-recall");

export const MEMORY_RECALL_TOOL = "memory.recall";
export const MEMORY_FORGET_TOOL = "memory.forget";
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 2000;

export type MemoryContactArg = { platform: "zalo"; channel_ref: string; platform_uid: string } | null;
export type RecallTurn = {
  account: Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">;
  /** người đang nhắn (UID Zalo) - chủ thể của ghi nhớ */
  senderId: string;
  isGroup: boolean;
  isolated?: boolean;
  /** lượt web: scope của chính người gọi (contact trống); lượt Zalo: để trống ⇒ owner agent của số */
  webScope?: SiteToolScope | null;
  limit?: number;
};
export type RecallDeps = {
  hasTool?: (scope: SiteToolScope) => Promise<boolean>;
  call?: (scope: SiteToolScope, name: string, args: Record<string, unknown>) => Promise<HubMcpResult>;
  now?: number;
};

const cache = new Map<string, { at: number; facts: MemoryContext }>();

function cacheKey(t: RecallTurn): string {
  return `${t.account.id}|${t.webScope ? `web:${t.webScope.principalHash}` : `zalo:${t.senderId}`}`;
}

/** Bỏ bộ đệm của một người (sau khi lưu / sửa / bỏ một điều) */
export function bizcityForgetRecallCache(accountId: string, who: { senderId?: string; principalHash?: string }): void {
  if (who.senderId) cache.delete(`${accountId}|zalo:${who.senderId}`);
  if (who.principalHash) cache.delete(`${accountId}|web:${who.principalHash}`);
}

/** Chỉ dùng cho test */
export function bizcityResetRecallCacheForTest(): void {
  cache.clear();
}

function scopeAndContact(t: RecallTurn): { scope: SiteToolScope; contact: MemoryContactArg } | null {
  if (t.webScope) return { scope: t.webScope, contact: null };
  const scope = bizcityOwnerSiteScope(t.account, `mem-recall-${t.account.id}`);
  return scope && t.senderId ? { scope, contact: { platform: "zalo", channel_ref: t.account.id, platform_uid: t.senderId } } : null;
}

function factsOf(r: HubMcpResult, subjectId: string): MemoryContext | null {
  const oc = interpretMcpResult(r);
  if (oc.kind !== "ok" || !Array.isArray(oc.data.facts)) return null;
  return (oc.data.facts as { text?: unknown }[])
    .map((f) => (typeof f?.text === "string" ? f.text.trim() : ""))
    .filter((s) => s !== "")
    .map((content) => ({ subjectId, content }));
}

/**
 * Ghi nhớ lâu dài (ở client) của người đang nhắn, cũ trước mới sau. Không gọi được / site chưa có tool / bị từ chối ⇒ [].
 */
export async function bizcityRecallPersonMemory(t: RecallTurn, deps: RecallDeps = {}): Promise<MemoryContext> {
  if (t.isolated || t.isGroup) return [];
  const sc = scopeAndContact(t);
  if (!sc) return [];
  const now = deps.now ?? Date.now();
  const k = cacheKey(t);
  const hit = cache.get(k);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.facts;
  try {
    const has = deps.hasTool ? await deps.hasTool(sc.scope) : (await listSiteTools(sc.scope)).tools.some((d) => d.name === MEMORY_RECALL_TOOL);
    if (!has) return [];
    const args: Record<string, unknown> = { limit: t.limit ?? 12, ...(sc.contact ? { contact: sc.contact } : {}) };
    const r = await (deps.call ?? ((s, n, a) => callSiteTool(s, n, a, { readOnly: true })))(sc.scope, MEMORY_RECALL_TOOL, args);
    const facts = factsOf(r, t.senderId);
    if (facts === null) {
      log.debug({ accountId: t.account.id, code: (r as { code?: string }).code }, "memory.recall không dùng được - giữ bản của cell");
      return [];
    }
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(k, { at: now, facts });
    return facts;
  } catch {
    return [];
  }
}

/** Gộp: bản của cell trước (thứ tự cũ), thêm điều chỉ site có — trùng nội dung chỉ giữ một */
export function bizcityMergeMemoryFacts(own: MemoryContext, site: MemoryContext): MemoryContext {
  if (site.length === 0) return own;
  const seen = new Set(own.map((f) => f.content.trim()));
  return [...own, ...site.filter((f) => !seen.has(f.content.trim()))];
}
