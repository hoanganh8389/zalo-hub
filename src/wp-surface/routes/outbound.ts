import { createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { ThreadType, type Mention } from "zca-js";
import { getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { appendMessage } from "../../conversation/history-store.js";
import { setThreadPausedUntil } from "../../conversation/thread-store.js";
import { emitHubEvent } from "../../hub-sink/hub-sink.js";
import { beginOwnSend, recordOutboundOrigin } from "../../hub-sink/outbound-origin-registry.js";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { env } from "../../config/env.js";
import { downloadFromPublicUrl } from "../../shared/safe-remote-download.js";
import { withTempFile } from "../../shared/temp-file-store.js";
import { createLogger } from "../../shared/logger.js";
import { incCounter } from "../../shared/metrics.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { claimOutbound, completeOutbound, failOutbound } from "../outbound-idempotency-store.js";
import { wpRuntime } from "../runtime.js";

/**
 * `POST /wp/outbound` (1a-1, T-9): tin NHÂN VIÊN gửi từ CRM. Parity zca:
 * cùng body, cùng lỗi, cùng idempotency. KHÔNG format/chia tin (T-9) - gửi
 * nguyên văn kể cả > 1800 ký tự. Gửi qua `enqueueSend` để giữ thứ tự với tin
 * bot trên cùng thread. Sau khi gửi:
 *   - ghi `origin=crm` cho msgId (self-echo về sẽ forward `origin=crm`),
 *   - tự pause thread (1a-7) nếu `pause_on_manual_reply` + phát `thread_state`.
 */

const log = createLogger("wp-outbound");

export type OutboundBody = {
  account_id?: string | number;
  recipient?: string;
  text?: string;
  type?: string;
  thread_kind?: string;
  attachments?: unknown;
  mentions?: unknown;
  quote?: unknown;
  idempotency_key?: string;
  purpose?: string; // [2026-10-27 11:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-U6 — "owner_files" ⇒ no manual-reply pause
  /** [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7 — "cake" khi lệnh đến từ Open CRM (ghi nguồn gốc tin = cake). Site WP không gửi trường này. */
  origin?: string;
};

type Attachment = { url: string; name: string };
const MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024;

function parseAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Attachment[] => {
    if (!item || typeof item !== "object") return [];
    const url = typeof (item as { url?: unknown }).url === "string" ? (item as { url: string }).url.trim() : "";
    if (!/^https?:\/\//i.test(url)) return [];
    const rawName = typeof (item as { name?: unknown }).name === "string" ? (item as { name: string }).name.trim() : "";
    const name = rawName.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120) || "attachment";
    return [{ url, name }];
  });
}

function parseMentions(value: unknown, text: string): Mention[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).flatMap((item): Mention[] => {
    if (!item || typeof item !== "object") return [];
    const pos = Number((item as { pos?: unknown }).pos);
    const len = Number((item as { len?: unknown }).len);
    const uid = typeof (item as { uid?: unknown }).uid === "string" ? (item as { uid: string }).uid.trim() : "";
    if (!Number.isInteger(pos) || !Number.isInteger(len) || pos < 0 || len < 1 || !uid || pos + len > text.length) return [];
    return [{ pos, len, uid }];
  });
}

type Quote = {
  uidFrom: string;
  msgId: string;
  cliMsgId: string;
  msgType: string;
  ts: string;
  content: unknown;
  ttl: number;
  propertyExt: unknown;
};

function parseQuote(value: unknown): Quote | undefined {
  if (!value || typeof value !== "object") return undefined;
  const q = value as Record<string, unknown>;
  const required = ["uidFrom", "msgId", "msgType", "ts"];
  if (required.some((k) => typeof q[k] !== "string" || !String(q[k]).trim())) return undefined;
  return {
    uidFrom: String(q.uidFrom),
    msgId: String(q.msgId),
    cliMsgId: String(q.cliMsgId ?? ""),
    msgType: String(q.msgType),
    ts: String(q.ts),
    content: q.content ?? "",
    ttl: Number.isFinite(Number(q.ttl)) ? Number(q.ttl) : 0,
    propertyExt: q.propertyExt ?? undefined,
  };
}

function trichMsgId(response: unknown): string {
  const r = response as { message?: { msgId?: unknown }; attachment?: { msgId?: unknown }[] } | null;
  const m = r?.message?.msgId ?? r?.attachment?.[0]?.msgId;
  return m === undefined || m === null ? "" : String(m);
}

