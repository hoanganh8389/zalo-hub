import { getDb, nowIso } from "../db/index.js";
import { intParam } from "../db/sql.js";
import type { StepTrace } from "./agent-step-trace.js";
import { getTuning } from "../config/runtime-tuning-settings.js";

/**
 * Lưu trace từng step của lượt agent, nối với `agent_turns` qua turn_id.
 *
 * Vì sao lưu DB chứ không chỉ log: log trôi mất và khó nối các step của cùng
 * một lượt lại với nhau. Trace chứa NGUYÊN VĂN tin nhắn của người thật nên
 * KHÔNG rời cell (T-8): bề mặt /wp/brain cắt args tool còn 500 ký tự và không
 * bao giờ kèm system prompt.
 *
 * Bảng này phình nhanh nhất trong DB nên `pruneOldTraces` chạy cùng nhịp dọn media.
 */

/**
 * `tenant_id`/`account_id` của step lấy từ chính `agent_turns` bằng
 * INSERT…SELECT - caller chỉ biết `turnId`. Chạy được ở cả hai dialect.
 */
export async function saveTurnTrace(turnId: number, steps: StepTrace[]): Promise<void> {
  const db = getDb();
  for (const s of steps) {
    await db.run(
      `INSERT INTO agent_steps
         (tenant_id, account_id, turn_id, step_number, attempt, text, reasoning, tool_calls, tool_results, tool_errors,
          finish_reason, warnings, input_tokens, output_tokens, cost_usd, created_at)
       SELECT t.tenant_id, t.account_id, t.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       FROM agent_turns t WHERE t.id = ?`,
      [
        s.stepNumber,
        s.attempt,
        s.text,
        s.reasoning,
        JSON.stringify(s.toolCalls),
        JSON.stringify(s.toolResults),
        JSON.stringify(s.toolErrors),
        s.finishReason,
        JSON.stringify(s.warnings),
        s.inputTokens,
        s.outputTokens,
        s.costUsd ?? null,
        nowIso(),
        turnId,
      ],
    );
  }
}

type StepRow = {
  step_number: number;
  attempt: number;
  text: string;
  reasoning: string;
  tool_calls: string;
  tool_results: string;
  tool_errors: string;
  finish_reason: string;
  warnings: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
};

/** JSON hỏng trong DB không được làm chết trang dashboard */
function doJson<T>(raw: string, macDinh: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return macDinh;
  }
}

export async function getTurnTrace(turnId: number): Promise<StepTrace[]> {
  const rows = await getDb().all<StepRow>(
    `SELECT step_number, attempt, text, reasoning, tool_calls, tool_results, tool_errors,
            finish_reason, warnings, input_tokens, output_tokens, cost_usd
     FROM agent_steps WHERE turn_id = ? ORDER BY attempt ASC, step_number ASC, id ASC`,
    [turnId],
  );
  return rows.map((r) => ({
    stepNumber: Number(r.step_number),
    attempt: Number(r.attempt),
    text: r.text,
    reasoning: r.reasoning,
    toolCalls: doJson<StepTrace["toolCalls"]>(r.tool_calls, []),
    toolResults: doJson<StepTrace["toolResults"]>(r.tool_results, []),
    toolErrors: doJson<StepTrace["toolErrors"]>(r.tool_errors, []),
    finishReason: r.finish_reason,
    warnings: doJson<string[]>(r.warnings, []),
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    costUsd: typeof r.cost_usd === "number" ? r.cost_usd : null,
  }));
}

/** account_id chủ lượt - để /wp/brain kiểm `turn ∈ tenant` trước khi trả trace */
export async function getTurnOwner(turnId: number): Promise<{ accountId: string; threadId: string } | undefined> {
  const row = await getDb().get<{ account_id: string; thread_id: string }>(
    "SELECT account_id, thread_id FROM agent_turns WHERE id = ?",
    [turnId],
  );
  return row ? { accountId: row.account_id, threadId: row.thread_id } : undefined;
}

export type TurnSummary = {
  id: number;
  totalTokens: number;
  steps: number;
  stepCount: number;
  createdAt: string;
};

