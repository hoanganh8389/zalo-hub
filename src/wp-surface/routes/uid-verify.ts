// @axis twin-agent-axis@1 seam SEAM-4
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { ThreadType } from "zca-js";
import { z } from "zod";
import { beginOwnSend, recordOutboundOrigin } from "../../hub-sink/outbound-origin-registry.js";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";
import { claimOutbound, completeOutbound, failOutbound } from "../outbound-idempotency-store.js";
import { wpRuntime } from "../runtime.js";

/**
 * PHASE-0.87 BC-11 (D-TAA-6, contract uid-verify@1.0.0, fixture `taa/uid-verify.send.json`) - `POST /wp/uid-verify/send`
 * (Hub → cell; the Hub already checked the site key, the number and the link host, and rate-limits). The number sends ONE
 * 1-1 message with the site's one-time link to the UID of its owner or of one of its staff members. Nothing comes back:
 * the person opens the link on the site while logged in, and the next bundle carries `uid_verified_at`.
 *
 * Guards on the cell (it never trusts the body to name a stranger):
 *   - `uid` + `user_hash` must be the bundle's owner (`policy.owner_uid` + principal) or one staff entry ⇒ else 403
 *     `uid_not_principal` (the route cannot message anyone else);
 *   - https link, `expires_at` in the future and ≤ 20 min ahead ⇒ else 400;
 *   - number enabled and running ⇒ else 409 `account_not_ready`;
 *   - fixed text, no LLM; the link is a bearer secret: never logged, never written to history;
 *   - sent as a system message (origin "bot"), so it never pauses the bot like a staff reply would;
 *   - same `idempotency_key` ⇒ sent once, `{ok, sent, duplicate:true}`.
 */

export const UID_VERIFY_MAX_AHEAD_MS = 20 * 60_000;

const bodySchema = z.object({
  contract: z.string().regex(/^uid-verify@1\.\d+\.\d+$/),
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  uid: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  role: z.enum(["owner", "staff"]),
  user_hash: z.string().regex(/^[a-f0-9]{64}$/i).transform((v) => v.toLowerCase()),
  link: z.string().url().max(500),
  expires_at: z.string().max(40),
  idempotency_key: z.string().min(4).max(100),
});

/** Fixed message (fixture `cell_message_text`), no model involved */
export function uidVerifyText(link: string): string {
  return `Xác minh Zalo cho tài khoản website: mở link này trong 15 phút khi đang đăng nhập đúng tài khoản của bạn: ${link}. Nếu bạn không yêu cầu, hãy bỏ qua tin này.`;
}

export const uidVerifyRoutes = new Hono<WpEnv>().post("/uid-verify/send", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân uid-verify không hợp lệ", "Gửi đúng uid-verify@1 (uid, role, user_hash, link, expires_at, idempotency_key).");
  const b = parsed.data;
  if (!b.link.startsWith("https://")) return fail(c, 400, "invalid_link", "Link xác minh phải là https", "Site tạo link https trên chính tên miền của mình.");
  const exp = Date.parse(b.expires_at);
  const now = Date.now();
  if (!Number.isFinite(exp) || exp <= now || exp - now > UID_VERIFY_MAX_AHEAD_MS) {
    return fail(c, 400, "invalid_expiry", "expires_at phải ở tương lai và không quá 20 phút", "Site đặt hạn 15 phút kể từ lúc tạo link.");
  }
  const acc = await accountOfTenant(c, b.account_id);
  if (!acc) return notFoundAccount(c);

  // Only the principals the site itself put in the bundle - compared raw, never logged
  const oa = acc.ownerAgent;
  const isOwner = b.role === "owner" && b.uid !== "" && b.uid === (acc.ownerUserId ?? "").trim() && oa?.principal?.userHash === b.user_hash;
  const isStaff = b.role === "staff" && (oa?.staff ?? []).some((s) => s.uid === b.uid && s.userHash === b.user_hash);
  if (!isOwner && !isStaff) return fail(c, 403, "uid_not_principal", "UID này không phải chủ hay nhân sự của số trong cấu hình hiện tại", "Đợi cấu hình mới tới cell (khoảng 1 phút) rồi gửi lại.");

  const api = acc.enabled ? wpRuntime().getRunningAccountApi(acc.id) : undefined;
  if (!api) return fail(c, 409, "account_not_ready", "Số đang tắt hoặc chưa đăng nhập trên cell", "Bật và đăng nhập lại số rồi gửi lại.");

  const keyId = c.get("tenant").keyId;
  const hash = createHash("sha256").update(`${b.uid}|${b.role}|${b.user_hash}|${b.link}|${b.expires_at}`).digest("hex");
  const claim = await claimOutbound(keyId, acc.id, `uv:${b.idempotency_key}`, hash);
  if (claim.status === "replayed") return c.json({ ok: true, sent: true, duplicate: true });
  if (claim.status === "in_progress") return fail(c, 409, "in_progress", "Đang gửi link này", "Thử lại sau vài giây.");
  if (claim.status === "conflict") return fail(c, 409, "idempotency_conflict", "idempotency_key đã dùng cho một link khác", "Mỗi link một khoá.");

  const done = beginOwnSend(acc.id, b.uid);
  try {
    const r = (await enqueueSend(`${acc.id}:${b.uid}`, () => api.sendMessage({ msg: uidVerifyText(b.link) }, b.uid, ThreadType.User))) as { message?: { msgId?: unknown } } | null;
    const msgId = r?.message?.msgId;
    if (msgId !== undefined && msgId !== null) recordOutboundOrigin(acc.id, String(msgId), "bot");
    await completeOutbound(claim.id, { ok: true, sent: true });
    logWp(c, "uid_verify.sent", { role: b.role }); // no uid, no hash, no link
    return c.json({ ok: true, sent: true });
  } catch (err) {
    await failOutbound(claim.id);
    logWp(c, "uid_verify.failed", { role: b.role, err: err instanceof Error ? err.name : "error" });
    return fail(c, 502, "send_failed", "Gửi tin xác minh qua Zalo thất bại", "Thử lại sau.");
  } finally {
    done();
  }
});