/** [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7 — lõi của POST /wp/outbound, tách ra để /wp/channel/v1/commands (Open CRM) dùng CHUNG: cùng chống trùng, hàng gửi, ghi nguồn gốc, tự pause. */
export async function performOutbound(c: Context<WpEnv>, body: OutboundBody): Promise<Response> {
    const t = c.get("tenant");
    const origin = body.origin === "cake" ? "cake" : "crm";
    const accountId = String(body.account_id ?? "").trim();
    const recipient = typeof body.recipient === "string" ? body.recipient.trim() : "";
    const text = typeof body.text === "string" ? body.text : "";
    const attachments = parseAttachments(body.attachments);
    const mentions = parseMentions(body.mentions, text);
    const quote = parseQuote(body.quote);
    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim().slice(0, 191) : "";

    if (!accountId) return c.json({ ok: false, error: "invalid_account_id" }, 400);
    if (!recipient) return c.json({ ok: false, error: "recipient_required" }, 400);
    if (!idempotencyKey) return c.json({ ok: false, success: false, code: "idempotency_key_required", error: "idempotency_key_required" }, 400);
    if (!text && attachments.length === 0) return c.json({ ok: false, error: "text_or_attachment_required" }, 400);
    if (Array.isArray(body.mentions) && body.mentions.length > 0 && mentions.length === 0) return c.json({ ok: false, error: "invalid_mentions" }, 400);
    if (mentions.length > 0 && attachments.length > 0) return c.json({ ok: false, error: "mentions_with_attachments_unsupported" }, 400);

    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z6 — nhánh theo platform CỦA ACCOUNT (không tin body). Sẽ chuyển vào channel-adapter ở 017.6a.
    if (acc.platform === "facebook_personal") {
      const { sendFbOutbound } = await import("../../facebook/fb-outbound.js");
      const r = await sendFbOutbound({ tenantId: t.keyId, account: acc, recipient, text, attachmentCount: attachments.length, threadKind: String(body.thread_kind ?? "user").toLowerCase(), idempotencyKey, replyToId: quote ? String((quote as { msgId?: unknown }).msgId ?? "") || undefined : undefined });
      if (origin === "cake") for (const id of [(r.body as { message_id?: unknown }).message_id].filter(Boolean)) recordOutboundOrigin(acc.id, String(id), "cake");
      return c.json(r.body, r.status as 200);
    }
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, error: "no_session", code: "no_session" }, 409);

    const requestHash = createHash("sha256")
      .update(JSON.stringify({ account_id: acc.id, recipient, text, type: body.type ?? "text", attachments, thread_kind: body.thread_kind ?? "user", mentions, quote }))
      .digest("hex");
    const claim = await claimOutbound(t.keyId, acc.id, idempotencyKey, requestHash);
    if (claim.status === "conflict") return c.json({ ok: false, success: false, code: "idempotency_conflict", error: "idempotency_conflict" }, 409);
    if (claim.status === "in_progress") return c.json({ ok: false, success: false, code: "idempotency_in_progress", error: "idempotency_in_progress" }, 409);
    if (claim.status === "replayed") return c.json({ ...claim.response, idempotency_replayed: true });

    const kind = String(body.thread_kind ?? "user").toLowerCase() === "group" ? ThreadType.Group : ThreadType.User;
    const threadKey = `${acc.id}:${recipient}`;
    const sentIds: string[] = [];
    // PHASE-0.81 P0-6: echo tới trước khi ghi `crm` cho msgId ⇒ router đợi lần gửi này xong rồi mới
    // phân loại (không thì tin nhân viên bị forward như chủ nick gõ - `native_zalo`).
    let xongGui: (() => void) | null = beginOwnSend(acc.id, recipient);

    try {
      let sentAttachment = false;
      for (const att of attachments) {
        const file = await downloadFromPublicUrl(att.url, { maxBytes: MAX_ATTACHMENT_BYTES, timeoutMs: 60_000 });
        const r = await withTempFile(att.name || file.fileName || "attachment", file.data, (fp) =>
          enqueueSend(threadKey, () => api.sendMessage({ msg: sentAttachment ? "" : text, attachments: [fp] }, recipient, kind)),
        );
        const id = trichMsgId(r);
        if (id) sentIds.push(id);
        sentAttachment = true;
      }
      if (!sentAttachment && text) {
        const r = await enqueueSend(threadKey, () =>
          api.sendMessage(
            {
              msg: text,
              ...(mentions.length > 0 ? { mentions } : {}),
              ...(quote ? { quote: quote as never } : {}),
            },
            recipient,
            kind,
          ),
        );
        const id = trichMsgId(r);
        if (id) sentIds.push(id);
      }
      for (const id of sentIds) recordOutboundOrigin(acc.id, id, origin);
      xongGui();
      xongGui = null;
      // Tin nhân viên vào LỊCH SỬ của tenant (origin=crm): tin của chính nick không bao
      // giờ qua đường ghi passive nên nếu không ghi ở đây, bot hết pause sẽ trả lời mà không
      // biết nhân viên đã nói gì. Tin ĐÃ gửi ra Zalo - lỗi ghi không được biến thành 502.
      try {
        const noiDung = text || attachments.map((a) => `[đính kèm: ${a.name}]`).join(" ");
        await appendMessage(acc.id, recipient, {
          role: "assistant",
          content: noiDung,
          origin: "crm",
          externalId: sentIds[0],
        });
      } catch (err) {
        log.warn({ accountId: acc.id, err }, "Không ghi được tin nhân viên vào history");
      }
      incCounter("zalohub_outbound_total", { tenant: t.keyId, result: "ok" });

      // 1a-7: nhân viên đã gõ ⇒ bot im trên thread này trong MANUAL_REPLY_PAUSE_MINUTES
      const phut = getTuningForAccount(acc.id, "MANUAL_REPLY_PAUSE_MINUTES");
      // `paused_until` chỉ báo về WP khi thread THẬT SỰ được pause (thread chưa
      // từng ghi nhận ⇒ không có dòng để pause ⇒ null, không hứa suông).
      let pausedUntil: string | null = null;
      // [2026-10-27 11:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-U6 — `purpose: owner_files` = the person sent THEIR OWN files to their own chat from the web Find
      // panel (site decides the recipient): nobody "took over" the thread ⇒ the bot is not paused there
      if (acc.pauseOnManualReply && phut > 0 && body.purpose !== "owner_files") {
        const until = new Date(Date.now() + phut * 60_000).toISOString();
        const ok = await setThreadPausedUntil(acc.id, recipient, until);
        if (ok) {
          pausedUntil = until;
          await emitHubEvent(acc.id, {
            event: "thread_state",
            account_id: acc.id,
            bridge_instance_id: env.CELL_ID,
            conversation_id: recipient,
            bot_enabled: true,
            paused_until: pausedUntil,
            reason: "manual_reply",
          });
        }
      }

      const response = {
        ok: true,
        success: true,
        queued: false,
        message_id: sentIds[sentIds.length - 1] ?? null,
        message_ids: sentIds,
        idempotency_replayed: false,
        quote_applied: Boolean(quote),
        paused_until: pausedUntil,
      };
      await completeOutbound(claim.id, response);
      return c.json(response);
    } catch (err) {
      await failOutbound(claim.id);
      incCounter("zalohub_outbound_total", { tenant: t.keyId, result: "error" });
      incCounter("zalohub_zalo_errors_total", { tenant: t.keyId, op: "outbound" });
      return c.json({ ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "send_failed" }, 502);
    } finally {
      // gửi hỏng giữa chừng: phần ĐÃ gửi vẫn vọng về - ghi `crm` cho chúng rồi nhả, để echo
      // không đợi hết 30 s và không bị gán `native_zalo`
      if (xongGui) {
        for (const id of sentIds) recordOutboundOrigin(acc.id, id, origin);
        xongGui();
      }
    }
}

