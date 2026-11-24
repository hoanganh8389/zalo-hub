/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 02:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8/H11 — `GET /wp/tenants/:key/ledger?from_seq=&limit=` (fixture s107/ledger-replay.json)
// [2026-10-13 02:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 — theo fixture sửa 12:58 PM: thân `{contract, key_id, from_seq, events[], next_seq}`
//
// Hub đọc lại các hàng sổ nó thiếu khi `ledger_close` trả `gap` / `mismatch`. Cùng cổng như mọi /wp/* theo tenant (Bearer cell secret +
// X-BizCity-Key-Id); key trong header phải bằng `:key` (403 `key_mismatch`). Mỗi phần tử `events` là ĐÚNG event cell đã xếp vào lô usage
// cho hàng đó (cột `hub_event`, ghi cùng giao dịch với hàng sổ) - Hub nạp lại qua đường thường, chống trùng theo request_id. Không thread,
// actor, contact (R-B2B2C). Theo seq, tối đa 500 hàng; hàng không có event Hub (không xảy ra với tenant > 0) bị bỏ qua nhưng vẫn tính vào
// `next_seq`.
import { Hono } from "hono";
import { getDb } from "../../db/index.js";
import { LEDGER_CLOSE_CONTRACT } from "../../brain-core/ledger/ledger-close.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

export const LEDGER_REPLAY_MAX = 500;

/** Thuần: event đã lưu → đúng hình wire của lô usage (bỏ nhãn nội bộ `event`; tool_usage kèm `ledger_row_hash` như fixture) */
export function replayEventOf(hubEventJson: string, rowHash: string): Record<string, unknown> | null {
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(hubEventJson) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { event: _internal, ...wire } = e;
  if (wire.type === "tool_usage" && wire.ledger_row_hash === undefined) {
    // fixture ledger-replay: ledger_row_hash đứng ngay sau ledger_seq
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(wire)) {
      out[k] = v;
      if (k === "ledger_seq") out.ledger_row_hash = rowHash;
    }
    if (out.ledger_row_hash === undefined) out.ledger_row_hash = rowHash;
    return out;
  }
  return wire;
}

export const tenantLedgerRoutes = new Hono<WpEnv>().get("/tenants/:key/ledger", async (c) => {
  const keyId = c.get("tenant").keyId;
  if (c.req.param("key") !== String(keyId)) return c.json({ ok: false, code: "key_mismatch" }, 403);
  const fromRaw = Number(c.req.query("from_seq") ?? 1);
  const limitRaw = Number(c.req.query("limit") ?? LEDGER_REPLAY_MAX);
  if (!Number.isInteger(fromRaw) || fromRaw < 1 || !Number.isInteger(limitRaw) || limitRaw < 1) {
    return fail(c, 400, "invalid_param", "from_seq / limit phải là số nguyên ≥ 1", "Ví dụ ?from_seq=2&limit=500");
  }
  const limit = Math.min(LEDGER_REPLAY_MAX, limitRaw);
  const rows = await getDb().all<{ seq: number; row_hash: string; hub_event: string | null }>(
    `SELECT seq, row_hash, hub_event FROM token_ledger WHERE tenant_id = ? AND seq >= ? ORDER BY seq ASC LIMIT ${limit}`,
    [keyId, fromRaw],
  );
  const events = rows.flatMap((r) => {
    const e = r.hub_event ? replayEventOf(r.hub_event, r.row_hash) : null;
    return e ? [e] : [];
  });
  const last = rows[rows.length - 1];
  return c.json({
    contract: LEDGER_CLOSE_CONTRACT,
    key_id: keyId,
    from_seq: fromRaw,
    events,
    next_seq: rows.length === limit && last ? Number(last.seq) + 1 : null,
  });
});
