import { brainLogger } from "./log.js";

const log = brainLogger("tenant-of-turn");

/**
 * R-BRAIN-CORE §2 #4 (S81-B1): tenant của một lượt = tenant của ACCOUNT (số Zalo), không phải của agent.
 * Quota, tool, hub-sink đã đọc `accounts.tenant_id`; định tuyến LLM trước đây đọc `agents.tenant_id` - hai nguồn
 * lệch nhau là lượt của số tenant A chạy bằng quyền của tenant B. Agent lệch ⇒ vẫn trả tenant của account + cảnh báo.
 */
export function tenantOfTurn(account: { id?: string; tenantId: number }, agent: { id?: string; tenantId?: number | null }): number {
  const t = Number.isFinite(account.tenantId) && account.tenantId > 0 ? account.tenantId : 0;
  const a = agent.tenantId ?? 0;
  if (a > 0 && a !== t) {
    log.warn({ accountTenant: t, agentTenant: a, agentId: agent.id }, "Agent thuộc tenant khác account - dùng tenant của account");
  }
  return t;
}
