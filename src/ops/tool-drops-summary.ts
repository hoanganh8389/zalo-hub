// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L3 (doc 30 §1) — số đếm "tool nào bị cổng nào bỏ" + điểm phù hợp trong N ngày, cho ma trận "Phạm vi công cụ" của site.
// Chỉ ĐẾM (cổng, khoá tool native, số lượt) — không câu hỏi, không số điện thoại, không id; gộp mọi số của cell như `/wp/tools/catalog`.
import { getDb } from "../db/index.js";
import type { ToolFit } from "./tool-fit.js";

export type DropsSummary = {
  days: number;
  turns: number;
  by_gate: Record<string, number>;
  top: { key: string; gate: string; n: number }[];
  fit: { scored: number; ok: number; bad: number; pct_ok: number | null };
};

type Meta = { tool_drops?: { gate: string; n: number; keys: string[] }[]; fit?: ToolFit };

/** PURE — fold the metas of many turns into one summary */
export function summarizeDrops(metas: readonly (string | null)[], days: number): DropsSummary {
  const byGate: Record<string, number> = {};
  const per = new Map<string, number>();
  let scored = 0;
  let ok = 0;
  let bad = 0;
  let turns = 0;
  for (const raw of metas) {
    if (!raw) continue;
    let m: Meta;
    try {
      m = JSON.parse(raw) as Meta;
    } catch {
      continue;
    }
    turns += 1;
    for (const d of m.tool_drops ?? []) {
      if (!d || typeof d.gate !== "string") continue;
      byGate[d.gate] = (byGate[d.gate] ?? 0) + (Number(d.n) || 0);
      for (const k of d.keys ?? []) per.set(`${d.gate}\u0000${k}`, (per.get(`${d.gate}\u0000${k}`) ?? 0) + 1);
    }
    if (m.fit && m.fit.v === 1 && typeof m.fit.score === "number") {
      scored += 1;
      if (m.fit.score >= 80) ok += 1;
      else if (m.fit.score < 50) bad += 1;
    }
  }
  const top = [...per.entries()]
    .map(([k, n]) => {
      const [gate, key] = k.split("\u0000");
      return { key: key!, gate: gate!, n };
    })
    .filter((x) => x.gate === "scope" || x.gate === "cap" || x.gate === "person_off" || x.gate === "mode" || x.gate === "plan")
    .sort((a, b) => b.n - a.n)
    .slice(0, 20);
  return { days, turns, by_gate: byGate, top, fit: { scored, ok, bad, pct_ok: scored ? Math.round((ok / scored) * 100) : null } };
}

export async function dropsSummary(days: number): Promise<DropsSummary> {
  const d = Math.min(30, Math.max(1, Math.round(days) || 7));
  const since = new Date(Date.now() - d * 24 * 3600_000).toISOString();
  const rows = await getDb().all<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE created_at >= ? AND meta IS NOT NULL ORDER BY id DESC LIMIT 5000", [since]);
  return summarizeDrops(rows.map((r) => r.meta), d);
}
