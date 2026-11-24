// @axis twin-agent-axis@1 seam SEAM-5
import { Hono } from "hono";
import { z } from "zod";
import { schedulePackSync } from "../../brain-core/packs/sync.js";
import { bizcityNoteClientSync } from "../../brain-core/packs/client-sync-log.js";
import { invalidateSiteTools } from "../../brain-core/mcp/site-tools.js";
import { isPackKind, markPacksStale, type PackKind } from "../../brain-core/packs/store.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

const bodySchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  kinds: z.array(z.string().max(40)).max(20).default([]),
  reason: z.string().max(64).default(""),
});

/**
 * PHASE-0.87 BC-3 / SEAM-5 - `POST /wp/packs/invalidate {account_id, kinds[], reason}` (Hub → cell, Bearer cell secret +
 * X-BizCity-Key-Id, fixture `taa/packs.invalidate.json` `cell_request`). No data in the notice: the cell marks the kinds
 * stale and schedules a pull. Unknown kinds (later waves) are ignored, not an error. Missing a notice is harmless:
 * reconcile every 10 min.
 */
export const packsInvalidateRoutes = new Hono<WpEnv>().post("/packs/invalidate", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân invalidate không hợp lệ", "Cần account_id, kinds[].");
  const acc = await accountOfTenant(c, parsed.data.account_id);
  if (!acc) return notFoundAccount(c);
  const keyId = c.get("tenant").keyId;
  const kinds = parsed.data.kinds.filter(isPackKind) as PackKind[];
  const ignored = parsed.data.kinds.filter((k) => !isPackKind(k));
  const marked = await markPacksStale(keyId, acc.id, kinds);
  // PHASE-0.88 L1-1: cùng tin báo đổi ⇒ danh sách tool MCP của số này (mọi principal) hỏi lại ở lượt sau
  invalidateSiteTools(keyId, acc.id);
  schedulePackSync(keyId, acc.id, 200);
  // [2026-10-07 11:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B4 — site báo đổi ⇒ một dòng nhật ký đồng bộ (trang Client & MCP, chip "Cần xem" tới khi kéo ok)
  bizcityNoteClientSync(keyId, acc.id, { kind: "invalidate", ok: true, detail: { kinds, ignored, reason: parsed.data.reason, marked } });
  logWp(c, "packs.invalidate", { kinds: kinds.length, ignored: ignored.length, reason: parsed.data.reason, marked });
  return c.json({ ok: true, account_id: acc.id, kinds, ignored, marked, sync: "scheduled" }, 202);
});
