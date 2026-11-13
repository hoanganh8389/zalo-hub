// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 10:56 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B2/B3 — đường DUY NHẤT cell gửi thay chủ sang một cuộc trò chuyện khác.
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { env } from "../config/env.js";
import { getTuningForAccount, botTimeZone } from "../config/runtime-tuning-settings.js";
import { appendMessage } from "../conversation/history-store.js";
import { findThreadStatus } from "../conversation/thread-store.js";
import { emitHubEvent, isHubAccount } from "../hub-sink/hub-sink.js";
import { beginOwnSend, recordOutboundOrigin } from "../hub-sink/outbound-origin-registry.js";
import { refundProactiveSlot, reserveProactiveSlot, recordProactiveSend } from "../scheduler/proactive-send-guard.js";
import { addProactiveSendCount, refundProactiveSlot as refundCounterRow, tryReserveProactiveSlot } from "../scheduler/proactive-send-counter-store.js";
import { deliverProactively } from "../scheduler/proactive-send-queue.js";
import { createLogger } from "../shared/logger.js";
import { todayKey } from "../shared/zone-time.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { isAccountRunning } from "../zalo/account-manager.js";
import { dinhDangNeuBat } from "../zalo/prepare-outgoing-text.js";
import { sendReplyInParts, type ReplyResult, type ReplyTarget } from "../zalo/send-reply-in-parts.js";
import { withNamedTempFile, withNamedTempFiles } from "../shared/temp-file-store.js";
import { guiFileKemCaption, guiNhieuFileKemCaption } from "../agent/tools/send-attachment-with-caption.js";
import { ghiChuDaGuiFile } from "../agent/tools/sent-by-tool-note.js";
import { hasInboundFrom } from "./outreach-store.js";

const log = createLogger("outreach");

/** Hàng bộ đếm trần THEO SỐ (D120-5) - dùng lại bảng proactive_send_counters, thread_id giả không trùng UID Zalo nào */
export const ACCOUNT_OUTREACH_COUNTER = "*outreach";
/** [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 D146-04 — đếm RIÊNG thông báo nhóm hàng loạt, không ăn trần gửi thay chủ ở trên */
export const ACCOUNT_BROADCAST_COUNTER = "*broadcast";

export type DeliverBlock = "account_not_running" | "unknown_thread" | "cold_recipient" | "thread_cap" | "account_cap" | "send_failed";

export type DeliverResult =
  | { ok: true; deliveredText: string; sentParts: number }
  | { ok: false; block: DeliverBlock; reason: string };

/** Phần gửi thật tách ra để test tiêm vào (không gọi Zalo) */
export type DeliverDeps = {
  isRunning: (accountId: string) => boolean;
  send: (target: ReplyTarget, text: string) => Promise<ReplyResult>;
  /** SW2: gửi MỘT file kèm caption (= nội dung tin). Ném khi Zalo từ chối. */
  sendFile: (target: ReplyTarget, fileName: string, data: Buffer, caption: string) => Promise<void>;
  /** [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B5 — NHIỀU file trong một tin (thông báo nhóm). Tuỳ chọn: test cũ không cần biết tới đường nhiều tệp. */
  sendFiles?: (target: ReplyTarget, files: { fileName: string; data: Buffer }[], caption: string) => Promise<void>;
};

const realDeps: DeliverDeps = {
  isRunning: isAccountRunning,
  send: (target, text) => {
    const { text: chu, styles } = dinhDangNeuBat(text);
    return sendReplyInParts(target, chu, styles);
  },
  sendFile: (target, fileName, data, caption) =>
    withNamedTempFile(fileName, data, (fp) => guiFileKemCaption(target.api, target.threadKey, target.threadId, target.threadType, fp, caption)),
  sendFiles: (target, files, caption) =>
    withNamedTempFiles(files, (fps) => guiNhieuFileKemCaption(target.api, target.threadKey, target.threadId, target.threadType, fps, caption)),
};

