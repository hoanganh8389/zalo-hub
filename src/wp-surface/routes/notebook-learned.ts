// @axis twin-agent-axis@1 seam SEAM-8
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { ThreadType } from "zca-js";
import { z } from "zod";
import { appendMessage } from "../../conversation/history-store.js";
import { deliverProactively } from "../../scheduler/proactive-send-queue.js";
import { dinhDangNeuBat } from "../../zalo/prepare-outgoing-text.js";
import { sendScheduledReplyInParts } from "../../zalo/send-reply-in-parts.js";
import { fail } from "../errors.js";
import { accountOfTenant, logWp, notFoundAccount, type WpEnv } from "../middleware.js";
import { claimOutbound, completeOutbound, failOutbound } from "../outbound-idempotency-store.js";
import { wpRuntime } from "../runtime.js";

/**
 * PHASE-0.99 S99-P46 (doc 90 §3) / SEAM-8 — `POST /wp/notebook-learned` (Hub → cell, Bearer cell secret +
 * X-BizCity-Key-Id). Site finished learning a Zalo-capture batch (`bizcity_kg_extraction_batch_done` step 3) for a
 * number whose capture carries `notify:false` (D-H7: the site must never message the thread itself) — it hands the
 * cell the FINISHED text (title/topic/summary already rendered site-side from the skeleton, same data the pack
 * `notebook_meta` carries) and the cell is the one that sends it, same boundary as `deep-analysis/result`.
 *
 * - Only to "UID chủ tài khoản" (the owner of the number); no owner UID ⇒ 409, never to anyone else, never to a group.
 * - Idempotent on `idempotency_key` (site sends `kg_source_id` for a single capture, `batch_id` for a grouped batch) -
 *   a Hub retry after a lost response replays the first text, never sends twice.
 * - `title`/`digest` are already final (site rendered them from the skeleton); this route only delivers - it never
 *   reaches back into a pack or re-queries anything.
 */

const bodySchema = z.object({
  account_id: z.union([z.string().min(1).max(64), z.number().int().min(1).transform(String)]),
  notebook_id: z.number().int().positive(),
  idempotency_key: z.string().min(1).max(64),
  title: z.string().max(200).default(""),
  digest: z.string().max(2000).default(""),
  item_count: z.number().int().min(1).max(10_000).default(1),
});

export type NotebookLearnedBody = z.infer<typeof bodySchema>;

const MAX_TEXT = 2_000;

/** Text the owner receives (pure): a short "đã học xong" line + the site-rendered digest. */
export function notebookLearnedText(b: NotebookLearnedBody): string {
  const muc = b.item_count === 1 ? "1 mục" : `${b.item_count} mục`;
  const header = `✅ Đã học xong ${muc} vừa gửi.`;
  const body = b.digest.trim();
  const text = body ? `${header}\n${body}` : header;
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

export const notebookLearnedRoutes = new Hono<WpEnv>().post("/notebook-learned", async (c) => {
  const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_param", "Thân báo học xong không hợp lệ", "Cần account_id, notebook_id, idempotency_key.");
  const b = parsed.data;
  const acc = await accountOfTenant(c, b.account_id);
  if (!acc) return notFoundAccount(c);
  const keyId = c.get("tenant").keyId;

  const ownerUid = (acc.ownerUserId ?? "").trim();
  if (!ownerUid) return fail(c, 409, "no_owner_uid", "Số chưa có UID chủ tài khoản", 'Điền "UID chủ tài khoản" trong Bot Studio.');

  const hash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
  const claim = await claimOutbound(keyId, acc.id, `nl:${b.idempotency_key}`, hash);
  if (claim.status === "replayed") return c.json({ ...claim.response, duplicate: true });
  if (claim.status === "in_progress") return fail(c, 409, "in_progress", "Tin này đang được gửi", "Thử lại sau.");
  if (claim.status === "conflict") return fail(c, 409, "idempotency_conflict", "idempotency_key đã gửi với nội dung khác", "Mỗi lượt học xong chỉ có một tin.");

  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) {
    await failOutbound(claim.id);
    return fail(c, 409, "no_session", "Số chưa đăng nhập Zalo trên cell", "Đăng nhập lại số rồi gửi lại.");
  }
  const threadKey = `${acc.id}:${ownerUid}`;
  const text = notebookLearnedText(b);
  try {
    const r = await deliverProactively(threadKey, async () => {
      const { text: chuGui, styles } = dinhDangNeuBat(text);
      const sent = await sendScheduledReplyInParts({ api, threadKey, threadId: ownerUid, threadType: ThreadType.User }, chuGui, styles);
      if (sent.deliveredText) await appendMessage(acc.id, ownerUid, { role: "assistant", content: sent.deliveredText }).catch(() => {});
      return sent;
    });
    if (!r.deliveredText) {
      await failOutbound(claim.id);
      return fail(c, 502, "send_failed", "Gửi tin học xong qua Zalo thất bại", "Hub sẽ gửi lại.");
    }
    const response = { ok: true, notebook_id: b.notebook_id, delivered: true, parts: r.sentParts };
    await completeOutbound(claim.id, response);
    logWp(c, "notebook_learned", { notebook_id: b.notebook_id, parts: r.sentParts, chars: text.length });
    return c.json(response);
  } catch (err) {
    await failOutbound(claim.id);
    return fail(c, 502, "send_failed", "Gửi tin học xong qua Zalo lỗi", err instanceof Error ? err.message : String(err));
  }
});
