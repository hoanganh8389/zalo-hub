// @axis twin-agent-axis@1 seam SEAM-6
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { ThreadType } from "zca-js";
import { z } from "zod";
import { appendMessage } from "../../conversation/history-store.js";
import { finishDeepJob } from "../../agent/deep-job-store.js"; // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27
import { isWebHomeAccountId } from "../../conversation/web-home-store.js";
import { deliverProactively } from "../../scheduler/proactive-send-queue.js";
import { dinhDangNeuBat } from "../../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts } from "../../zalo/send-reply-in-parts.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";
import { claimOutbound, completeOutbound, failOutbound } from "../outbound-idempotency-store.js";
import { wpRuntime } from "../runtime.js";

/**
 * PHASE-0.87 BC-10 / SEAM-6 - `POST /wp/deep-analysis/result` (Hub → cell, Bearer cell secret + X-BizCity-Key-Id, fixture
 * `taa/deep-analysis-job.json` `result_request`). The site finished ONE deep-analysis job and sends the same `answer_md`
 * it shows on TwinChat / Twin GPT (D-TAA-4); the cell delivers it to the 1-1 chat of the number's owner UID.
 *
 * - Only to "UID chủ tài khoản" (the owner who asked); no owner UID ⇒ 409, never to anyone else.
 * - `user_hash` (when sent) must equal the bundle principal - a number re-bound to someone else gets nothing.
 * - Idempotent on `job_id` (outbound idempotency store): a Hub retry after a lost response replays the first answer.
 * - `ok:false` ⇒ one short apology, never a silent drop (deep-analysis-job@1 §4).
 */

const bodySchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  job_id: z.string().regex(/^da_[A-Za-z0-9_-]{6,64}$/),
  ok: z.boolean(),
  user_hash: z.string().max(128).optional(),
  answer_md: z.string().max(40_000).default(""),
  citations: z.array(z.object({ title: z.string().max(300).default(""), url: z.string().max(2000).optional() }).passthrough()).max(30).default([]),
  timeline_url: z.string().max(2000).optional(),
});

export type DeepResultBody = z.infer<typeof bodySchema>;

const MAX_TEXT = 6_000;

