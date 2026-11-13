// @axis twin-agent-axis@1 surface channel
import { Hono } from "hono";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { bizcityRelayComments } from "./fb-comment-relay.js";
import { bizcityAcceptFbMessage, type AcceptOutcome, type FbRunnerDeps } from "./channel-care-runner.js";
import { bizcityGetConnection, bizcityGetRoute, bizcityRouteIdOk, MESSENGER, SHARED_ROUTE_ID } from "./channel-store.js";
import { bizcityFbSignatureOk, bizcityTokenEquals } from "./fb-signature.js";
import { bizcityParseFbWebhook } from "./fb-webhook-parse.js";

const log = createLogger("fb-hook");

/**
 * PHASE-0.109 S109-B8 — the PUBLIC webhook of the customer-care channels. Meta calls `https://bizcity.vn/fb-hook/<route_id>` (Apache
 * ProxyPass -> this process, Q109-R2-1); no PHP, no Hub, no `/wp` auth on this path. It is a SEPARATE Hono app on its own loopback
 * port: only these routes exist here (never `/wp`, never the dashboard).
 *
 * Order is fixed and tested (T109-12): size cap -> route lookup -> HMAC on the RAW body -> parse -> per page: connection + route match.
 * A bad signature is a 403 and touches nothing (no journal, no claim, no turn). Anything Meta sends that we do not use is a 200 so Meta
 * never disables the webhook over it. The tenant comes from the page's stored connection, never from the payload (R-CID-3).
 */
// [2026-10-14 07:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B8

export const FB_HOOK_MAX_BODY = 256 * 1024;
const RATE_PER_MIN = 600; // per route; Meta batches events, one page rarely exceeds this

export type FbHookDeps = { runner?: FbRunnerDeps; accept?: typeof bizcityAcceptFbMessage; now?: () => number; /** Tests: receives (url, parsed payload, app secret) instead of POSTing */ relay?: typeof bizcityRelayComments };

type Env = { Variables: Record<string, never> };

