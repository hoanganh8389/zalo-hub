import { dayKeyOf } from "../shared/zone-time.js";
import { getDb, nowIso } from "../db/index.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export type AgentTurnUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  steps: number;
  /** Model THẬT đã trả lời (router có thể route sang model khác) - cho event `usage` (01 §5.3) */
  model?: string;
  /** PHASE-0.81 A3.3: chi phí THẬT (OpenRouter `usage.cost`, USD); null/undefined = provider không báo */
  costUsd?: number | null;
};

/** 'message' = trả lời tin nhắn tới; 'schedule' = job lịch hẹn tự chạy (không ai đang chờ) */
export type AgentTurnSource = "message" | "schedule";

/**
 * Mở 1 lượt agent và lấy id NGAY, trước khi lượt chạy.
 *
 * Trước đây row chỉ được ghi SAU khi lượt xong, kéo theo hai lỗ:
 * - Lượt ném lỗi không có id nên trace của các step đã chạy bị vứt.
 * - Không có id thì log trong lượt không mang nổi correlation id.
 *
 * Cột số đều có DEFAULT 0 nên row mở ra là hợp lệ ngay.
 */
export async function openAgentTurn(
  accountId: string,
  threadId: string,
  source: AgentTurnSource = "message",
): Promise<number> {
  const r = await getDb().run(
    "INSERT INTO agent_turns (tenant_id, account_id, thread_id, source, created_at) VALUES (?, ?, ?, ?, ?)",
    [tenantIdOf(accountId), accountId, threadId, source, nowIso()],
  );
  return r.lastInsertId;
}

/**
 * Chốt usage khi lượt xong - nguồn cho cột Context màn Sessions + thống kê chi phí.
 * Lượt ném lỗi vẫn nên gọi (với số đo được tới lúc hỏng) để row không nằm lại ở 0.
 */
export async function finishAgentTurn(turnId: number, usage: AgentTurnUsage): Promise<void> {
  await getDb().run(
    "UPDATE agent_turns SET input_tokens = ?, output_tokens = ?, total_tokens = ?, steps = ?, model = ?, cost_usd = ? WHERE id = ?",
    [usage.inputTokens, usage.outputTokens, usage.totalTokens, usage.steps, usage.model ?? "", usage.costUsd ?? null, turnId],
  );
}

export async function getThreadUsageTotals(
  accountId: string,
  threadId: string,
): Promise<{ turns: number; totalTokens: number }> {
  const row = await getDb().get<{ turns: number; total_tokens: number }>(
    "SELECT COUNT(*) AS turns, COALESCE(SUM(total_tokens), 0) AS total_tokens FROM agent_turns WHERE account_id = ? AND thread_id = ?",
    [accountId, threadId],
  );
  return { turns: Number(row?.turns ?? 0), totalTokens: Number(row?.total_tokens ?? 0) };
}

/** Một lượt kèm account/thread - cho event `usage` gửi Hub và /wp/brain */
export async function getAgentTurn(
  turnId: number,
): Promise<{ id: number; accountId: string; threadId: string; inputTokens: number; outputTokens: number; model: string } | undefined> {
  const row = await getDb().get<{
    id: number;
    account_id: string;
    thread_id: string;
    input_tokens: number;
    output_tokens: number;
    model: string;
  }>("SELECT id, account_id, thread_id, input_tokens, output_tokens, model FROM agent_turns WHERE id = ?", [turnId]);
  if (!row) return undefined;
  return {
    id: Number(row.id),
    accountId: row.account_id,
    threadId: row.thread_id,
    inputTokens: Number(row.input_tokens),
    outputTokens: Number(row.output_tokens),
    model: row.model ?? "",
  };
}

/**
 * Thống kê theo ngày (theo `timeZone`, không phải UTC) từ mốc `sinceUtcIso` -
 * cho trang Overview. Câu SQL chỉ CHẶN PHẠM VI QUÉT bằng `created_at >= ?`,
 * còn gộp theo ngày làm ở JS bằng `dayKeyOf` (SQLite không biết timezone).
 */
export async function getDailyUsage(
  accountId: string,
  sinceUtcIso: string,
  timeZone: string,
): Promise<{ day: string; turns: number; inputTokens: number; outputTokens: number }[]> {
  type Row = { created_at: string; input_tokens: number; output_tokens: number };
  const rows = await getDb().all<Row>(
    "SELECT created_at, input_tokens, output_tokens FROM agent_turns WHERE account_id = ? AND created_at >= ? ORDER BY created_at ASC",
    [accountId, sinceUtcIso],
  );

  const byDay = new Map<string, { turns: number; inputTokens: number; outputTokens: number }>();
  for (const r of rows) {
    const day = dayKeyOf(r.created_at, timeZone);
    const agg = byDay.get(day) ?? { turns: 0, inputTokens: 0, outputTokens: 0 };
    agg.turns += 1;
    agg.inputTokens += Number(r.input_tokens);
    agg.outputTokens += Number(r.output_tokens);
    byDay.set(day, agg);
  }

  // Giữ nguyên thứ tự DESC (mới nhất trước) như hành vi cũ của câu SQL
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, agg]) => ({ day, ...agg }));
}
