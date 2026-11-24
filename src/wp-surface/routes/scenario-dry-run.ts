/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// @axis twin-agent-axis@1 pack automation
// [2026-10-08 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B2 — `POST /wp/scenario/dry-run` (doc 10 D94-13, fixture automation/scenario.dry-run.json)
import { Hono } from "hono";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { SITE_PACK_HASH } from "../../brain-core/packs/store.js";
import { bizcityDecideScenario, bizcityPackTruncated, bizcityScenarioHintBlock, bizcityScenarioPackUsable, bizcityScenarioSay } from "../../agent/tools/scenario-match.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

const bodySchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  text: z.string().min(1).max(500),
  role: z.enum(["owner", "staff", "customer"]).default("owner"),
});

/** Trần 30 lần/phút/khoá (bộ nhớ trong - restart là reset, đủ cho một nút "Thử") */
const RATE_PER_MINUTE = 30;
const rate = new Map<number, { minute: number; n: number }>();
export function bizcityDryRunAllowed(keyId: number, now = Date.now()): boolean {
  const minute = Math.floor(now / 60_000);
  const e = rate.get(keyId);
  if (!e || e.minute !== minute) {
    rate.set(keyId, { minute, n: 1 });
    return true;
  }
  if (e.n >= RATE_PER_MINUTE) return false;
  e.n++;
  return true;
}
export function bizcityResetDryRunRateForTest(): void {
  rate.clear();
}

/**
 * Site (qua Hub) đưa một câu như khách/chủ sẽ nhắn: cell chạy ĐÚNG luật nhận diện của lượt thật (Q94-6 + D94-21) trên gói đang
 * giữ, trả khối gợi ý model sẽ nhận và câu dự đoán. Không gọi model, không ghi CRM, không gửi Zalo, không ghi nhật ký (câu
 * không được lưu), không tính hạn mức. `would` là dự đoán theo luật - model vẫn là bên quyết định.
 */
/**
 * [2026-10-08 11:54 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B2/C6 — MỘT hàm thử khô cho cả `/wp/scenario/dry-run` (site qua Hub) và tab "Thử câu"
 * của dashboard cell (`/api/client-mcp/:tenantId/dry-run`): cùng gói, cùng luật, cùng hình trả lời (fixture automation/scenario.dry-run.json).
 */
export async function bizcityScenarioDryRun(tenantId: number, accountId: string, text: string, role: "owner" | "staff" | "customer") {
  const row = await getDb().get<{ version: string; as_of: string; items: string }>(
    "SELECT version, as_of, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = 'automation' AND user_hash = ?",
    [tenantId, accountId, SITE_PACK_HASH],
  );
  let items: AutomationScenarioItem[] = [];
  if (row) {
    try {
      const v = JSON.parse(row.items) as unknown;
      items = Array.isArray(v) ? (v as AutomationScenarioItem[]) : [];
    } catch {
      items = [];
    }
  }
  const usable = bizcityScenarioPackUsable(items, bizcityPackTruncated(row?.version));
  const d = bizcityDecideScenario({ text, items: usable ? items : [], role, max: 3 });
  return {
    ok: true as const,
    account_id: accountId,
    pack: { version: row?.version ?? "", as_of: row?.as_of ?? "" },
    publish_intent: d.publish_intent,
    channels: d.channels,
    matches: d.matches.map((m) => ({ slug: m.item.slug, score: m.score, strength: m.strength, status: m.item.status ?? "usable", target: m.item.target?.kind ?? null })),
    would: d.would,
    asks: d.asks,
    hint_block: usable ? bizcityScenarioHintBlock(d, items) : "",
    say: usable ? bizcityScenarioSay(d, role, items) : "",
    ...(row ? {} : { code: "pack_missing" as const }),
  };
}

export const scenarioDryRunRoutes = new Hono<WpEnv>().post("/scenario/dry-run", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân dry-run không hợp lệ", "Cần account_id, text (≤ 500 ký tự), role.");
  const acc = await accountOfTenant(c, parsed.data.account_id);
  if (!acc) return notFoundAccount(c);
  const keyId = c.get("tenant").keyId;
  if (!bizcityDryRunAllowed(keyId)) return fail(c, 429, "rate_limited", "Thử quá nhanh", "Tối đa 30 lần mỗi phút.");
  const out = await bizcityScenarioDryRun(keyId, acc.id, parsed.data.text, parsed.data.role);
  // không log câu; chỉ kết cục
  logWp(c, "scenario.dry_run", { role: parsed.data.role, would: out.would, matches: out.matches.length, pack: !("code" in out) });
  return c.json(out);
});
