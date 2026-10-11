import { Hono } from "hono";
import { z } from "zod";
import { audit } from "../../tenant/audit-log.js";
import { runTestTurn, silenceText, TestTurnBusyError, TestTurnFailedError } from "../../zalo/test-turn.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";

/**
 * [2026-09-27 Claude Opus 5.5] PHASE-0.80 doc 26 OB-7 — POST /wp/brain/test-turn (qua Hub `brain/test-turn`).
 *
 * Body `{text, conversation_id?, thread_kind?, sender_name?}`; account lấy từ `?accountId=` (Hub relay gỡ
 * `account_id` khỏi body và gắn lên query) hoặc `account_id` trong body/query. Trả câu trả lời thử + vì sao
 * khách thật lúc này có/không nhận trả lời. Không trả persona/system prompt (T-8). Không ghi gì (xem test-turn.ts).
 */
const body = z.object({
  account_id: z.union([z.string(), z.number()]).optional(),
  text: z.string().trim().min(1).max(4000),
  conversation_id: z.string().min(1).max(128).optional(),
  thread_kind: z.enum(["user", "group"]).optional(),
  sender_name: z.string().max(80).optional(),
  // PHASE-0.87: giả lập vai (chỉ admin site - Bot Studio); cell không nới quyền: mode = giao với mode thật của chủ
  as_role: z.enum(["owner", "staff", "customer"]).optional(),
  // W2: nhân sự nào (user_hash trong owner_agent.staff[] của số); hash lạ ⇒ lượt khách
  as_user_hash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  as_modes: z.array(z.string().max(40)).max(10).optional(),
});

export function makeBrainTestTurnRoutes(deps: Parameters<typeof runTestTurn>[1] = {}): Hono<WpEnv> {
  return new Hono<WpEnv>().post("/brain/test-turn", async (c) => {
    const t = c.get("tenant");
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(c, 400, "invalid_param", "cần text (1–4000 ký tự)");
    const accountId = String(c.req.query("accountId") ?? c.req.query("account_id") ?? parsed.data.account_id ?? "");
    if (!accountId) return fail(c, 400, "invalid_param", "cần account_id");
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    try {
      const r = await runTestTurn(
        {
          account: acc,
          text: parsed.data.text,
          threadId: parsed.data.conversation_id,
          threadKind: parsed.data.thread_kind,
          senderName: parsed.data.sender_name,
          accountRunning: wpRuntime().isAccountRunning(acc.id),
          asRole: parsed.data.as_role,
          asModes: parsed.data.as_modes,
          asUserHash: parsed.data.as_user_hash,
        },
        deps,
      );
      await audit({ tenantId: t.keyId, accountId: acc.id, action: "brain.test_turn", detail: { tokens: r.meta.total_tokens, simulated: r.meta.simulated_tools.map((s) => s.name), would_reply: r.would_reply }, requestId: t.requestId });
      return c.json({
        ok: true,
        ...r,
        engine: "zalo_hub",
        silence: r.silence_reasons.map((code) => ({ code, message: silenceText(code) })),
      });
    } catch (err) {
      if (err instanceof TestTurnBusyError) return fail(c, 409, "test_turn_busy", "Đang có một lượt chạy thử khác, thử lại sau vài giây.");
      if (err instanceof TestTurnFailedError) return fail(c, err.code === "test_turn_timeout" ? 504 : 502, err.code, err.reason);
      throw err;
    }
  });
}

export const brainTestTurnRoutes = makeBrainTestTurnRoutes();
