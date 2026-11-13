/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 09:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B2 — new file: đọc sổ token CỦA CELL theo kind điều phối (chỉ đọc, không ghi).
import { getDb } from "../../db/index.js";
import { orchKindOfRequestId, type OrchSideKind } from "./orch-kind.js";

export type KindUsage = { in: number; out: number; calls: number };
export type UsageByKind = Record<OrchSideKind | "work", KindUsage>;

const empty = (): UsageByKind => ({ router: z(), plan: z(), review: z(), compact: z(), assemble: z(), work: z() });
function z(): KindUsage {
  return { in: 0, out: 0, calls: 0 };
}

type Row = { ref_request_id: string; prompt_tokens: number; completion_tokens: number };

/** pure: ledger rows ⇒ usage per orchestration kind; every other llm row is `work` (chat answers, steps, vision…) */
export function foldByKind(rows: readonly Row[]): UsageByKind {
  const out = empty();
  for (const r of rows) {
    const k = orchKindOfRequestId(r.ref_request_id) ?? "work";
    const b = out[k];
    b.in += Number(r.prompt_tokens) || 0;
    b.out += Number(r.completion_tokens) || 0;
    b.calls += 1;
  }
  return out;
}

/** share of tokens spent on orchestration (router + plan + review + compact + assemble) over all tokens; null when nothing was spent */
export function orchestrationShare(u: UsageByKind): number | null {
  const tot = (k: KindUsage) => k.in + k.out;
  const all = Object.values(u).reduce((s, k) => s + tot(k), 0);
  if (all === 0) return null;
  return (all - tot(u.work)) / all;
}

/** usage per kind of a time range [fromIso, toIso) — one tenant, or the whole cell (tenantId null) */
export async function usageByKind(tenantId: number | null, fromIso: string, toIso: string): Promise<UsageByKind> {
  const rows = await getDb().all<Row>(
    `SELECT ref_request_id, prompt_tokens, completion_tokens FROM token_ledger WHERE entry_kind = 'llm' AND occurred_at >= ? AND occurred_at < ?${tenantId === null ? "" : " AND tenant_id = ?"}`,
    tenantId === null ? [fromIso, toIso] : [fromIso, toIso, tenantId],
  );
  return foldByKind(rows);
}

/** tokens of a set of turns (the step turns of a job, by `assistant_job_attempts.turn_id`) — one tenant */
export async function usageOfTurns(tenantId: number, turnIds: readonly number[]): Promise<KindUsage> {
  const ids = [...new Set(turnIds.filter((t) => Number.isFinite(t) && t > 0))].slice(0, 200);
  if (ids.length === 0) return z();
  const rows = await getDb().all<Row>(
    `SELECT ref_request_id, prompt_tokens, completion_tokens FROM token_ledger WHERE entry_kind = 'llm' AND tenant_id = ? AND turn_id IN (${ids.map(() => "?").join(",")})`,
    [tenantId, ...ids.map(String)],
  );
  const f = foldByKind(rows);
  return Object.values(f).reduce((s, k) => ({ in: s.in + k.in, out: s.out + k.out, calls: s.calls + k.calls }), z());
}
