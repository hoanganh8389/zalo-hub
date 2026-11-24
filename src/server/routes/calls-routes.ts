// [2026-10-27 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U4 (D141-17/18, doc 55 §4) — "Lượt & công cụ": mỗi yêu cầu ⇒ tool đã gọi ⇒ điểm phù hợp (tool-fit@1 trong agent_turns.meta.fit). Chỉ ĐỌC.
// Phân trang bằng CON TRỎ id (như /api/traces). Không trả nguyên văn câu trả lời; câu hỏi đã che số dài khi ghi (maskAsk). Lỗi có đủ 4 trường R-ERROR-UX.
import { Hono } from "hono";
import { getDb } from "../../db/index.js";
import type { ToolFit } from "../../ops/tool-fit.js";

const MAX = 100;
const DAY = 24 * 3600_000;

export type CallRow = {
  turn_id: number;
  at: string;
  account_id: string;
  thread: string;
  ask: string;
  kind: string;
  flow: string;
  expect_domain: string | null;
  expect_tools: string[];
  called: { tool: string; ok: boolean }[];
  dropped_expected: string[];
  files: number;
  asked: boolean;
  score: number | null;
  why: string[];
  followup: string | null;
};

const hash6 = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0").slice(0, 6);
};

type TurnRow = { id: number; account_id: string; thread_id: string; created_at: string; meta: string | null };

/** PURE — one agent_turns row ⇒ one CallRow, or null when the turn has no tool-fit */
export function callRowOf(r: TurnRow): CallRow | null {
  if (!r.meta) return null;
  let fit: ToolFit | undefined;
  try {
    fit = (JSON.parse(r.meta) as { fit?: ToolFit }).fit;
  } catch {
    return null;
  }
  if (!fit || fit.v !== 1) return null;
  return {
    turn_id: r.id,
    at: r.created_at,
    account_id: r.account_id,
    thread: hash6(r.thread_id),
    ask: fit.ask,
    kind: fit.kind,
    flow: fit.flow,
    expect_domain: fit.expect.domain,
    expect_tools: fit.expect.tools.length > 6 ? [...fit.expect.tools.slice(0, 6), "…"] : fit.expect.tools,
    called: fit.called.map((c) => ({ tool: c.tool, ok: c.ok })),
    dropped_expected: fit.dropped_expected,
    files: fit.files,
    asked: fit.asked,
    score: fit.score,
    why: fit.why,
    followup: fit.followup,
  };
}

export type CallFilter = { flow?: string; kind?: string; maxScore?: number; why?: string };
export const callMatches = (r: CallRow, f: CallFilter): boolean =>
  (!f.flow || r.flow === f.flow) && (!f.kind || r.kind === f.kind) && (f.maxScore === undefined || (r.score !== null && r.score <= f.maxScore)) && (!f.why || r.why.includes(f.why));

/** PURE — summary card: counts by band and the top reasons */
export function callSummary(rows: readonly CallRow[]): { total: number; scored: number; ok: number; review: number; bad: number; pct_ok: number | null; top_why: { why: string; n: number }[] } {
  const scored = rows.filter((r) => r.score !== null);
  const ok = scored.filter((r) => (r.score as number) >= 80).length;
  const bad = scored.filter((r) => (r.score as number) < 50).length;
  const why = new Map<string, number>();
  for (const r of scored) for (const w of r.why) if (w !== "ok") why.set(w, (why.get(w) ?? 0) + 1);
  return {
    total: rows.length,
    scored: scored.length,
    ok,
    review: scored.length - ok - bad,
    bad,
    pct_ok: scored.length ? Math.round((ok / scored.length) * 100) : null,
    top_why: [...why.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w, n]) => ({ why: w, n })),
  };
}

const err = (code: string, message: string, hint: string) => ({ error: { code, message, hint, help_code: "tool_calls" } });

