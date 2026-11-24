// @axis twin-agent-axis@1 seam SEAM-1
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { runCellChatTurn } from "../../agent/cell-chat/cell-chat-turn.js"; // [2026-10-12 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B1
import { runWebTurn, webTurnEnvelopeSchema, type WebFrame, type WebTurnDeps } from "../../agent/web-turn.js";
import type { AccountConfig } from "../../config/account-store.js";
import { ensureWebHomeAccount } from "../../conversation/web-home-store.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";

/**
 * PHASE-0.87 BC-8 / SEAM-1 web - `POST /wp/twin-agent/turn` (Hub → cell only: `/wp/*` is loopback + Bearer cell secret +
 * X-BizCity-Key-Id, so R-PF-11 holds - no browser reaches the data plane). Body = `twin-agent-turn@1.2` envelope built by
 * the site's `/turn`; answer = SSE of typed frames (`event: <type>`, `data: <json>`), ending with `end`.
 *
 * The public browser path of PHASE-0.84 (prepare + single-use ticket + stream host, RT-N2…N4) sits in front of this same
 * runner once NV-3/NV-4 are decided; it adds transport, not behaviour.
 */
export function makeTwinAgentTurnRoutes(deps: WebTurnDeps = {}) {
  return new Hono<WpEnv>().post("/twin-agent/turn", async (c) => {
    const parsed = webTurnEnvelopeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(c, 400, "invalid_envelope", "Envelope twin-agent-turn@1 không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    }
    const env = parsed.data;
    const keyId = c.get("tenant").keyId;
    if (env.tenant.key_id !== keyId) return fail(c, 403, "tenant_mismatch", "key_id của envelope khác khoá đang gọi", "Site chỉ được gửi lượt của chính key mình.");
    // PHASE-0.90: a named number answers as before; otherwise the tenant's web home (a site with no Zalo number). An
    // envelope with neither a number nor a web contact has nobody to answer as ⇒ 400.
    let acc: AccountConfig | null;
    if (env.account_id) {
      acc = await accountOfTenant(c, env.account_id);
      if (!acc) return notFoundAccount(c);
    } else if (env.contact) {
      acc = await ensureWebHomeAccount(keyId);
    } else {
      return fail(c, 400, "invalid_envelope", "Envelope thiếu account_id và contact", "Gửi account_id của số, hoặc contact {platform, channel_ref, platform_uid} của kênh web.");
    }

    const abort = new AbortController();
    return streamSSE(c, async (sse) => {
      sse.onAbort(() => abort.abort());
      // Frames are emitted synchronously by the runner; writes are chained so order holds and the stream closes only
      // after the last one (`end`) is flushed.
      let chain: Promise<void> = Promise.resolve();
      const send = (f: WebFrame) => {
        const { type, ...data } = f;
        chain = chain.then(() => sse.writeSSE({ event: type, data: JSON.stringify(data) })).catch(() => abort.abort());
      };
      // PHASE-0.105 S105-B1: `mirror:"zalo_owner"` ⇒ Cell Chat (the owner's Zalo 1-1 turn typed in TwinChat); everything else is the web turn as before
      const out = await (env.mirror === "zalo_owner" ? runCellChatTurn : runWebTurn)(env, acc, send, { ...deps, abortSignal: abort.signal });
      await chain;
      logWp(c, "twin_agent.turn", { surface: env.surface, role: out.axis.role, modes: out.axis.modes.length, packs: out.axis.packsRead.length, ok: out.ok });
    });
  });
}

export const twinAgentTurnRoutes = makeTwinAgentTurnRoutes();
