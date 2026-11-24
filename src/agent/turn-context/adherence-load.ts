/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 05:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-S3 (tc-adherence@1, doc 55) — read ONE turn's evidence back from the cell DB and score it.
// Scored on read, not at turn end: when the turn meta is written the steps may not be saved yet, and reading back also scores older turns that still carry a diagnostic.
// The window of a turn = [its created_at, the next turn of the same thread) — the person's message is written at the END of the turn, so it falls inside that window too.
import { getDb } from "../../db/index.js";
import { codesIn, scoreTurn, type TcAdherence, type TurnEvidence } from "./adherence.js";
import type { TurnContextDiag } from "./types.js";

export type TurnRow = { id: number; tenant_id: number; account_id: string; thread_id: string; created_at: string; meta: string | null; input_tokens?: number };
type StepRow = { step_number: number; attempt: number; text: string; tool_calls: string; tool_results: string };
type MsgRow = { role: string; content: string; created_at: string };
type TurnMetaLite = { turn_context?: TurnContextDiag; door?: { open: boolean; why?: string[] }; open_ask?: unknown };

const parse = <T>(raw: string | null | undefined, dflt: T): T => {
  if (!raw) return dflt;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return dflt;
  }
};

/** the turn's evidence (never throws: a read error ⇒ an empty piece) */
export async function loadTurnEvidence(row: TurnRow): Promise<TurnEvidence> {
  const meta = parse<TurnMetaLite>(row.meta, {});
  const db = getDb();
  const [prev, next, steps] = await Promise.all([
    db.get<{ meta: string | null }>("SELECT meta FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id < ? ORDER BY id DESC LIMIT 1", [row.account_id, row.thread_id, row.id]).catch(() => undefined),
    db.get<{ created_at: string }>("SELECT created_at FROM agent_turns WHERE account_id = ? AND thread_id = ? AND id > ? ORDER BY id ASC LIMIT 1", [row.account_id, row.thread_id, row.id]).catch(() => undefined),
    db.all<StepRow>("SELECT step_number, attempt, text, tool_calls, tool_results FROM agent_steps WHERE turn_id = ? ORDER BY attempt ASC, step_number ASC, id ASC", [row.id]).catch(() => [] as StepRow[]),
  ]);
  const until = next?.created_at ?? new Date(Date.parse(row.created_at) + 30 * 60_000).toISOString();
  const msgs = await db
    .all<MsgRow>("SELECT role, content, created_at FROM messages WHERE account_id = ? AND thread_id = ? AND created_at >= ? AND created_at < ? ORDER BY id ASC LIMIT 40", [row.account_id, row.thread_id, row.created_at, until])
    .catch(() => [] as MsgRow[]);
  const user = msgs.filter((m) => m.role === "user").map((m) => m.content ?? "");
  const said = msgs.filter((m) => m.role === "assistant").map((m) => m.content ?? "");
  const stepTools = steps.flatMap((s) => parse<{ name?: string }[]>(s.tool_calls, []).map((c) => String(c.name ?? "")).filter(Boolean));
  // a tool the cell router ran is the route itself ("direct:<tool>", noteTurnRoute) and may not be in agent_steps
  const route = meta.turn_context?.route ?? "";
  const routerTool = route.startsWith("direct:") && !(meta.turn_context?.route_why ?? "").startsWith("router_none") ? route.slice(7) : "";
  const tools = routerTool && stepTools[0] !== routerTool ? [routerTool, ...stepTools] : stepTools;
  const lastText = [...steps].reverse().find((s) => (s.text ?? "").trim())?.text ?? "";
  return {
    diag: meta.turn_context ?? null,
    door: meta.door ?? null,
    prevOpenAsk: !!parse<TurnMetaLite>(prev?.meta, {}).open_ask,
    userChars: user.reduce((n, t) => n + t.length, 0),
    userCodes: codesIn(user.join("\n")),
    tools,
    toolCodes: codesIn(steps.map((s) => s.tool_results ?? "").join("\n")),
    reply: said.length ? said.join("\n") : lastText,
  };
}

/** score one turn row */
export async function scoreTurnRow(row: TurnRow): Promise<TcAdherence> {
  return scoreTurn(await loadTurnEvidence(row));
}

