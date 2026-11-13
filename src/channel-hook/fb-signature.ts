// @axis twin-agent-axis@1 surface channel
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * PHASE-0.109 S109-B8 — Meta signs every webhook POST: `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(app secret, raw body)>`.
 * Verified on the RAW bytes, in constant time, BEFORE anything else reads the body (T109-12). An empty secret never verifies
 * (a route with no secret configured refuses everything instead of accepting anything).
 */
// [2026-10-14 07:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B8

export function bizcitySignFbBody(secret: string, rawBody: string | Buffer): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

export function bizcityFbSignatureOk(secret: string, rawBody: string | Buffer, header: string | null | undefined): boolean {
  if (!secret || !header) return false;
  const want = Buffer.from(bizcitySignFbBody(secret, rawBody), "utf8");
  const got = Buffer.from(header.trim(), "utf8");
  return want.length === got.length && timingSafeEqual(want, got);
}

/** constant-time compare for the GET handshake verify token */
export function bizcityTokenEquals(a: string, b: string): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}
