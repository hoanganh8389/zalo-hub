// @axis twin-agent-axis@1 seam SEAM-7
import { enqueueOutboxOnce } from "../hub-sink/outbox-store.js";
import { hubSinkEnabled, drainOutbox } from "../hub-sink/hub-sink.js";
import type { OwnerCaptureEvent } from "../hub-sink/events.js";
import { createLogger } from "../shared/logger.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { TurnRole } from "./turn-role.js";

const log = createLogger("owner-capture");

/**
 * PHASE-0.87 BC-13/BC-14 - the only write path from an axis turn into the site's knowledge (owner-capture@1,
 * twin-agent-turn@1 §5). Asynchronous through the cell outbox - never a synchronous call inside the turn.
 *
 * - `kind:"file"`: every image / file / voice of the OWNER's 1-1 batch, one request per attachment, written by the cell
 *   itself (no model decision). Idempotency `oc:<key_id>:<account_id>:<msg_id>:<i>` ⇒ a replayed batch sends nothing new.
 * - `kind:"remember"`: the owner tool `notebook_remember`.
 * Callers pass the role check (`resolveTurnRole`) first; this module never decides who is owner.
 */

export const OWNER_CAPTURE_CONTRACT = "owner-capture@1.0.0";
/** W2-10 (fixture `taa/owner-capture.staff.json`): a staff turn adds `role`; owner payloads keep the 1.0.0 bytes (no role = owner) */
export const OWNER_CAPTURE_STAFF_CONTRACT = "owner-capture@1.1.0";

/** `role` absent / owner ⇒ wave-1 payload; `staff` ⇒ 1.1.0 with `role` + that person's `user_hash` (the site files it in THEIR notebook) */
export type CaptureTarget = { tenantId: number; accountId: string; userHash: string; traceId: string; role?: TurnRole };

function contractFields(t: CaptureTarget): Pick<OwnerCaptureEvent, "contract" | "role"> {
  return t.role === "staff" ? { contract: OWNER_CAPTURE_STAFF_CONTRACT, role: "staff" } : { contract: OWNER_CAPTURE_CONTRACT };
}

type FileItem = { kind: "image" | "file" | "audio"; url: string; file_name: string; msg_id: string };

/** Attachments of a batch, in order, as owner-capture items (pure) */
export function attachmentsOf(batch: readonly ParsedMessage[]): { msgId: string; index: number; item: FileItem }[] {
  const out: { msgId: string; index: number; item: FileItem }[] = [];
  for (const m of batch) {
    if (m.isSelf) continue;
    let i = 0;
    const push = (item: FileItem) => out.push({ msgId: m.msgId, index: i++, item });
    // Sticker: ảnh tĩnh của nó nằm trong `images` sau resolveBatchStickers - không phải tài liệu của chủ
    if (!m.stickerRef) {
      for (const img of m.images) if (img.url) push({ kind: "image", url: img.url, file_name: "", msg_id: m.msgId });
    }
    if (m.documentUrl) push({ kind: "file", url: m.documentUrl, file_name: m.documentFileName ?? "", msg_id: m.msgId });
    if (m.voiceUrl) push({ kind: "audio", url: m.voiceUrl, file_name: "", msg_id: m.msgId });
  }
  return out;
}

export function captureKey(keyId: number, accountId: string, msgId: string, i: number): string {
  return `oc:${keyId}:${accountId}:${msgId}:${i}`;
}

async function write(t: CaptureTarget, ev: OwnerCaptureEvent): Promise<boolean> {
  if (!hubSinkEnabled() || t.tenantId <= 0) return false;
  try {
    const id = await enqueueOutboxOnce(t.tenantId, t.accountId, ev);
    if (id !== null) void drainOutbox();
    return id !== null;
  } catch (err) {
    log.error({ err: err instanceof Error ? err.message : String(err), kind: ev.kind }, "Không ghi được owner-capture vào outbox");
    return false;
  }
}

/** BC-13: one outbox item per attachment. Returns how many were NEWLY queued (a replay returns 0). */
export async function captureOwnerFiles(t: CaptureTarget, batch: readonly ParsedMessage[], now = new Date()): Promise<number> {
  let n = 0;
  for (const a of attachmentsOf(batch)) {
    const ok = await write(t, {
      event: "owner_capture",
      ...contractFields(t),
      idempotency_key: captureKey(t.tenantId, t.accountId, a.msgId, a.index),
      account_id: t.accountId,
      user_hash: t.userHash,
      trace_id: t.traceId,
      sent_at: now.toISOString(),
      kind: "file",
      items: [a.item],
    });
    if (ok) n++;
  }
  return n;
}

/** BC-14: `notebook_remember` - key anchored on the message that asked (+ call index) so a retried turn does not duplicate */
export async function captureOwnerRemember(
  t: CaptureTarget,
  input: { msgId: string; index: number; text: string; title?: string },
  now = new Date(),
): Promise<"queued" | "duplicate" | "unavailable"> {
  if (!hubSinkEnabled() || t.tenantId <= 0) return "unavailable";
  const ok = await write(t, {
    event: "owner_capture",
    ...contractFields(t),
    idempotency_key: `${captureKey(t.tenantId, t.accountId, input.msgId, input.index)}:r`,
    account_id: t.accountId,
    user_hash: t.userHash,
    trace_id: t.traceId,
    sent_at: now.toISOString(),
    kind: "remember",
    items: [{ kind: "text", title_hint: (input.title ?? "").slice(0, 200), text: input.text.slice(0, 8000) }],
  });
  return ok ? "queued" : "duplicate";
}

/** "dd/mm" in the bot's time zone - the day the site files the capture under */
export function captureDayLabel(now: Date, timeZone: string): string {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone, day: "2-digit", month: "2-digit" });
  return f.format(now);
}

/** Line the turn gives the model after BC-13 queued files (the agent confirms in its own words) */
export function captureNoteLine(count: number, day: string, role: TurnRole = "owner"): string {
  if (role === "staff") {
    return `Hệ thống: ${count} tệp người này vừa gửi đã được gửi đi lưu vào sổ ghi chú ngày ${day} của riêng họ. Hãy xác nhận ngắn gọn "đã lưu vào sổ ghi chú ngày ${day}" trong câu trả lời.`;
  }
  return `Hệ thống: ${count} tệp chủ tài khoản vừa gửi đã được gửi đi lưu vào sổ ghi chú ngày ${day}. Hãy xác nhận ngắn gọn "đã lưu vào sổ ghi chú ngày ${day}" trong câu trả lời.`;
}

