/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-12 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P26/P27 (doc 70 §3.1) — trang Client & MCP: "Lần gọi gần nhất", "Lượt gần đây", thẻ MPR. Thuần.
import { maskText, type McpCallEntry } from "../../brain-core/mcp/mcp-call-log.js";

export const TURN_CHAIN_TEXT_MAX = 240;

const clip = (s: string, n = TURN_CHAIN_TEXT_MAX) => maskText(s.length > n ? `${s.slice(0, n)}…` : s);

/** A call log entry as the dashboard shows it; `hide` (tenant redaction) keeps only names, numbers and keys */
export function bizcityCallView(e: McpCallEntry, hide: boolean): Omit<McpCallEntry, "consumed"> & { redacted: boolean } {
  const { consumed: _c, sample, args, ...rest } = e;
  const safeArgs = hide ? Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === "number" || typeof v === "boolean" || Array.isArray(v) && v.every((x) => typeof x === "number") ? v : "[ẩn]"])) : args;
  return { ...rest, args: safeArgs as McpCallEntry["args"], ...(sample && !hide ? { sample } : {}), redacted: hide };
}

export type TurnRow = { id: number; thread_id: string; created_at: string; meta: string | null };
export type StepRow = { turn_id: number; step_number: number; attempt?: number | null; tool_calls: string; tool_results: string };
export type ChainLink = { tool: string; input: string; output: string; hong: boolean };
export type TurnChain = {
  id: number;
  at: string;
  thread: string;
  role: string;
  chain: ChainLink[];
  mcp_calls: unknown[];
};

function parse<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Recent turns of one number with their tool chain (model tool → input → output, in order) and the site MCP calls of the
 * turn (masked args + summary from `meta.mcp_calls`). Thread id → last 4 chars; texts masked + clipped; `hide` ⇒ no text.
 */
export function bizcityTurnChains(turns: readonly TurnRow[], steps: readonly StepRow[], hide: boolean): TurnChain[] {
  const byTurn = new Map<number, StepRow[]>();
  for (const s of steps) {
    const list = byTurn.get(s.turn_id) ?? [];
    list.push(s);
    byTurn.set(s.turn_id, list);
  }
  return turns.map((t) => {
    const meta = parse<Record<string, unknown>>(t.meta, {});
    const chain: ChainLink[] = [];
    const ordered = (byTurn.get(t.id) ?? []).sort((a, b) => (a.attempt ?? 1) - (b.attempt ?? 1) || a.step_number - b.step_number);
    for (const s of ordered) {
      const calls = parse<{ name: string; input: string }[]>(s.tool_calls, []);
      const results = parse<{ name: string; output: string; hong?: boolean }[]>(s.tool_results, []);
      calls.forEach((c, i) => {
        const r = results[i]?.name === c.name ? results[i] : results.find((x) => x.name === c.name);
        chain.push({
          tool: c.name,
          input: hide ? "[ẩn]" : clip(typeof c.input === "string" ? c.input : JSON.stringify(c.input)),
          output: hide ? "[ẩn]" : clip(typeof r?.output === "string" ? r.output : JSON.stringify(r?.output ?? "")),
          hong: !!r?.hong,
        });
      });
    }
    const role = typeof (meta.axis as { role?: unknown } | undefined)?.role === "string" ? String((meta.axis as { role: string }).role) : typeof meta.role === "string" ? meta.role : "";
    return {
      id: t.id,
      at: t.created_at,
      thread: `…${String(t.thread_id).slice(-4)}`,
      role,
      chain,
      mcp_calls: Array.isArray(meta.mcp_calls) ? (meta.mcp_calls as unknown[]).slice(0, 20) : [],
    };
  });
}