export type AdherenceSummary = {
  turns: number;
  scored: number;
  pass: number;
  fail: number;
  rate: number | null;
  by_check: Record<string, { pass: number; fail: number }>;
  ref_hallucination: number;
  asked_known: number;
  truncated: number;
  source_unavailable: number;
  // [2026-10-24 07:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 T132-09 (doc 50 §DoD, "không khẳng định thắng nếu chưa đo") — input tokens per turn WITH a Turn Context vs the same window WITHOUT one
  /** input tokens of the turns that carried a Turn Context (p50 / p95) and of the turns of the same window that did NOT (average, count) — null = nothing measured */
  tokens_in_p50?: number | null;
  tokens_in_p95?: number | null;
  baseline_turns?: number;
  baseline_tokens_in_avg?: number | null;
};

/** THUẦN: nearest-rank percentile of a list (null for an empty list) */
export function percentile(xs: readonly number[], p: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}

/** THUẦN: add one turn's score into a summary */
export function addToSummary(s: AdherenceSummary, a: TcAdherence, diag: TurnContextDiag | null): AdherenceSummary {
  s.turns += 1;
  if (diag?.truncated) s.truncated += 1;
  if (diag?.source_checks?.some((c) => c.status === "unavailable")) s.source_unavailable += 1;
  if (a.score === null) return s;
  s.scored += 1;
  s.pass += a.pass;
  s.fail += a.fail;
  for (const [id, v] of Object.entries(a.checks)) {
    if (v === "na") continue;
    const b = (s.by_check[id] ??= { pass: 0, fail: 0 });
    if (v === "pass") b.pass += 1;
    else b.fail += 1;
  }
  if (a.checks["TCA-5"] === "fail") s.ref_hallucination += 1;
  if (a.checks["TCA-2"] === "fail") s.asked_known += 1;
  s.rate = s.pass + s.fail ? Math.round((s.pass / (s.pass + s.fail)) * 1000) / 1000 : null;
  return s;
}

export const emptySummary = (): AdherenceSummary => ({ turns: 0, scored: 0, pass: 0, fail: 0, rate: null, by_check: {}, ref_hallucination: 0, asked_known: 0, truncated: 0, source_unavailable: 0 });

/** score every turn with a Turn Context diagnostic in [from, to) of a scope (≤ cap turns, newest first). Never throws. */
export async function scoreTurnsInRange(scope: { tenantId?: number | null; accountId?: string | null }, from: string, to: string, cap = 2000): Promise<{ summary: AdherenceSummary; rows: { row: TurnRow; score: TcAdherence }[] }> {
  const where = ["created_at >= ?", "created_at < ?", "meta LIKE ?"];
  const args: (string | number)[] = [from, to, '%"turn_context"%'];
  if (scope.tenantId !== undefined && scope.tenantId !== null) (where.push("tenant_id = ?"), args.push(scope.tenantId));
  if (scope.accountId) (where.push("account_id = ?"), args.push(scope.accountId));
  const summary = emptySummary();
  const rows: { row: TurnRow; score: TcAdherence }[] = [];
  try {
    const list = await getDb().all<TurnRow>(`SELECT id, tenant_id, account_id, thread_id, created_at, meta, input_tokens FROM agent_turns WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ${Math.max(1, Math.min(5000, Math.trunc(cap)))}`, args);
    const tokens: number[] = [];
    for (const row of list) {
      if (Number(row.input_tokens) > 0) tokens.push(Number(row.input_tokens));
      const score = await scoreTurnRow(row);
      addToSummary(summary, score, parse<TurnMetaLite>(row.meta, {}).turn_context ?? null);
      rows.push({ row, score });
    }
    // [2026-10-24 07:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 T132-09 (doc 50 §DoD, "không khẳng định thắng nếu chưa đo") — input tokens per turn WITH a Turn Context vs the same window WITHOUT one
    summary.tokens_in_p50 = percentile(tokens, 50);
    summary.tokens_in_p95 = percentile(tokens, 95);
    const bw = ["created_at >= ?", "created_at < ?", "meta NOT LIKE ?", "source = 'message'", "input_tokens > 0"];
    const ba: (string | number)[] = [from, to, '%"turn_context"%'];
    if (scope.tenantId !== undefined && scope.tenantId !== null) (bw.push("tenant_id = ?"), ba.push(scope.tenantId));
    if (scope.accountId) (bw.push("account_id = ?"), ba.push(scope.accountId));
    const base = await getDb().get<{ n: number; avg: number | null }>(`SELECT COUNT(*) AS n, AVG(input_tokens) AS avg FROM agent_turns WHERE ${bw.join(" AND ")}`, ba).catch(() => undefined);
    summary.baseline_turns = Number(base?.n ?? 0);
    summary.baseline_tokens_in_avg = base?.avg == null ? null : Math.round(Number(base.avg));
  } catch {
    /* best effort: an unreadable range is an empty summary */
  }
  return { summary, rows };
}
