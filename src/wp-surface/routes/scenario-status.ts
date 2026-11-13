/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 pack automation
// [2026-10-08 12:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B1 — `GET /wp/packs/automation/status` (doc 10 D94-12, fixture automation/scenario.status.json)
import { Hono } from "hono";
import { getDb } from "../../db/index.js";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { SITE_PACK_HASH } from "../../brain-core/packs/store.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

export type BizcityScenarioStatusItem = { slug: string; status: "usable" | "not_configured"; item_rev: string };
export type BizcityScenarioStatus = {
  version: string;
  as_of: string;
  fetched_at: string;
  item_count: number;
  items: BizcityScenarioStatusItem[];
  stale: boolean;
  code?: "pack_missing";
};

/** Nhãn so lệch của gói `automation` một số đang giữ (không keywords/inputs - site đã có; không user hash) */
export async function bizcityScenarioStatusOf(tenantId: number, accountId: string): Promise<BizcityScenarioStatus> {
  const row = await getDb().get<{ version: string; as_of: string; fetched_at: string; stale: number; items: string }>(
    "SELECT version, as_of, synced_at AS fetched_at, stale, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = 'automation' AND user_hash = ?",
    [tenantId, accountId, SITE_PACK_HASH],
  );
  if (!row) return { version: "", as_of: "", fetched_at: "", item_count: 0, items: [], stale: false, code: "pack_missing" };
  let items: AutomationScenarioItem[] = [];
  try {
    const v = JSON.parse(row.items) as unknown;
    items = Array.isArray(v) ? (v as AutomationScenarioItem[]) : [];
  } catch {
    items = [];
  }
  return {
    version: String(row.version ?? ""),
    as_of: String(row.as_of ?? ""),
    fetched_at: String(row.fetched_at ?? ""),
    item_count: items.length,
    items: items.map((it) => ({ slug: it.slug, status: it.status === "not_configured" ? "not_configured" : "usable", item_rev: it.item_rev ?? "" })),
    stale: Number(row.stale ?? 0) === 1,
  };
}

/**
 * Hub → cell: site hỏi "cell đang giữ bản nào của gói kịch bản, từng kịch bản rev gì" để so với bản nó sẽ xuất
 * (3 cột của trang Năng lực trợ lý, S94-M1). Chỉ đọc bảng pack, không gọi site, không gọi model.
 */
export const scenarioStatusRoutes = new Hono<WpEnv>().get("/packs/automation/status", async (c) => {
  const accountId = (c.req.query("account_id") ?? "").trim();
  if (!accountId) return c.json({ ok: false, code: "invalid_param", error: "invalid_param", message: "Thiếu account_id" }, 400);
  const acc = await accountOfTenant(c, accountId);
  if (!acc) return notFoundAccount(c);
  const st = await bizcityScenarioStatusOf(c.get("tenant").keyId, acc.id);
  logWp(c, "packs.automation.status", { items: st.item_count, stale: st.stale, missing: st.code === "pack_missing" });
  return c.json({ ok: true, account_id: acc.id, ...st });
});