export const outboundRoutes = new Hono<WpEnv>()
  .post("/outbound", async (c) => performOutbound(c, ((await c.req.json().catch(() => null)) ?? {}) as OutboundBody))

  .post("/friend-request", async (c) => {
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { account_id?: string; user_id?: string; msg?: string };
    const acc = await accountOfTenant(c, String(body.account_id ?? "").trim());
    if (!acc) return notFoundAccount(c);
    const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
    if (!userId) return c.json({ ok: false, error: "user_id_required" }, 400);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, error: "no_session" }, 409);
    try {
      await api.sendFriendRequest(typeof body.msg === "string" ? body.msg.trim() : "", userId);
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "friend_request_failed" }, 502);
    }
  })

  .post("/group-invite", async (c) => {
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { account_id?: string; group_id?: string; user_id?: string };
    const acc = await accountOfTenant(c, String(body.account_id ?? "").trim());
    if (!acc) return notFoundAccount(c);
    const groupId = typeof body.group_id === "string" ? body.group_id.trim() : "";
    const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
    if (!groupId) return c.json({ ok: false, error: "group_id_required" }, 400);
    if (!userId) return c.json({ ok: false, error: "user_id_required" }, 400);
    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return c.json({ ok: false, error: "no_session" }, 409);
    try {
      const r = (await api.addUserToGroup(userId, groupId)) as { errorMembers?: string[] };
      if (r?.errorMembers?.includes(userId)) return fail(c, 502, "provider_rejected", "Zalo từ chối mời thành viên này");
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "group_invite_failed" }, 502);
    }
  });