export function makeFbHookApp(deps: FbHookDeps = {}): Hono<Env> {
  const app = new Hono<Env>();
  const accept = deps.accept ?? bizcityAcceptFbMessage;
  const now = deps.now ?? Date.now;
  const relay = deps.relay ?? bizcityRelayComments;
  const buckets = new Map<string, { minute: number; n: number }>();
  const overRate = (routeId: string): boolean => {
    const minute = Math.floor(now() / 60_000);
    const b = buckets.get(routeId);
    if (!b || b.minute !== minute) {
      buckets.set(routeId, { minute, n: 1 });
      if (buckets.size > 5000) buckets.clear(); // a flood of made-up route ids must not grow memory
      return false;
    }
    return ++b.n > RATE_PER_MIN;
  };

  /** the secret + verify token of a route: the shared app from env, a client's own app from the encrypted row */
  async function secretsOf(routeId: string): Promise<{ appSecret: string; verifyToken: string } | null> {
    if (!bizcityRouteIdOk(routeId)) return null;
    if (routeId === SHARED_ROUTE_ID) return { appSecret: env.FB_SHARED_APP_SECRET, verifyToken: env.FB_SHARED_VERIFY_TOKEN };
    const r = await bizcityGetRoute(routeId);
    return r ? { appSecret: r.appSecret, verifyToken: r.verifyToken } : null;
  }

  app.get("/fb-hook/_health", (c) => c.json({ ok: true, service: "fb-hook" }));

  // Meta's one-off handshake when the owner saves the webhook in the app
  app.get("/fb-hook/:routeId", async (c) => {
    const s = await secretsOf(c.req.param("routeId"));
    const q = c.req.query();
    if (s && q["hub.mode"] === "subscribe" && bizcityTokenEquals(s.verifyToken, q["hub.verify_token"] ?? "") && (q["hub.challenge"] ?? "") !== "") {
      return c.body(q["hub.challenge"], 200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    }
    return c.text("Forbidden", 403);
  });

  app.post("/fb-hook/:routeId", async (c) => {
    const routeId = c.req.param("routeId");
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > FB_HOOK_MAX_BODY) return c.text("Payload Too Large", 413);
    if (overRate(routeId)) return c.text("Too Many Requests", 429); // Meta retries with backoff

    const raw = Buffer.from(await c.req.arrayBuffer());
    if (raw.length > FB_HOOK_MAX_BODY) return c.text("Payload Too Large", 413);

    const s = await secretsOf(routeId);
    if (!s) {
      log.warn({ routeId: routeId.slice(0, 6) }, "Webhook tới route không có trong cell (app Meta trỏ sai route_id?)"); // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109: was silent
      return c.json({ ok: true, accepted: 0 }, 200); // unknown route: nothing to say, nothing to learn
    }
    // the signature is the FIRST thing that reads the body: wrong or missing => 403, nothing else runs
    if (!bizcityFbSignatureOk(s.appSecret, raw, c.req.header("x-hub-signature-256"))) {
      log.warn({ routeId: routeId.slice(0, 6) }, "Webhook sai chữ ký");
      return c.text("Forbidden", 403);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString("utf8"));
    } catch {
      return c.json({ ok: true, accepted: 0 }, 200);
    }
    const parsed = bizcityParseFbWebhook(payload, now());
    const outcome: Record<AcceptOutcome | "route_mismatch" | "unknown_page" | "error", number> = { accepted: 0, duplicate: 0, disabled: 0, no_tenant: 0, route_mismatch: 0, unknown_page: 0, error: 0 };
    for (const m of parsed.messages) {
      try {
        const conn = await bizcityGetConnection(MESSENGER, m.pageId);
        if (!conn) {
          outcome.unknown_page++;
          continue;
        }
        if (conn.routeId !== routeId) {
          outcome.route_mismatch++; // an app may only drive the pages bound to it
          continue;
        }
        outcome[await accept(conn, m, deps.runner)]++;
      } catch (err) {
        outcome.error++;
        log.error({ err }, "Webhook: không nhận được một tin");
      }
    }
    // [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109: every delivery leaves ONE line with what became of its messages. Before this, a message dropped for route_mismatch / unknown_page / disabled / no_tenant left no trace at all
    // (the app bound to a page differs from the app that called = silent). Ids are not secrets; no text, no psid.
    if (parsed.messages.length > 0 || Object.keys(parsed.ignored).length > 0) {
      const pages = [...new Set(parsed.messages.map((m) => m.pageId))].slice(0, 3);
      const dropped = outcome.route_mismatch + outcome.unknown_page + outcome.disabled + outcome.no_tenant + outcome.error;
      (dropped > 0 ? log.warn : log.info).call(log, { routeId: routeId.slice(0, 6), pages, messages: parsed.messages.length, outcome, ignored: parsed.ignored }, dropped > 0 ? "Webhook: có tin KHÔNG được xử lý" : "Webhook nhận tin");
    }
    // S109-L27: the cell reads messages only. Page feed events (comments) of this app go back to the site (the route's relay_url, or env FB_RELAY_URL for the shared app) so moving the
    // Callback URL to the cell never silences the comment bot. Fire-and-forget: a failed relay never delays or fails Meta's 200.
    const relayTo = routeId === SHARED_ROUTE_ID ? env.FB_RELAY_URL : ((await bizcityGetRoute(routeId))?.relayUrl ?? "");
    if (relayTo) void relay(relayTo, payload, s.appSecret).catch(() => undefined);
    // a storage fault on EVERY message => 500 so Meta retries the delivery (the idem claim makes a retry safe)
    if (outcome.error > 0 && outcome.accepted + outcome.duplicate === 0) return c.text("Server Error", 500);
    return c.json({ ok: true, accepted: outcome.accepted, duplicate: outcome.duplicate, ignored: parsed.ignored }, 200);
  });

  app.all("*", (c) => c.text("Not Found", 404));
  return app;
}
