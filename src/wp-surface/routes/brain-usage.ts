import { Hono } from "hono";
import { getDb } from "../../db/index.js";
import { listAccountsOfTenant } from "../../config/account-store.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { computeUptime, clipWindowStart } from "../../brain-core/presence/uptime.js";
import { listPresenceIntervals, currentPresence } from "../../brain-core/presence/presence-store.js";
import { listAlerts } from "../../brain-core/alerts/alert-store.js";
import { startOfDayUtc } from "../../shared/zone-time.js";
import { dayKey } from "../../brain-core/usage/day-key.js";
import { answerLadderReport, ladderTurnOf, type LadderTurn } from "../../brain-core/trace/answer-ladder-report.js"; // [2026-10-18 03:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1)
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";

/**
 * `/wp/brain/usage|uptime|alerts` (PHASE-0.85 §Z6, C85-5/C85-6) - route VẬN
 * HÀNH theo tenant, qua relay `brain/{root}` như mọi route `/wp/brain/*`.
 * Không trả text tin nhắn/prompt/persona (R-BC-10) - `usage` chỉ trả số đếm +
 * mã tool, `alerts` chỉ trả câu tiếng Việt đã soạn sẵn (rules.ts), không tên
 * nhà cung cấp.
 *
 * **Lệch có chủ đích so với 01-CONTRACTS §C85-5** (ghi lại ở đây vì route mới,
 * chưa có fixture checksum khoá cứng hình dạng):
 * - `group=turn`/`thread` KHÔNG có `duration_ms` và `llm.request_ids`: cell
 *   không lưu tổng thời lượng lượt hay danh sách request_id của TỪNG lời gọi
 *   LLM (chỉ tính tổng ở `agent_turns`, request_id của llm_usage được TÍNH LẠI
 *   lúc gửi Hub chứ không lưu DB) - thêm hai trường này cần đổi schema
 *   `agent_turns`/`agent_steps`, việc rộng hơn phạm vi lane này. `tools[]` VẪN
 *   có `request_id` thật (cột `tool_usage.request_id`, đã lưu sẵn từ Z4).
 * - `group=thread`'s `request_ids` chỉ gồm request_id của TOOL (không có LLM),
 *   cùng lý do trên.
 */
export const brainUsageRoutes = new Hono<WpEnv>()
  .get("/brain/usage", async (c) => {
    const acc = await accountOfTenant(c, c.req.query("account_id") ?? "");
    if (c.req.query("account_id") && !acc) return notFoundAccount(c);
    const group = (c.req.query("group") ?? "turn") as "turn" | "thread" | "day" | "ladder";
    if (!["turn", "thread", "day", "ladder"].includes(group)) return fail(c, 400, "invalid_param", "group phải là turn|thread|day|ladder");

    const accounts = acc ? [acc] : await listAccountsOfTenant(c.get("tenant").keyId);
    const accountIds = accounts.map((a) => a.id);
    if (accountIds.length === 0) return c.json({ ok: true, contract: "zalo-hub-bridge/1.2", group, items: [], next_cursor: null });

    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50));
    const cursor = c.req.query("cursor") ? Number(c.req.query("cursor")) : undefined;

    // [2026-10-18 03:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1) — thang trả lời của các lượt có sổ tài liệu: tỉ lệ dừng ở T1, cơ cấu bậc, p50/p95 thời gian lượt. Chỉ số đếm + ms.
    if (group === "ladder") {
      const report = await ladderUsage(accountIds, c.req.query("from"), c.req.query("to"));
      return c.json({ ok: true, contract: "zalo-hub-bridge/1.2", group, items: [], report, next_cursor: null });
    }
    if (group === "turn") {
      const items = await usageByTurn(accountIds, limit, cursor);
      return c.json({ ok: true, contract: "zalo-hub-bridge/1.2", group, items, next_cursor: items.length === limit ? items[items.length - 1]!.turn_id : null });
    }
    if (group === "thread") {
      const items = await usageByThread(accountIds, c.req.query("from"), c.req.query("to"));
      return c.json({ ok: true, contract: "zalo-hub-bridge/1.2", group, items, next_cursor: null });
    }
    const items = await usageByDay(accountIds, c.req.query("from"), c.req.query("to"), c.req.query("tz") ?? botTimeZone());
    return c.json({ ok: true, contract: "zalo-hub-bridge/1.2", group, items, next_cursor: null });
  })

  .get("/brain/uptime", async (c) => {
    const acc = await accountOfTenant(c, c.req.query("account_id") ?? "");
    if (c.req.query("account_id") && !acc) return notFoundAccount(c);
    const accounts = acc ? [acc] : await listAccountsOfTenant(c.get("tenant").keyId);
    const tz = c.req.query("tz") ?? botTimeZone();
    const now = new Date();
    const to = c.req.query("to") ? new Date(c.req.query("to")!) : now;
    const from = c.req.query("from") ? new Date(c.req.query("from")!) : new Date(to.getTime() - 24 * 60 * 60_000);

    const items = [];
    for (const a of accounts) {
      const createdRow = await getDb().get<{ created_at: string }>("SELECT created_at FROM accounts WHERE id = ?", [a.id]);
      const createdAt = createdRow ? new Date(createdRow.created_at) : from;
      const windowFrom = clipWindowStart(from, createdAt);
      const intervals = await listPresenceIntervals(a.id, windowFrom.toISOString(), to.toISOString());
      const window = computeUptime(intervals, windowFrom, to);
      const cur = await currentPresence(a.id);
      items.push({
        account_id: a.id,
        label: a.label,
        now: cur ? { state: cur.state, since: cur.since } : { state: "unknown", since: null },
        window: { from: windowFrom.toISOString(), to: to.toISOString(), ...window },
        days: await uptimeByDay(a.id, windowFrom, to, tz),
      });
    }
    return c.json({ ok: true, contract: "zalo-hub-bridge/1.2", accounts: items });
  })

  .get("/brain/alerts", async (c) => {
    const t = c.get("tenant");
    const days = Math.min(90, Math.max(1, Number(c.req.query("days")) || 30));
    const since = new Date(Date.now() - days * 24 * 60 * 60_000).toISOString();
    const rows = await listAlerts(t.keyId, since);
    return c.json({
      ok: true,
      contract: "bizcity-alerts/1.0",
      alerts: rows.map((r) => ({
        id: r.id,
        source: "cell",
        code: r.code,
        severity: r.severity,
        scope: { key_id: r.tenantId, ...r.scope },
        since: r.since,
        resolved_at: r.resolvedAt,
      })),
    });
  });

