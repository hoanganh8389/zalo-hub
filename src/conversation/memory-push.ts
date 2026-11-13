/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @mcp bizcity-mcp-standard@1 cell-client
// [2026-10-08 01:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-8 (doc 20 D94-35, 0.91 M-5 bước 5-1/5-3) — đẩy fact `pending_push = 1` về client qua MCP
// `memory.save` (R-M595-5: ghi nhớ dài hạn sống ở client). Site chưa có tool đó ⇒ im lặng, giữ nguyên (không mất dữ liệu, không lỗi lặp).
import { getDb } from "../db/index.js";
import { listAccounts, type AccountConfig } from "../config/account-store.js";
import { callSiteTool, listSiteTools, type SiteToolScope } from "../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("memory-push");

export const MEMORY_SAVE_TOOL = "memory.save";
/** Mỗi số mỗi lượt chạy đẩy tối đa bấy nhiêu fact (chạy mỗi giờ cùng hub-sink) */
export const MEMORY_PUSH_BATCH = 50;

export type MemoryPushDeps = {
  accounts?: () => Promise<Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">[]>;
  hasTool?: (scope: SiteToolScope) => Promise<boolean>;
  call?: (scope: SiteToolScope, args: Record<string, unknown>) => Promise<HubMcpResult>;
};

const okOf = (r: HubMcpResult): boolean => r.ok && !(r as { result?: { isError?: boolean } }).result?.isError;

/** Principal hệ thống của số = owner agent (như allocation.ts): không có owner ⇒ không đẩy (không có ai được ghi thay) */
// [2026-10-08 01:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H3 — dùng chung cho memory-recall (đọc ghi nhớ của người nhắn vào số này)
export function bizcityOwnerSiteScope(acc: Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">, turnId = `mem-push-${acc.id}`): SiteToolScope | null {
  const hash = acc.ownerAgent?.enabled ? acc.ownerAgent.principal?.userHash : undefined;
  if (!acc.tenantId || acc.tenantId <= 0 || !hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  return { keyId: acc.tenantId, accountId: acc.id, principalHash: hash, turnId };
}

export async function bizcityPushPendingMemories(deps: MemoryPushDeps = {}): Promise<{ accounts: number; pushed: number; skipped_no_tool: number; failed: number; kept_on_cell: number }> {
  const out = { accounts: 0, pushed: 0, skipped_no_tool: 0, failed: 0, kept_on_cell: 0 };
  const accounts = await (deps.accounts ?? listAccounts)();
  for (const acc of accounts) {
    const scope = bizcityOwnerSiteScope(acc);
    if (!scope) continue;
    const rows = await getDb().all<{ id: number; subject_id: string; content: string; learned_in_thread_id: string; learned_in_group: number }>(
      "SELECT id, subject_id, content, learned_in_thread_id, learned_in_group FROM memories WHERE account_id = ? AND pending_push = 1 ORDER BY id LIMIT ?",
      [acc.id, MEMORY_PUSH_BATCH],
    );
    if (rows.length === 0) continue;
    out.accounts++;
    const has = deps.hasTool ? await deps.hasTool(scope) : (await listSiteTools(scope)).tools.some((t) => t.name === MEMORY_SAVE_TOOL);
    if (!has) {
      out.skipped_no_tool += rows.length;
      continue;
    }
    for (const r of rows) {
      // fact về NHÓM (subject = chính nhóm) ⇒ about thread; còn lại ⇒ người (contact theo R-CONTACT-ID)
      const aboutThread = Number(r.learned_in_group) === 1 && r.subject_id === r.learned_in_thread_id;
      // [2026-10-08 01:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-MEM-H1 — site chỉ giữ ghi nhớ của MỘT người (memory_scope_unsupported cho nhóm) ⇒ điều về nhóm ở lại cell, hạ cờ để không đẩy lại mãi
      if (aboutThread) {
        await getDb().run("UPDATE memories SET pending_push = 0 WHERE id = ?", [r.id]);
        out.kept_on_cell++;
        continue;
      }
      const args = {
        text: r.content,
        about: "sender",
        kind: "explicit",
        contact: { platform: "zalo", channel_ref: acc.id, platform_uid: r.subject_id },
        source: "cell_pending_push",
      };
      const res = await (deps.call ?? ((s, a) => callSiteTool(s, MEMORY_SAVE_TOOL, a, { readOnly: false })))(scope, args).catch(() => null);
      if (res && okOf(res)) {
        await getDb().run("UPDATE memories SET pending_push = 0 WHERE id = ?", [r.id]);
        out.pushed++;
      } else {
        out.failed++;
      }
    }
  }
  if (out.pushed > 0 || out.failed > 0) log.info(out, "Đẩy ghi nhớ chờ về client (memory.save)");
  return out;
}
