// @axis twin-agent-axis@1 surface channel
import { createHmac } from "node:crypto";
import { createLogger } from "../shared/logger.js";

const log = createLogger("fb-relay");

/**
 * PHASE-0.109 S109-L27 (owner: "đưa thẳng định tuyến về cell") — when Meta's callback of an app points at the cell, the cell gets EVERYTHING Meta sends to that app: messages (it answers
 * them) and Page feed events (comments, reactions) it does not read yet. Dropping the feed events would silence the comment bot of every page on that app, so the cell hands them back:
 *
 *   - ONLY the `changes` of each entry (never `messaging`), so the receiver can never answer a message a second time and a relay can never loop back into the cell;
 *   - the body is re-built and re-signed with the SAME app secret the cell just verified with (a receiver checks X-Hub-Signature-256 exactly as for Meta);
 *   - target: the route's own `relay_url` (the site's ?fbhook=1, sent by the site in channel-config) or, for the shared BizCity app, env FB_RELAY_URL (the hub's central door).
 * Fire-and-forget with a short timeout: a relay that fails is logged and never delays or fails Meta's 200.
 */
// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-L27

export type RelayFetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

let relayFetch: RelayFetch = (url, init) => fetch(url, init).then((r) => ({ ok: r.ok, status: r.status }));
/** Tests */
export const bizcitySetRelayFetch = (f: RelayFetch | null): void => {
  relayFetch = f ?? ((url, init) => fetch(url, init).then((r) => ({ ok: r.ok, status: r.status })));
};

type Entry = { id?: unknown; time?: unknown; changes?: unknown };

/** The relay body (feed events only) + its Meta-style signature, or null when the payload carries nothing to relay */
export function bizcityBuildCommentRelay(payload: unknown, appSecret: string): { body: string; signature: string } | null {
  if (!payload || typeof payload !== "object" || !appSecret) return null;
  const p = payload as { object?: unknown; entry?: unknown };
  if (p.object !== "page" || !Array.isArray(p.entry)) return null;
  const entries = (p.entry as Entry[])
    .filter((e) => e && typeof e === "object" && Array.isArray(e.changes) && e.changes.length > 0 && typeof e.id === "string")
    .map((e) => ({ id: e.id as string, time: e.time, changes: e.changes as unknown[] }));
  if (entries.length === 0) return null;
  const body = JSON.stringify({ object: "page", entry: entries });
  return { body, signature: `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}` };
}

/** The https URL a relay may go to ('' = none). Plain http and private hosts are refused: the relay must never become a way to probe the cell's own network. */
export function bizcityRelayUrlOk(url: string): boolean {
  if (!url) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h === "::1" || h.startsWith("[")) return false;
  return true;
}

/** Hand the feed events of a verified delivery back to the site. Never throws, never awaits Meta's answer on it. */
export async function bizcityRelayComments(url: string, payload: unknown, appSecret: string, timeoutMs = 4000): Promise<"relayed" | "nothing" | "refused" | "failed"> {
  const built = bizcityBuildCommentRelay(payload, appSecret);
  if (!built) return "nothing";
  if (!bizcityRelayUrlOk(url)) {
    log.warn({ host: safeHost(url) }, "Relay bình luận bị từ chối: URL không hợp lệ (cần https, không phải mạng nội bộ)");
    return "refused";
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await relayFetch(url, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": built.signature, "x-bizcity-relay": "cell" }, body: built.body, signal: ctl.signal });
    if (!r.ok) {
      log.warn({ host: safeHost(url), status: r.status }, "Relay bình luận: site trả lỗi");
      return "failed";
    }
    return "relayed";
  } catch (err) {
    log.warn({ host: safeHost(url), err: err instanceof Error ? err.message : String(err) }, "Relay bình luận không tới được site");
    return "failed";
  } finally {
    clearTimeout(timer);
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
