/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 pack automation
// [2026-10-07 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B3 — `GET /wp/scenario/match-log` (doc 10 D94-14, fixture automation/scenario.match-log.json)
import { Hono } from "hono";
import { bizcityListScenarioMatches, SCENARIO_LOG_MAX_LIMIT } from "../../brain-core/trace/scenario-match-log.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

/** Hub → cell: 50 lượt gần nhất cell thử khớp kịch bản cho một số (tab "Cell đã nhận gì" của site). Câu đã cắt + che. */
export const scenarioMatchLogRoutes = new Hono<WpEnv>().get("/scenario/match-log", async (c) => {
  const accountId = (c.req.query("account_id") ?? "").trim();
  if (!accountId) return c.json({ ok: false, code: "invalid_param", error: "invalid_param", message: "Thiếu account_id" }, 400);
  const acc = await accountOfTenant(c, accountId);
  if (!acc) return notFoundAccount(c);
  const limit = Math.min(SCENARIO_LOG_MAX_LIMIT, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
  const items = await bizcityListScenarioMatches(c.get("tenant").keyId, acc.id, limit);
  logWp(c, "scenario.match_log", { items: items.length });
  return c.json({ ok: true, account_id: acc.id, items });
});
