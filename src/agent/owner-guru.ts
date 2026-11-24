// [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 D136-26 (S136-S3, chủ "ok rồi … code nhé") — Guru của lượt theo NGƯỜI NHẮN:
// chủ / nhân sự nhắn 1-1 ⇒ Quản gia (`owner_agent.guru_ref` của bundle); mọi người khác (khách, nhóm, lượt lịch) ⇒ Guru của số (Đối ngoại) như cũ.
import type { AccountConfig } from "../config/account-store.js";
import { getAgent, tenantAgentId } from "../config/agent-store.js";
import { OWNER_GURU_REF_RE } from "../config/owner-agent-block.js";
import { ensureTenantGuruAgent } from "../conversation/web-home-store.js";

type Deps = {
  getAgent?: typeof getAgent;
  ensureTenantGuruAgent?: typeof ensureTenantGuruAgent;
};

/**
 * Agent id of the Quản gia for THIS turn, or null (= keep the number's agent). Null when: not owner / staff, a group, a scheduled / step turn,
 * no `guru_ref` in the block, the owner block is off, or the agent row belongs to another tenant. A web-home tenant has no bundle carrying the
 * agent ⇒ it is made lazily (persona empty, the Guru profile through the Hub supplies it), exactly like a Messenger page's Guru.
 */
export async function ownerGuruAgentIdOf(
  account: Pick<AccountConfig, "tenantId" | "ownerAgent">,
  turn: { role: string | null | undefined; isGroup: boolean; skip: boolean },
  deps: Deps = {},
): Promise<string | null> {
  if (turn.skip || turn.isGroup || (turn.role !== "owner" && turn.role !== "staff")) return null;
  const block = account.ownerAgent;
  const ref = block?.guruRef ?? "";
  const tenantId = account.tenantId ?? 0;
  if (!block?.enabled || tenantId <= 0 || !OWNER_GURU_REF_RE.test(ref)) return null;
  const id = tenantAgentId(tenantId, ref);
  const ag = await (deps.getAgent ?? getAgent)(id).catch(() => null);
  if (ag) return ag.tenantId === tenantId ? id : null;
  return (deps.ensureTenantGuruAgent ?? ensureTenantGuruAgent)(tenantId, Number(ref.slice(5))).catch(() => null);
}