/** Text the owner receives (pure): answer + up to 5 sources + the timeline link; failure ⇒ one apology line */
export function deepResultText(b: DeepResultBody): string {
  if (!b.ok || !b.answer_md.trim()) {
    return "Xin lỗi, phần phân tích sâu bạn nhờ lúc nãy chưa hoàn thành được. Bạn thử yêu cầu lại sau ít phút nhé.";
  }
  const parts = [`Kết quả phân tích sâu:\n\n${b.answer_md.trim()}`];
  const cites = b.citations.filter((c) => c.title || c.url).slice(0, 5);
  if (cites.length > 0) parts.push(`Nguồn:\n${cites.map((c) => `- ${c.title || c.url}${c.url && c.title ? ` (${c.url})` : ""}`).join("\n")}`);
  if (b.timeline_url && /^https:\/\//.test(b.timeline_url)) parts.push(`Xem đầy đủ các bước phân tích: ${b.timeline_url}`);
  const text = parts.join("\n\n");
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

export const deepAnalysisResultRoutes = new Hono<WpEnv>().post("/deep-analysis/result", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân kết quả phân tích sâu không hợp lệ", "Cần account_id, job_id (da_…), ok.");
  const b = parsed.data;
  const acc = await accountOfTenant(c, b.account_id);
  if (!acc) return notFoundAccount(c);
  const keyId = c.get("tenant").keyId;
  // [2026-10-12 12:25 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P27 — close the cell ledger row (counts only). The owner said "dừng" (Q99-10) ⇒
  // acknowledge the site once, deliver nothing. A job the cell never saw (queued before the ledger) is delivered as before.
  const before = await finishDeepJob(b.job_id, { ok: b.ok && b.answer_md.trim().length > 0, citations: b.citations.length, answerChars: b.answer_md.length });
  if (before?.status === "cancelled") {
    logWp(c, "deep_analysis.result", { ok: b.ok, via: "cancelled", chars: b.answer_md.length });
    return c.json({ ok: true, job_id: b.job_id, delivered: false, via: "cancelled" });
  }

  // The web home has no Zalo chat to deliver to: the site already recorded the SAME result in its Event Stream (D-TAA-4), which is
  // what TwinChat / Twin GPT read. The cell only checks the asker is still the web owner and acknowledges once per job.
  if (isWebHomeAccountId(acc.id)) {
    const webPrincipal = acc.ownerAgent?.enabled ? acc.ownerAgent.principal : null;
    if (b.user_hash && webPrincipal?.userHash !== b.user_hash.toLowerCase()) {
      return fail(c, 409, "owner_changed", "Chủ web đã đổi so với lúc yêu cầu", "Kết quả không được gửi cho chủ mới.");
    }
    const webClaim = await claimOutbound(keyId, acc.id, `da-result:${b.job_id}`, createHash("sha256").update(JSON.stringify(b)).digest("hex"));
    if (webClaim.status === "replayed") return c.json({ ...webClaim.response, duplicate: true });
    if (webClaim.status === "in_progress") return fail(c, 409, "in_progress", "Kết quả này đang được xử lý", "Thử lại sau.");
    if (webClaim.status === "conflict") return fail(c, 409, "idempotency_conflict", "job_id đã gửi với nội dung khác", "Một job chỉ có một kết quả.");
    const webResponse = { ok: true, job_id: b.job_id, delivered: false, via: "site" };
    await completeOutbound(webClaim.id, webResponse);
    logWp(c, "deep_analysis.result", { ok: b.ok, via: "site", chars: b.answer_md.length });
    return c.json(webResponse);
  }

  // [2026-10-12 11:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B7: a job queued from Cell Chat (ledger `via` = "<door>:cc") lands in the shared thread, not on Zalo; Cell Chat's history shows it
  if (before?.via.endsWith(":cc")) {
    const ownerForWeb = (acc.ownerUserId ?? "").trim();
    if (ownerForWeb) {
      const claimCc = await claimOutbound(keyId, acc.id, `da-result:${b.job_id}`, createHash("sha256").update(JSON.stringify(b)).digest("hex"));
      if (claimCc.status === "replayed") return c.json({ ...claimCc.response, duplicate: true });
      if (claimCc.status === "claimed") {
        await appendMessage(acc.id, ownerForWeb, { role: "assistant", content: deepResultText(b), origin: "cell_chat" }).catch(() => {});
        const responseCc = { ok: true, job_id: b.job_id, delivered: false, via: "cell_chat" };
        await completeOutbound(claimCc.id, responseCc);
        logWp(c, "deep_analysis.result", { ok: b.ok, via: "cell_chat", chars: b.answer_md.length });
        return c.json(responseCc);
      }
    }
  }
  const ownerUid = (acc.ownerUserId ?? "").trim();
  if (!ownerUid) return fail(c, 409, "no_owner_uid", "Số chưa có UID chủ tài khoản", "Điền \"UID chủ tài khoản\" trong Bot Studio.");
  const principal = acc.ownerAgent?.enabled ? acc.ownerAgent.principal : null;
  if (b.user_hash && principal?.userHash !== b.user_hash.toLowerCase()) {
    return fail(c, 409, "owner_changed", "Chủ số đã đổi so với lúc yêu cầu", "Kết quả không được gửi cho chủ mới.");
  }

  const hash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
  const claim = await claimOutbound(keyId, acc.id, `da-result:${b.job_id}`, hash);
  if (claim.status === "replayed") return c.json({ ...claim.response, duplicate: true });
  if (claim.status === "in_progress") return fail(c, 409, "in_progress", "Kết quả này đang được gửi", "Thử lại sau.");
  if (claim.status === "conflict") return fail(c, 409, "idempotency_conflict", "job_id đã gửi với nội dung khác", "Một job chỉ có một kết quả.");

  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) {
    await failOutbound(claim.id);
    return fail(c, 409, "no_session", "Số chưa đăng nhập Zalo trên cell", "Đăng nhập lại số rồi gửi lại kết quả.");
  }
  const threadKey = `${acc.id}:${ownerUid}`;
  const text = deepResultText(b);
  try {
    const r = await deliverProactively(threadKey, async () => {
      const { text: chuGui, styles } = dinhDangNeuBat(text);
      const sent = await sendScheduledReplyInParts({ api, threadKey, threadId: ownerUid, threadType: ThreadType.User }, chuGui, styles);
      if (sent.deliveredText) await appendMessage(acc.id, ownerUid, { role: "assistant", content: sent.deliveredText }).catch(() => {});
      return sent;
    });
    if (!r.deliveredText) {
      await failOutbound(claim.id);
      return fail(c, 502, "send_failed", "Gửi kết quả qua Zalo thất bại", "Hub sẽ gửi lại.");
    }
    const response = { ok: true, job_id: b.job_id, delivered: true, parts: r.sentParts };
    await completeOutbound(claim.id, response);
    logWp(c, "deep_analysis.result", { ok: b.ok, parts: r.sentParts, chars: text.length });
    return c.json(response);
  } catch (err) {
    await failOutbound(claim.id);
    return fail(c, 502, "send_failed", "Gửi kết quả qua Zalo lỗi", err instanceof Error ? err.message : String(err));
  }
});
