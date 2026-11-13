// @axis twin-agent-axis@1 surface channel
// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W5 — `channel-notify@1`: the SITE tells the cell something happened to a customer's order (paid / underpaid); the cell tells the customer on the
// channel the order came from. The site does the watching (TTCK confirms the money, WooCommerce changes the status); the cell never polls.
import { createHash } from "node:crypto";
import { z } from "zod";
import { channelThreadId } from "../agent/channel-turn.js";
import { appendMessage } from "../conversation/history-store.js";
import { ensureWebHomeAccount } from "../conversation/web-home-store.js";
import { getDb } from "../db/index.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { bizcityGetConnection, MESSENGER } from "./channel-store.js";
import { bizcitySendText } from "./fb-graph.js";
import { MESSENGER_WINDOW_MS } from "./fb-webhook-parse.js";

export const CHANNEL_NOTIFY_CONTRACT_RE = /^channel-notify@1\.\d+\.\d+$/;

export const notifySchema = z.object({
  contract: z.string().regex(CHANNEL_NOTIFY_CONTRACT_RE),
  idempotency_key: z.string().min(8).max(190),
  kind: z.enum(["order_paid", "order_underpaid"]),
  platform: z.literal(MESSENGER),
  channel_ref: z.string().regex(/^[0-9]{5,30}$/),
  platform_uid: z.string().regex(/^[0-9]{5,30}$/),
  order_id: z.number().int().min(1),
  number: z.string().max(40).default(""),
  total: z.number().min(0).max(1_000_000_000_000).default(0),
  paid: z.number().min(0).max(1_000_000_000_000).default(0),
  currency: z.string().max(8).default("VND"),
});
export type ChannelNotify = z.infer<typeof notifySchema>;

const money = (n: number, cur: string): string => (cur.toUpperCase() === "VND" ? `${Math.round(n).toLocaleString("vi-VN")}đ` : `${n} ${cur}`);

/** What the customer reads. Never promises a delivery date or accepts the order: staff decide that (R-ORD-2). */
export function bizcityNotifyText(n: Pick<ChannelNotify, "kind" | "number" | "order_id" | "total" | "paid" | "currency">): string {
  const no = n.number || String(n.order_id);
  if (n.kind === "order_underpaid") {
    return `Shop đã nhận ${money(n.paid, n.currency)} cho đơn #${no}, chưa đủ ${money(n.total, n.currency)}. Nhân viên sẽ kiểm tra và liên hệ anh/chị sớm nhé.`;
  }
  return `Shop đã nhận thanh toán đơn #${no} (${money(n.total, n.currency)}). Cảm ơn anh/chị! Nhân viên sẽ xác nhận và xử lý đơn ngay.`;
}

export type NotifyResult = { ok: boolean; status: "sent" | "duplicate" | "window_closed" | "no_thread" | "no_token" | "channel_not_found" | "in_progress" | "send_failed"; code?: string };

export type NotifyDeps = { now?: () => number; send?: typeof bizcitySendText };

/**
 * Sends one notification. Deduped by the site's idempotency key (a replayed key is answered `duplicate`, nothing is sent twice). Messenger allows a free message only
 * within 24 h of the customer's last message: outside it nothing is sent and the caller is told `window_closed` (the site then leaves a CRM note / tells staff).
 */
export async function bizcityNotifyCustomer(tenantId: number, n: ChannelNotify, deps: NotifyDeps = {}): Promise<NotifyResult> {
  const conn = await bizcityGetConnection(MESSENGER, n.channel_ref);
  if (!conn || conn.tenantId !== tenantId) return { ok: false, status: "channel_not_found" };
  if (!conn.pageToken) return { ok: false, status: "no_token" };
  const home = await ensureWebHomeAccount(tenantId);
  const hash = createHash("sha256").update(JSON.stringify({ k: n.kind, o: n.order_id, c: n.platform_uid, r: n.channel_ref })).digest("hex");
  const claim = await claimOutbound(tenantId, home.id, `notify:${n.idempotency_key}`, hash);
  if (claim.status === "replayed" || claim.status === "conflict") return { ok: true, status: "duplicate" };
  if (claim.status === "in_progress") return { ok: false, status: "in_progress" };
  const done = async (r: NotifyResult): Promise<NotifyResult> => {
    if (r.ok || r.status === "window_closed" || r.status === "no_thread") await completeOutbound(claim.id, { status: r.status });
    else await failOutbound(claim.id); // a failed send may be retried by the site with the same key
    return r;
  };
  const threadId = channelThreadId(MESSENGER, n.channel_ref, n.platform_uid);
  const row = await getDb().get<{ last_message_at: string | null }>("SELECT last_message_at FROM threads WHERE account_id = ? AND thread_id = ?", [home.id, threadId]);
  if (!row?.last_message_at) return done({ ok: false, status: "no_thread" });
  const last = Date.parse(row.last_message_at);
  if (!Number.isFinite(last) || (deps.now ?? Date.now)() - last > MESSENGER_WINDOW_MS) return done({ ok: false, status: "window_closed" });
  const text = bizcityNotifyText(n);
  const r = await (deps.send ?? bizcitySendText)(conn.pageToken, n.platform_uid, text);
  if (!r.ok) return done({ ok: false, status: r.error.kind === "window_closed" ? "window_closed" : "send_failed", code: String(r.error.code) });
  await appendMessage(home.id, threadId, { role: "assistant", content: `[đã báo ${n.kind === "order_paid" ? "đã nhận thanh toán" : "thanh toán chưa đủ"} đơn #${n.number || n.order_id}]` }).catch(() => undefined);
  return done({ ok: true, status: "sent" });
}
