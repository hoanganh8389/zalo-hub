import { Hono } from "hono";
import { z } from "zod";
import { TOOL_DEFINITIONS } from "../../agent/tools/index.js";
import {
  getFetchSettings,
  getSearchSettingsForApi,
  updateFetchSettings,
  updateSearchSettings,
} from "../../config/runtime-tool-settings.js";
import { createLogger } from "../../shared/logger.js";
// [2026-10-24 01:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C2 — the Journal door route reads the cell cache (brain-api/door.ts) + assistant_jobs
import { getAccount } from "../../config/account-store.js";
import { getDb } from "../../db/index.js";
import { doorSay, peekDoor, refreshDoor, type Door } from "../../brain-api/index.js";
import { brainApiUsage } from "../../brain-api/usage.js"; // [2026-10-24 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3

const log = createLogger("tool-routes");

const searchUpdateSchema = z.object({
  provider: z.enum(["duckduckgo", "brave"]).optional(),
  // Bỏ trống = giữ key cũ; chuỗi rỗng tường minh = xóa key. Key đi 1 chiều
  // lên server, lưu DB mã hóa, không bao giờ trả về nguyên văn. Brave vẫn MỘT
  // key duy nhất (gắn với công tắc chọn provider), không đổi ngữ nghĩa.
  braveApiKey: z.string().optional(),
  // Tavily/Exa/Linkup: KHÔNG PHẢI toàn bộ danh sách - key MỚI cần THÊM VÀO
  // danh sách đang lưu (mỗi dòng 1 key), xem `tinhDsKeyMoi()` ở
  // runtime-tool-settings.ts. `*ClearAll` = xóa SẠCH, hành động riêng tách
  // khỏi luồng Lưu chung vì không hoàn tác được.
  tavilyApiKey: z.string().optional(),
  tavilyApiKeyClearAll: z.boolean().optional(),
  exaApiKey: z.string().optional(),
  exaApiKeyClearAll: z.boolean().optional(),
  linkupApiKey: z.string().optional(),
  linkupApiKeyClearAll: z.boolean().optional(),
});

const fetchUpdateSchema = z.object({
  fallbackEnabled: z.boolean().optional(),
});

/**
 * /api/tools - catalog tool + cấu hình chuỗi nguồn cho web_search/web_fetch.
 * Một nguồn duy nhất từ tool-registry (giống reaction-icons) - frontend không
 * chép lại. Trạng thái bật/tắt tool per account nằm trong GET /api/accounts.
 */
import { scopeFrameView, scopeViewOf } from "../../agent/tools/tool-scope-view.js";
import { TOOL_CONTEXTS, contextCell } from "../../agent/tools/tool-context.js"; // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B4
import { loadExecutorRegistry } from "../../executors/executor-registry.js";

// [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B4 — bậc cao nhất của các executor có tool này (đọc hợp đồng một lần); không executor ⇒ null
const RISK_RANK = { R0: 0, R1: 1, R2: 2, R3: 3 } as const;
let riskCache: Map<string, keyof typeof RISK_RANK> | null = null;
function riskOfTool(key: string): keyof typeof RISK_RANK | null {
  if (!riskCache) {
    riskCache = new Map();
    for (const e of loadExecutorRegistry().executors) for (const t of e.cell_tools) {
      const cur = riskCache.get(t);
      if (!cur || RISK_RANK[e.risk] > RISK_RANK[cur]) riskCache.set(t, e.risk);
    }
  }
  return riskCache.get(key) ?? null;
}

