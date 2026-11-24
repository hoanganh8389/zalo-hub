/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b (doc 56 §1, doc 50 ④) — `/api/agent-config` of the cell dashboard (admin only).
//
//   GET  /                    agent-config@1 of the cell (no number) + one per number: purposes · tools off · memory · limits, origin and locks of each value
//   GET  /?account=<id>       one number only
//   PUT  /  { layer: cell|identity, key, value|null, account? }   one limit in one layer (null = remove the override); tenant layer ⇒ 409 locked
// The matrix page (S127-U4) reads this; the existing Tuning page already edits the same `tuning_<KEY>` rows.
import { Hono } from "hono";
import { z } from "zod";
import { getAccount, listAccounts } from "../../config/account-store.js";
import { resolveAgentConfig, saveAgentConfigLayer } from "../../config/agent-config.js";

const putSchema = z
  .object({
    layer: z.enum(["cell", "tenant", "identity"]),
    key: z.string().regex(/^[A-Za-z_]{2,40}$/),
    value: z.number().int().nullable(),
    account: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  })
  .strict();

export const agentConfigRoutes = new Hono()
  .get("/", async (c) => {
    const one = c.req.query("account");
    if (one !== undefined) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(one)) return c.json({ error: "account không hợp lệ" }, 400);
      const a = await getAccount(one);
      if (!a) return c.json({ error: "Không có số này" }, 404);
      return c.json({ cell: resolveAgentConfig(0, null), numbers: [resolveAgentConfig(a.tenantId, a.id, a.disabledTools)] });
    }
    const all = await listAccounts();
    return c.json({ cell: resolveAgentConfig(0, null), numbers: all.slice(0, 200).map((a) => resolveAgentConfig(a.tenantId, a.id, a.disabledTools)) });
  })
  .put("/", async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      raw = null;
    }
    const p = putSchema.safeParse(raw);
    if (!p.success) return c.json({ error: "Cần layer (cell|identity), key, value (số nguyên hoặc null)" }, 400);
    let who: { accountId: string; tenantId: number } | null = null;
    if (p.data.layer === "identity") {
      const a = p.data.account ? await getAccount(p.data.account) : null;
      if (!a) return c.json({ error: "Không có số này", code: "account_missing" }, 404);
      who = { accountId: a.id, tenantId: a.tenantId };
    }
    const r = await saveAgentConfigLayer(p.data.layer, p.data.key, p.data.value, who);
    if (!r.ok) return c.json({ error: r.code === "locked" ? "Ô này bị khoá (tầng tenant đến từ gói Hub, hoặc giới hạn cố định theo luật)" : r.code === "out_of_range" ? "Giá trị ngoài khoảng cho phép" : r.code === "unknown_key" ? "Không có tham số này" : "Thiếu số", code: r.code, key: r.key }, r.code === "locked" ? 409 : 400);
    return c.json({ ok: true, key: p.data.key, value: r.value, config: who ? resolveAgentConfig(who.tenantId, who.accountId) : resolveAgentConfig(0, null) });
  });