/** Chuỗi `[{day, uptime_pct}]` cho từng NGÀY (múi giờ site) trong cửa sổ - tối đa 31 ngày để tránh N+1 quá đà */
async function uptimeByDay(accountId: string, from: Date, to: Date, tz: string): Promise<{ day: string; uptime_pct: number }[]> {
  const out: { day: string; uptime_pct: number }[] = [];
  let cursor = new Date(startOfDayUtc(tz, from));
  let guard = 0;
  while (cursor < to && guard < 31) {
    guard++;
    const dayStart = cursor;
    const dayEndAll = new Date(Date.parse(startOfDayUtc(tz, new Date(cursor.getTime() + 25 * 60 * 60_000))));
    const dayEnd = dayEndAll < to ? dayEndAll : to;
    const windowStart = dayStart < from ? from : dayStart;
    const intervals = await listPresenceIntervals(accountId, windowStart.toISOString(), dayEnd.toISOString());
    out.push({ day: dayKey(dayStart, tz), uptime_pct: computeUptime(intervals, windowStart, dayEnd).uptime_pct });
    cursor = dayEndAll;
  }
  return out;
}

type TurnMetaRow = {
  id: number;
  account_id: string;
  thread_id: string;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
  meta: string | null;
};

function parseMeta(raw: string | null): {
  reply_kind?: string;
  denied?: string;
  guru?: { ref?: string };
  llm?: { model?: string; purpose?: string };
  spans?: Record<string, number>;
} {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as ReturnType<typeof parseMeta>;
  } catch {
    return {};
  }
}

async function usageByTurn(accountIds: string[], limit: number, cursor: number | undefined) {
  const ph = accountIds.map(() => "?").join(", ");
  const params: (string | number)[] = [...accountIds];
  let where = `WHERE account_id IN (${ph})`;
  if (cursor !== undefined) {
    where += " AND id < ?";
    params.push(cursor);
  }
  params.push(limit);
  const turns = await getDb().all<TurnMetaRow>(
    `SELECT id, account_id, thread_id, input_tokens, output_tokens, created_at, meta
     FROM agent_turns ${where} ORDER BY id DESC LIMIT ?`,
    params,
  );
  const items = [];
  for (const t of turns) {
    const meta = parseMeta(t.meta);
    const tools = await getDb().all<{ tool: string; unit: string; units: number; ok: number; latency_ms: number | null; request_id: string }>(
      "SELECT tool, unit, units, ok, latency_ms, request_id FROM tool_usage WHERE turn_id = ? ORDER BY id",
      [t.id],
    );
    items.push({
      turn_id: t.id,
      account_id: t.account_id,
      thread_id: t.thread_id,
      started_at: t.created_at,
      reply_kind: meta.reply_kind ?? null,
      denied: meta.denied ?? null,
      guru_ref: meta.guru?.ref ?? null,
      llm: { model: meta.llm?.model ?? null, purpose: meta.llm?.purpose ?? null, tokens_prompt: Number(t.input_tokens), tokens_completion: Number(t.output_tokens) },
      tools: tools.map((tr) => ({ tool: tr.tool, unit: tr.unit, units: Number(tr.units), ok: tr.ok === 1, latency_ms: tr.latency_ms, request_id: tr.request_id })),
      // PHASE-0.85 §K6.7 follow-up (2026-09-30) — `agent_turns.meta` already carries `spans` (A4.2/C-7,
      // saved by `saveTurnMeta()`); this route just wasn't reading it. Lets TurnDetailSheet.jsx draw the
      // step-by-step timeline instead of a summary-only card. Optional: turns saved before this field
      // existed, or where the whole turn errored before any span was marked, have none.
      spans: meta.spans ?? null,
    });
  }
  return items;
}