const REASON: Record<DeliverBlock, string> = {
  account_not_running: "Số Zalo đang không chạy (chưa đăng nhập hoặc bị dừng).",
  unknown_thread: "Cuộc trò chuyện này chưa từng có trên số - không gửi được.",
  cold_recipient: "Người/nhóm này CHƯA TỪNG nhắn với số - không gửi tin lạnh.",
  thread_cap: "Đã chạm trần tin chủ động hôm nay cho cuộc trò chuyện này.",
  account_cap: "Đã chạm trần tin gửi thay mỗi ngày của số.",
  send_failed: "Zalo không nhận tin (gửi hỏng).",
};

/**
 * Thứ tự cố định, mỗi bước chặn là trả lý do (không ném):
 *   1. số đang chạy · 2. cuộc trò chuyện đã có · 3. ĐÃ TỪNG NHẮN (D120-16 - lớp CUỐI, tool đã lọc trước nhưng không tin tool)
 *   4. giành suất trần theo cuộc trò chuyện · 5. giành suất trần theo SỐ (hỏng ⇒ hoàn suất bước 4)
 *   6. xếp hàng giãn cách TOÀN CỤC rồi mới vào khoá thread (`deliverProactively`) · 7. gửi · 8. ghi history của thread ĐÍCH
 * Không gửi được chữ nào ⇒ hoàn cả hai suất. Gửi được một phần ⇒ không hoàn, không gửi lại (người nhận đã thấy chữ).
 * `bot_enabled` của thread đích KHÔNG chặn (Q120-2): đó là "bot có tự trả lời không", còn tin này chính chủ đã duyệt.
 * `now` bắt buộc - một lần gửi = một mốc (bài học nửa đêm ở proactive-send-guard).
 */
