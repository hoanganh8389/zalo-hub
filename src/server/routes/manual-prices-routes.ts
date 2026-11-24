// [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — `/api/llm-manual-prices`: bảng giá tay cho nhà cung cấp không trả giá từng lượt
//   GET  /   { rows, max_rows }
//   POST /   { rows: [{ model, input_usd_per_mtok, output_usd_per_mtok, cached_input_usd_per_mtok? }] } — THAY CẢ bảng; sai dòng nào ⇒ 400 nêu dòng đó
// Quyền: middleware /api/* của dashboard (401 khi chưa đăng nhập).
import { Hono } from "hono";
import { getManualPrices, MANUAL_PRICES_MAX_ROWS, saveManualPrices, validateManualPrices } from "../../brain-core/ledger/manual-prices.js";

export const manualPricesRoutes = new Hono()
  .get("/", (c) => c.json({ rows: getManualPrices(), max_rows: MANUAL_PRICES_MAX_ROWS }))
  .post("/", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { rows?: unknown } | null;
    const v = validateManualPrices(body?.rows);
    if (!v.ok) return c.json({ ok: false, error: v.message }, 400);
    await saveManualPrices(v.rows);
    return c.json({ ok: true, rows: v.rows, max_rows: MANUAL_PRICES_MAX_ROWS });
  });