export const toolRoutes = new Hono()

  // [2026-10-26 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — fixed frame: domains · flows (cap) · Guru roles ⇒ domains. Read-only.
  .get("/scope-frame", (c) => c.json(scopeFrameView()))

  .get("/", (c) =>
    c.json({
      items: TOOL_DEFINITIONS.map((t) => {
        // available = hạ tầng đã sẵn sàng chưa (khác với bật/tắt per account).
        // Thiếu cờ này thì UI hiện tool bật sẵn trong khi model không hề nhận
        // được nó - người dùng tưởng bot có khả năng đó mà không có.
        const available = t.available ? t.available() : true;
        return {
          key: t.key,
          label: t.label,
          description: t.description,
          group: t.group,
          hasSettings: Boolean(t.hasSettings),
          // [2026-10-26 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — tool-scope@1 view + journalRole + risk for the domain × flow page
          ...(t.journalRole ? { journalRole: t.journalRole } : {}),
          scope: scopeViewOf(t.key),
          // [2026-11-13 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-14 B4 — ô của từng ngữ cảnh (ok · na · owner_only) + bậc, cho trang Tools theo phạm vi
          contexts: Object.fromEntries(TOOL_CONTEXTS.map((c) => [c, contextCell(t, c)])),
          risk: riskOfTool(t.key),
          available,
          unavailableHint: available ? undefined : t.unavailableHint,
        };
      }),
      search: getSearchSettingsForApi(),
      fetch: getFetchSettings(),
    }),
  )

  // [2026-10-24 01:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C2 (doc 30 B1) — the Journal door of ONE number as the cell's cache knows it
  // (`brain-api/door.ts`), never a site call unless `?refresh=1` (drops the 60 s cache + lists again — trap (a) of LANE-BC). `jobs_7d` is a COUNT on the
  // cell's own `assistant_jobs` of the number's tenant (jobs carry no account column). Errors carry the four R-ERROR-UX fields. Read-only.
  .get("/journal-door", async (c) => {
    const accountId = String(c.req.query("account") ?? "").trim();
    if (!accountId) return c.json({ error: { code: "query_invalid", message: "Thiếu tài khoản.", hint: "Chọn một số Zalo rồi thử lại.", help_code: "journal_door" } }, 400);
    const acc = await getAccount(accountId);
    if (!acc) return c.json({ error: { code: "account_not_found", message: "Không thấy tài khoản này.", hint: "Chọn lại số ở thanh trên.", help_code: "journal_door" } }, 404);
    const ownerHash = acc.ownerAgent?.enabled ? (acc.ownerAgent.principal?.userHash ?? null) : null;
    const tenantId = acc.tenantId;
    const checkedAt = new Date();
    let door: Door;
    if (!ownerHash) {
      door = { state: "unread", reason: "site_tools_unread", as_of: null, from_site: false };
    } else if (c.req.query("refresh") === "1") {
      door = await refreshDoor({ keyId: tenantId, accountId: acc.id, principalHash: ownerHash, turnId: `door:${checkedAt.getTime()}` });
    } else {
      door = peekDoor({ keyId: tenantId, accountId: acc.id, principalHash: ownerHash });
    }
    const since = new Date(checkedAt.getTime() - 7 * 86_400_000).toISOString();
    const row = await getDb().get<{ n: number }>("SELECT COUNT(*) AS n FROM assistant_jobs WHERE tenant_id = ? AND created_at >= ?", [tenantId, since]).catch(() => null);
    return c.json({
      ok: true,
      account_id: acc.id,
      owner_agent: Boolean(ownerHash),
      door: { state: door.state, reason: door.reason, as_of: door.as_of, from_site: door.from_site },
      say: door.state === "ready" ? "" : doorSay(door),
      jobs_7d: Number(row?.n ?? 0),
      checked_at: checkedAt.toISOString(),
    });
  })

  // [2026-10-24 01:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-C3 (doc 30 ②-d) — 7 days of Brain API calls of one number, from agent_turns.meta
  // (brain_api lines of S131-B4): calls · refused · answered from the pack · avg ms per fn + the newest refused call (code only). Read-only, no site call.
  .get("/journal-usage", async (c) => {
    const accountId = String(c.req.query("account") ?? "").trim();
    if (!accountId) return c.json({ error: { code: "query_invalid", message: "Thiếu tài khoản.", hint: "Chọn một số Zalo rồi thử lại.", help_code: "journal_door" } }, 400);
    const acc = await getAccount(accountId);
    if (!acc) return c.json({ error: { code: "account_not_found", message: "Không thấy tài khoản này.", hint: "Chọn lại số ở thanh trên.", help_code: "journal_door" } }, 404);
    try {
      return c.json({ ok: true, account_id: acc.id, usage: await brainApiUsage(acc.id) });
    } catch (err) {
      log.warn({ accountId: acc.id, err: err instanceof Error ? err.message : String(err) }, "Đọc số lời gọi Brain API 7 ngày lỗi");
      return c.json({ error: { code: "journal_usage_unreadable", message: "Chưa đọc được số lời gọi 7 ngày.", hint: "Tải lại trang; nếu lặp, xem log cell.", help_code: "journal_door" } }, 500);
    }
  })

  .patch("/search", async (c) => {
    const parsed = searchUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    }

    try {
      const search = await updateSearchSettings(parsed.data);
      // Audit: ghi field nào đổi, KHÔNG ghi giá trị key
      log.info(
        {
          provider: search.provider,
          changedBraveKey: parsed.data.braveApiKey !== undefined,
          changedTavilyKey: parsed.data.tavilyApiKey !== undefined,
          clearedTavilyKey: parsed.data.tavilyApiKeyClearAll === true,
          changedExaKey: parsed.data.exaApiKey !== undefined,
          clearedExaKey: parsed.data.exaApiKeyClearAll === true,
          changedLinkupKey: parsed.data.linkupApiKey !== undefined,
          clearedLinkupKey: parsed.data.linkupApiKeyClearAll === true,
        },
        "Đổi cấu hình web search từ dashboard",
      );
      return c.json({ ok: true, search: getSearchSettingsForApi() });
    } catch (err) {
      // Chọn brave mà chưa có key - lỗi của người dùng, không phải lỗi server
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  })

  .patch("/fetch", async (c) => {
    const parsed = fetchUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: "Dữ liệu không hợp lệ", issues: parsed.error.issues }, 400);
    }

    const fetchSettings = await updateFetchSettings(parsed.data);
    log.info(fetchSettings, "Đổi cấu hình web fetch từ dashboard");
    return c.json({ ok: true, fetch: fetchSettings });
  });