/**
 * Các lượt gần đây của 1 thread - danh sách cho dashboard bấm vào xem trace.
 * `beforeId` = chỉ lấy lượt cũ hơn id đó (nút "Xem thêm"). Câu riêng cho từng
 * ca thay vì `(? IS NULL OR t.id < ?)` - điều kiện luôn-đúng chặn index trên `id`.
 */
export async function getRecentTurns(
  accountId: string,
  threadId: string,
  limit: number,
  beforeId?: number,
): Promise<TurnSummary[]> {
  type Row = { id: number; total_tokens: number; steps: number; step_count: number; created_at: string };
  const base = `SELECT t.id, t.total_tokens, t.steps, t.created_at,
                       (SELECT COUNT(*) FROM agent_steps s WHERE s.turn_id = t.id) AS step_count
                FROM agent_turns t
                WHERE t.account_id = ? AND t.thread_id = ?`;
  const rows =
    beforeId === undefined
      ? await getDb().all<Row>(`${base} ORDER BY t.id DESC LIMIT ?`, [accountId, threadId, intParam(limit, 50)])
      : await getDb().all<Row>(`${base} AND t.id < ? ORDER BY t.id DESC LIMIT ?`, [
          accountId,
          threadId,
          beforeId,
          intParam(limit, 50),
        ]);
  return rows.map((r) => ({
    id: Number(r.id),
    totalTokens: Number(r.total_tokens),
    steps: Number(r.steps),
    stepCount: Number(r.step_count),
    createdAt: r.created_at,
  }));
}

export type TurnAcrossThreads = TurnSummary & {
  accountId: string;
  threadId: string;
  /** Tên thread, rơi về threadId khi thread chưa kịp có tên */
  displayName: string;
};

/**
 * Lượt gần đây của mọi thread - nguồn cho trang Trace ở sidebar.
 * INNER JOIN chứ không LEFT: chỉ liệt kê lượt CÓ trace.
 * `accountIds` (tuỳ chọn) giới hạn theo tenant cho /wp/brain.
 */
export async function getRecentTurnsAllThreads(
  limit: number,
  beforeId?: number,
  accountIds?: string[],
): Promise<TurnAcrossThreads[]> {
  type Row = {
    id: number;
    account_id: string;
    thread_id: string;
    total_tokens: number;
    steps: number;
    step_count: number;
    created_at: string;
    display_name: string;
  };
  if (accountIds && accountIds.length === 0) return [];
  const params: (string | number)[] = [];
  let where = "WHERE 1 = 1";
  if (beforeId !== undefined) {
    where += " AND t.id < ?";
    params.push(beforeId);
  }
  if (accountIds) {
    where += ` AND t.account_id IN (${accountIds.map(() => "?").join(", ")})`;
    params.push(...accountIds);
  }
  params.push(intParam(limit, 50));
  // Đếm step bằng subquery thay vì GROUP BY - MySQL ONLY_FULL_GROUP_BY không
  // suy được th.display_name phụ thuộc hàm vào t.id qua LEFT JOIN.
  const rows = await getDb().all<Row>(
    `SELECT t.id, t.account_id, t.thread_id, t.total_tokens, t.steps, t.created_at,
            COALESCE(NULLIF(th.display_name, ''), t.thread_id) AS display_name,
            (SELECT COUNT(*) FROM agent_steps s WHERE s.turn_id = t.id) AS step_count
     FROM agent_turns t
     LEFT JOIN threads th ON th.account_id = t.account_id AND th.thread_id = t.thread_id
     ${where} AND EXISTS (SELECT 1 FROM agent_steps s2 WHERE s2.turn_id = t.id)
     ORDER BY t.id DESC LIMIT ?`,
    params,
  );
  return rows.map((r) => ({
    id: Number(r.id),
    accountId: r.account_id,
    threadId: r.thread_id,
    displayName: r.display_name,
    totalTokens: Number(r.total_tokens),
    steps: Number(r.steps),
    stepCount: Number(r.step_count),
    createdAt: r.created_at,
  }));
}

/** Xóa trace cũ hơn N ngày. Trả về số dòng đã xóa. */
export async function pruneOldTraces(retentionDays = getTuning("AGENT_TRACE_RETENTION_DAYS")): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  return (await getDb().run("DELETE FROM agent_steps WHERE created_at < ?", [cutoff])).changes;
}