export async function deliverToThread(
  p: {
    accountId: string;
    api: API;
    threadId: string;
    threadType: 0 | 1;
    text: string;
    traceRef: string;
    now: Date;
    /** false = tin báo NỘI BỘ về chính chủ (vd "anh Tuấn vừa nhắn tới") - không tính vào trần gửi thay của số */
    countAccountCap?: boolean;
    /** SW2: gửi kèm file (caption = text). Một file = một tin. */
    file?: { fileName: string; data: Buffer };
    /**
     * [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B5 — NHIỀU file trong một tin
     * (thông báo nhóm hàng loạt, ≤ 5 theo mặc định D146-08). Có `files` thì BỎ QUA `file` đơn.
     */
    files?: { fileName: string; data: Buffer }[];
    /**
     * [2026-10-28 02:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 D146-00/D146-06 — "outreach" (mặc định,
     * tương thích ngược) = gửi thay chủ TRONG CHAT, đòi người/nhóm ĐÃ TỪNG NHẮN (D120-16). "broadcast" =
     * thông báo nhóm hàng loạt: người nhận đến từ hội thoại CRM đã có sẵn ở Inbox (D146-06) nên BỎ kiểm
     * "đã từng nhắn" (chủ chốt "bỏ chặn, chủ số tự chịu", không phải lỗ hổng) và đếm hạn mức RIÊNG
     * (ACCOUNT_BROADCAST_COUNTER/BROADCAST_MAX_PER_DAY), không ăn trần outreach.
     */
    purpose?: "outreach" | "broadcast";
  },
  deps: DeliverDeps = realDeps,
): Promise<DeliverResult> {
  const fail = (block: DeliverBlock): DeliverResult => {
    log.warn({ accountId: p.accountId, block, purpose: p.purpose ?? "outreach", traceRef: p.traceRef }, "Gửi thay bị chặn");
    return { ok: false, block, reason: REASON[block] };
  };
  const broadcast = p.purpose === "broadcast";
  if (!deps.isRunning(p.accountId)) return fail("account_not_running");
  if (!(await findThreadStatus(p.accountId, p.threadId))) return fail("unknown_thread");
  if (!broadcast && !(await hasInboundFrom(p.accountId, p.threadId))) return fail("cold_recipient");

  const tz = botTimeZone();
  const slot = await reserveProactiveSlot(p.accountId, p.threadId, tz, p.now);
  if (!slot.ok) return fail("thread_cap");
  const dayKey = todayKey(tz, p.now);
  const demTranSo = p.countAccountCap !== false;
  const counterRow = broadcast ? ACCOUNT_BROADCAST_COUNTER : ACCOUNT_OUTREACH_COUNTER;
  const maxAcc = getTuningForAccount(p.accountId, broadcast ? "BROADCAST_MAX_PER_DAY" : "OUTREACH_MAX_PER_DAY");
  if (demTranSo && !(await tryReserveProactiveSlot(p.accountId, counterRow, dayKey, maxAcc))) {
    await refundProactiveSlot(p.accountId, p.threadId, tz, p.now);
    return fail("account_cap");
  }

  const target: ReplyTarget = {
    api: p.api,
    threadKey: `${p.accountId}:${p.threadId}`,
    threadId: p.threadId,
    threadType: p.threadType === 1 ? ThreadType.Group : ThreadType.User,
  };
  let reply: ReplyResult;
  try {
    reply = await deliverProactively(target.threadKey, async () => {
      const xong = beginOwnSend(p.accountId, p.threadId);
      try {
        if (p.files && p.files.length > 0) {
          const nhieuTep = p.files;
          if (!deps.sendFiles) throw new Error("DeliverDeps.sendFiles chưa được tiêm (đường nhiều tệp)");
          await deps.sendFiles(target, nhieuTep, p.text);
          const note = ghiChuDaGuiFile(nhieuTep.map((f) => f.fileName).join(", "), p.text);
          return { deliveredText: note, sentParts: 1, sentMsgIds: [], parts: [{ text: note }] } as ReplyResult;
        }
        if (p.file) {
          const f = p.file;
          await deps.sendFile(target, f.fileName, f.data, p.text);
          const note = ghiChuDaGuiFile(f.fileName, p.text);
          return { deliveredText: note, sentParts: 1, sentMsgIds: [], parts: [{ text: note }] } as ReplyResult;
        }
        const r = await deps.send(target, p.text);
        for (const part of r.parts) if (part.msgId) recordOutboundOrigin(p.accountId, part.msgId, "bot");
        return r;
      } finally {
        xong();
      }
    });
  } catch (err) {
    reply = { deliveredText: "", sentParts: 0, error: err, sentMsgIds: [], parts: [] };
  }

  if (!reply.deliveredText) {
    await refundProactiveSlot(p.accountId, p.threadId, tz, p.now);
    if (demTranSo) await refundCounterRow(p.accountId, counterRow, dayKey);
    log.warn({ accountId: p.accountId, purpose: p.purpose ?? "outreach", traceRef: p.traceRef, err: reply.error }, "Gửi thay hỏng - đã hoàn suất");
    return { ok: false, block: "send_failed", reason: REASON.send_failed };
  }

  // Tin đã ra Zalo: mọi bước sau chỉ ghi sổ, hỏng cũng KHÔNG được biến "đã gửi" thành "chưa gửi"
  try {
    if (reply.sentParts > 1) {
      await recordProactiveSend(p.accountId, p.threadId, tz, reply.sentParts - 1, p.now);
      if (demTranSo) await addProactiveSendCount(p.accountId, counterRow, dayKey, reply.sentParts - 1, "");
    }
    await appendMessage(p.accountId, p.threadId, { role: "assistant", content: reply.deliveredText });
    if (isHubAccount(p.accountId)) {
      const keyId = tenantIdOf(p.accountId);
      for (const [i, part] of reply.parts.entries()) {
        await emitHubEvent(p.accountId, {
          event: "bot_reply",
          account_id: p.accountId,
          bridge_instance_id: env.CELL_ID,
          conversation_id: p.threadId,
          thread_kind: p.threadType === 1 ? "group" : "user",
          message_id: part.msgId ?? `zh-${p.accountId}-${p.traceRef}-${i + 1}`,
          text: part.text,
          part: i + 1,
          parts: reply.parts.length,
          attachments: [],
          trace_ref: p.traceRef,
          idempotency_key: `zh:${keyId}:${p.accountId}:${p.traceRef}:${i + 1}`,
          sent_at: p.now.toISOString(),
          reply_kind: "agent",
        });
      }
    }
  } catch (err) {
    log.error({ err, accountId: p.accountId, traceRef: p.traceRef }, "Gửi thay xong nhưng ghi sổ lỗi");
  }
  return { ok: true, deliveredText: reply.deliveredText, sentParts: reply.sentParts };
}
