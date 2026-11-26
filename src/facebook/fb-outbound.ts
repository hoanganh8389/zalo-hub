// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z6 — tin nhân viên gửi ra Messenger từ Open CRM (`POST /wp/outbound` của nick Facebook).
// Cùng hợp đồng body / idempotency với Zalo. Khác: chọn E2EE hay thường theo bảng fb_threads (không tin body); P1 chỉ chữ;
// hết giờ chờ / bridge báo không rõ ⇒ `delivery: "unknown"` và LƯU câu trả lời đó vào idempotency ⇒ gửi lại cùng khoá không gửi thêm lần nữa (D017-6).
// @axis twin-agent-axis@1 seam fb-outbound
import { createHash } from "node:crypto";
import type { AccountConfig } from "../config/account-store.js";
import { beginOwnSend, recordOutboundOrigin } from "../hub-sink/outbound-origin-registry.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { fbCall, isFbAccountRunning } from "./fb-account-manager.js";
import { FbRpcError } from "./fb-rpc-process.js";
import { getFbThread } from "./fb-threads.js";

export interface FbOutboundInput {
  tenantId: number;
  account: AccountConfig;
  recipient: string;
  text: string;
  attachmentCount: number;
  threadKind: string;
  idempotencyKey: string;
  replyToId?: string;
}

export interface FbOutboundResult { status: number; body: Record<string, unknown> }

interface SendResult { messageId?: string; deliveryStatus?: string }

const SEND_TIMEOUT_MS = 30_000;

export async function sendFbOutbound(i: FbOutboundInput): Promise<FbOutboundResult> {
  if (i.threadKind === "group") return { status: 422, body: { ok: false, success: false, code: "group_unsupported_facebook", error: "group_unsupported_facebook" } };
  if (i.attachmentCount > 0) return { status: 422, body: { ok: false, success: false, code: "attachments_unsupported_facebook", error: "attachments_unsupported_facebook" } };
  if (!i.text.trim()) return { status: 400, body: { ok: false, error: "text_or_attachment_required" } };
  if (!/^\d{1,20}$/.test(i.recipient)) return { status: 400, body: { ok: false, error: "invalid_recipient" } };
  if (!isFbAccountRunning(i.account.id)) return { status: 409, body: { ok: false, error: "no_session", code: "no_session" } };

  const requestHash = createHash("sha256").update(JSON.stringify({ account_id: i.account.id, recipient: i.recipient, text: i.text, platform: "facebook_personal" })).digest("hex");
  const claim = await claimOutbound(i.tenantId, i.account.id, i.idempotencyKey, requestHash);
  if (claim.status === "conflict") return { status: 409, body: { ok: false, success: false, code: "idempotency_conflict", error: "idempotency_conflict" } };
  if (claim.status === "in_progress") return { status: 409, body: { ok: false, success: false, code: "idempotency_in_progress", error: "idempotency_in_progress" } };
  if (claim.status === "replayed") return { status: 200, body: { ...claim.response, idempotency_replayed: true } };

  const thread = await getFbThread(i.tenantId, i.account.id, i.recipient);
  const e2ee = thread?.e2ee === true && thread.chatJid !== "";
  const xong = beginOwnSend(i.account.id, i.recipient);
  let messageId = "";
  try {
    const r = e2ee
      ? await fbCall<SendResult>(i.account.id, "sendE2EEMessage", { chatJid: thread!.chatJid, text: i.text, ...(i.replyToId ? { replyToId: i.replyToId } : {}) }, SEND_TIMEOUT_MS)
      : await fbCall<SendResult>(i.account.id, "sendMessage", { threadId: BigInt(i.recipient), text: i.text, ...(i.replyToId ? { replyToId: i.replyToId } : {}) }, SEND_TIMEOUT_MS);
    messageId = String(r?.messageId ?? "");
    if (messageId) recordOutboundOrigin(i.account.id, messageId, "crm");
    const unknown = r?.deliveryStatus === "unknown" || !messageId;
    const body = { ok: true, success: true, queued: false, platform: "facebook_personal", e2ee, delivery: unknown ? "unknown" : "sent", message_id: messageId || null, message_ids: messageId ? [messageId] : [], idempotency_replayed: false, quote_applied: Boolean(i.replyToId), paused_until: null };
    await completeOutbound(claim.id, body);
    return { status: 200, body };
  } catch (err) {
    if (err instanceof FbRpcError && err.code === "TIMEOUT") {
      // D017-6: có thể đã gửi ⇒ KHÔNG cho gửi lại tự động; lưu kết quả "không rõ" vào idempotency
      const body = { ok: true, success: true, queued: false, platform: "facebook_personal", e2ee, delivery: "unknown", message_id: null, message_ids: [], idempotency_replayed: false, hint: "Chưa rõ đã gửi — mở Messenger kiểm" };
      await completeOutbound(claim.id, body);
      return { status: 200, body };
    }
    await failOutbound(claim.id);
    return { status: 502, body: { ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "send_failed" } };
  } finally {
    xong();
  }
}
