/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-23 08:01 PM Johnny Chu - Chu Hoàng Anh] R-AGENT-ICON — the ONE agent robot component of the cell dashboard (every page imports it; drawn from the byte copy
// of packages/agent-avatar/agent-avatar-core.js). `role` = a worker id, "assemble", or a step role / group (research, document, ledger…) — mapped to its worker.
import { AGENT_LOOKS, avatarRects, workerOfStepRole } from "./agent-avatar-core.js";

export const workerOfAny = (role: string | null | undefined): string => (role && AGENT_LOOKS[role] ? role : workerOfStepRole(String(role || "other")));
export const agentName = (role: string | null | undefined): string => AGENT_LOOKS[workerOfAny(role)]?.name ?? "Người thực thi";

export function AgentAvatar({ role, size = 32, title }: { role: string | null | undefined; size?: number; title?: string }) {
  const w = workerOfAny(role);
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} shapeRendering="crispEdges" role="img" aria-label={title ?? AGENT_LOOKS[w]?.name ?? w} data-agent={w} className="shrink-0 rounded-md bg-tile">
      <title>{title ?? AGENT_LOOKS[w]?.name ?? w}</title>
      {avatarRects(w).map((q, i) => (
        <rect key={i} x={q.x} y={q.y} width={q.w} height={q.h} fill={q.fill} />
      ))}
    </svg>
  );
}