export const callsRoutes = new Hono()
  .get("/", async (c) => {
    const days = Math.min(30, Math.max(1, Number(c.req.query("days")) || 7));
    const before = c.req.query("before") ? Number(c.req.query("before")) : undefined;
    if (before !== undefined && !Number.isFinite(before)) return c.json(err("cursor_invalid", "Con trỏ trang không hợp lệ.", "Tải lại trang rồi bấm Xem thêm."), 400);
    const limit = Math.min(MAX, Number(c.req.query("limit")) || 50);
    const ms = c.req.query("max_score");
    const filter: CallFilter = {
      ...(c.req.query("flow") ? { flow: String(c.req.query("flow")) } : {}),
      ...(c.req.query("kind") ? { kind: String(c.req.query("kind")) } : {}),
      ...(ms !== undefined && ms !== "" && Number.isFinite(Number(ms)) ? { maxScore: Number(ms) } : {}),
      ...(c.req.query("why") ? { why: String(c.req.query("why")) } : {}),
    };
    const account = String(c.req.query("account") ?? "").trim();
    const since = new Date(Date.now() - days * DAY).toISOString();
    const out: CallRow[] = [];
    const all: CallRow[] = [];
    let cursor = before ?? Number.MAX_SAFE_INTEGER;
    let scanned = 0;
    let hasMore = false;
    try {
      // đọc theo lô 200 dòng thô tới khi đủ `limit` dòng khớp (lọc JSON làm ở mã, chạy được cả sqlite lẫn mysql)
      while (!hasMore && scanned < 4000) {
        const rows = await getDb().all<TurnRow>(
          account
            ? "SELECT id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id < ? AND created_at >= ? AND account_id = ? ORDER BY id DESC LIMIT 200"
            : "SELECT id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id < ? AND created_at >= ? ORDER BY id DESC LIMIT 200",
          account ? [cursor, since, account] : [cursor, since],
        );
        if (!rows.length) break;
        scanned += rows.length;
        for (const r of rows) {
          cursor = r.id;
          const row = callRowOf(r);
          if (!row) continue;
          all.push(row);
          if (!callMatches(row, filter)) continue;
          if (out.length < limit) out.push(row);
          else {
            hasMore = true;
            break;
          }
        }
        if (rows.length < 200) break;
      }
    } catch {
      return c.json(err("calls_unavailable", "Chưa đọc được sổ lượt.", "Thử lại sau ít phút; nếu vẫn lỗi, kiểm tra kết nối cơ sở dữ liệu của cell."), 500);
    }
    return c.json({ items: out, next_before: hasMore && out.length ? out[out.length - 1]!.turn_id : null, summary: callSummary(all), days });
  })

  .get("/:turnId", async (c) => {
    const id = Number(c.req.param("turnId"));
    if (!Number.isFinite(id)) return c.json(err("turn_invalid", "Mã lượt không hợp lệ.", "Chọn một lượt trong danh sách."), 400);
    try {
      const r = await getDb().get<TurnRow>("SELECT id, account_id, thread_id, created_at, meta FROM agent_turns WHERE id = ?", [id]);
      const row = r ? callRowOf(r) : null;
      if (!r || !row) return c.json(err("turn_not_found", "Không thấy lượt này hoặc lượt chưa có điểm.", "Chọn lượt khác trong danh sách."), 404);
      const meta = JSON.parse(r.meta as string) as { tool_drops?: unknown; door?: unknown; open_ask?: unknown; request?: { decision?: string } };
      const steps = await getDb().all<{ step_number: number; tool_calls: string | null; tool_errors: string | null; finish_reason: string | null }>(
        "SELECT step_number, tool_calls, tool_errors, finish_reason FROM agent_steps WHERE turn_id = ? ORDER BY step_number, attempt LIMIT 40",
        [id],
      );
      const clip = (s: string | null): string => (s ?? "").slice(0, 500);
      return c.json({
        item: row,
        frame: { tool_drops: meta.tool_drops ?? [], door: meta.door ?? null, open_ask: meta.open_ask ?? null, decision: meta.request?.decision ?? null },
        steps: steps.map((s) => ({ n: s.step_number, calls: clip(s.tool_calls), errors: clip(s.tool_errors), finish: s.finish_reason })),
      });
    } catch {
      return c.json(err("calls_unavailable", "Chưa đọc được lượt này.", "Thử lại sau ít phút."), 500);
    }
  });
