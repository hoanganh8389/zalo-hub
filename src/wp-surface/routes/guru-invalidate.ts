import { Hono } from "hono";
import { z } from "zod";
import { scheduleKnowledgeSync } from "../../brain-core/knowledge/sync.js";
import { cachedGuruKeys, getGuruProfile, invalidateGuru } from "../guru-context-client.js";
import { invalidateSiteTools } from "../../brain-core/mcp/site-tools.js";
import { invalidateKnowledgeMcpCache } from "../../brain-core/knowledge/mcp-cache.js";
import { fail } from "../errors.js";
import { logWp, type WpEnv } from "../middleware.js";

const bodySchema = z.object({
  key_id: z.number().int().min(1),
  refs: z.array(z.string().regex(/^guru:\d{1,18}$/)).max(200).default([]),
  notebooks: z.array(z.number().int().min(1)).max(500).default([]),
  reason: z.string().max(64).default(""),
});

/**
 * PHASE-0.81 A6.7 - C-10 `POST /wp/guru/invalidate` (Hub → mọi cell có số của key). Bỏ cache profile 5 phút của các
 * ref đó; có notebook (hoặc `notebook_changed`/`binding_changed`) ⇒ xếp lịch kéo C-4 ngay. Mất tin cũng không sao:
 * reconcile mỗi 10 phút. `X-BizCity-Key-Id` phải bằng `key_id` của thân.
 */
export const guruInvalidateRoutes = new Hono<WpEnv>().post("/guru/invalidate", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân invalidate không hợp lệ", "Cần key_id, refs[] dạng guru:<id>, notebooks[].");
  const keyId = c.get("tenant").keyId;
  if (parsed.data.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của thân khác X-BizCity-Key-Id");
  // [2026-11-23 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K10 — the numbers that held a cached profile pull it again NOW (not at the next message), so the site's
  // "cell đã nhận" check turns green within seconds of a skill save. Fire and forget: getGuruProfile fails open and never throws.
  const again = cachedGuruKeys(keyId, parsed.data.refs);
  const invalidated = invalidateGuru(keyId, parsed.data.refs);
  for (const k of again.slice(0, 50)) void getGuruProfile(keyId, k.accountId, k.ref).catch(() => null);
  // PHASE-0.88 L1-1: thay đổi phía site ⇒ danh sách tool MCP của mọi số thuộc key này hỏi lại ở lượt sau
  invalidateSiteTools(keyId);
  // PHASE-0.91 M-1: a Guru / notebook change ⇒ cached site knowledge answers of the key are stale
  invalidateKnowledgeMcpCache(keyId);
  const keo = parsed.data.notebooks.length > 0 || ["notebook_changed", "binding_changed"].includes(parsed.data.reason);
  if (keo) scheduleKnowledgeSync(keyId, 200);
  logWp(c, "guru.invalidate", { refs: parsed.data.refs.length, notebooks: parsed.data.notebooks.length, reason: parsed.data.reason, invalidated });
  return c.json({ ok: true, invalidated, knowledge_sync: keo ? "scheduled" : "none" }, 202);
});
