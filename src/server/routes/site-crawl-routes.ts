/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW (PHASE-0.153 Lane C) — `/api/site-crawl/*` for the dashboard card "🌐 Học website":
//   GET  /        what the last beat saw: every Kho scanned (tenant · number · owner) with its website jobs (LK-n, host, state, pages), and the tenants
//                 whose numbers have no owner (their Kho is never scanned ⇒ a job queued there stays "Chờ trợ lý nhận việc").
//   POST /sweep   one beat now (same code as the 5-minute beat), then the new status.
// Behind the dashboard cookie like every /api/*. No model call; the beat reads the site through the existing journal door.
import { Hono } from "hono";
import { siteCrawlStatus, sweepSiteCrawl } from "../../link-learn/site-crawl-sweep.js";
import { clientRefs } from "../client-ref.js";

export type SiteCrawlRouteDeps = { status?: typeof siteCrawlStatus; sweep?: () => Promise<number> };

async function withLabels(st: ReturnType<typeof siteCrawlStatus>) {
  const refs = await clientRefs(new Set([...st.kho.map((k) => k.tenantId), ...st.unowned.map((u) => u.tenantId)])).catch(() => new Map());
  const label = (t: number) => refs.get(t)?.label ?? `k-${t}`;
  return { ...st, kho: st.kho.map((k) => ({ ...k, client: label(k.tenantId) })), unowned: st.unowned.map((u) => ({ ...u, client: label(u.tenantId) })) };
}

export function bizcitySiteCrawlRoutes(deps: SiteCrawlRouteDeps = {}) {
  const status = deps.status ?? siteCrawlStatus;
  return new Hono()
    .get("/", async (c) => c.json(await withLabels(status())))
    .post("/sweep", async (c) => {
      const n = await (deps.sweep ?? (() => sweepSiteCrawl()))().catch(() => 0);
      return c.json({ ...(await withLabels(status())), busy: n === -1 });
    });
}

export const siteCrawlRoutes = bizcitySiteCrawlRoutes();