async function usageByThread(accountIds: string[], from: string | undefined, to: string | undefined) {
  const ph = accountIds.map(() => "?").join(", ");
  const params: (string | number)[] = [...accountIds];
  let where = `WHERE account_id IN (${ph})`;
  if (from) {
    where += " AND created_at >= ?";
    params.push(from);
  }
  if (to) {
    where += " AND created_at <= ?";
    params.push(to);
  }
  const rows = await getDb().all<{ account_id: string; thread_id: string; turns: number; tokens_total: number; last_at: string }>(
    `SELECT account_id, thread_id, COUNT(*) AS turns, SUM(total_tokens) AS tokens_total, MAX(created_at) AS last_at
     FROM agent_turns ${where} GROUP BY account_id, thread_id ORDER BY last_at DESC`,
    params,
  );
  const items = [];
  for (const r of rows) {
    const toolRows = await getDb().all<{ tool: string; units: number; request_id: string }>(
      "SELECT tool, units, request_id FROM tool_usage WHERE account_id = ? AND thread_id = ?",
      [r.account_id, r.thread_id],
    );
    const tools: Record<string, number> = {};
    const requestIds: string[] = [];
    for (const tr of toolRows) {
      tools[tr.tool] = (tools[tr.tool] ?? 0) + Number(tr.units);
      if (requestIds.length < 200) requestIds.push(tr.request_id);
    }
    items.push({
      account_id: r.account_id,
      thread_id: r.thread_id,
      turns: Number(r.turns),
      tokens_total: Number(r.tokens_total ?? 0),
      tools,
      request_ids: requestIds,
      last_at: r.last_at,
    });
  }
  return items;
}

/** [2026-10-18 03:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1) */
async function ladderUsage(accountIds: string[], from: string | undefined, to: string | undefined) {
  const ph = accountIds.map(() => "?").join(", ");
  const params: (string | number)[] = [...accountIds, "%\"answer_ladder\"%"];
  let where = `WHERE account_id IN (${ph}) AND meta LIKE ?`;
  if (from) {
    where += " AND created_at >= ?";
    params.push(from);
  }
  if (to) {
    where += " AND created_at <= ?";
    params.push(to);
  }
  const rows = await getDb().all<{ meta: string | null }>(`SELECT meta FROM agent_turns ${where} ORDER BY id DESC LIMIT 5000`, params);
  const turns = rows.map((r) => ladderTurnOf(r.meta)).filter((t): t is LadderTurn => t !== null);
  return answerLadderReport(turns);
}

async function usageByDay(accountIds: string[], from: string | undefined, to: string | undefined, tz: string) {
  const ph = accountIds.map(() => "?").join(", ");
  const params: (string | number)[] = [...accountIds];
  let where = `WHERE account_id IN (${ph})`;
  if (from) {
    where += " AND created_at >= ?";
    params.push(from);
  }
  if (to) {
    where += " AND created_at <= ?";
    params.push(to);
  }
  const rows = await getDb().all<{ created_at: string; meta: string | null }>(`SELECT created_at, meta FROM agent_turns ${where}`, params);
  const byDay = new Map<string, { agent: number; silent: number; denied: number; fallback_error: number }>();
  for (const r of rows) {
    const day = dayKey(new Date(r.created_at), tz);
    const kind = parseMeta(r.meta).reply_kind ?? "silent";
    const bucket = byDay.get(day) ?? { agent: 0, silent: 0, denied: 0, fallback_error: 0 };
    if (kind === "agent") bucket.agent++;
    else if (kind === "fallback_error") bucket.fallback_error++;
    else bucket.silent++;
    if (parseMeta(r.meta).denied) bucket.denied++;
    byDay.set(day, bucket);
  }
  return [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([day, v]) => ({ day, ...v }));
}
