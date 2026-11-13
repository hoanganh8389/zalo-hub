import { appendMessage } from "../conversation/history-store.js";
import { appendSentMsgId } from "../conversation/message-recall-store.js";
import { createLogger } from "../shared/logger.js";
import { dinhDangNeuBat, lamSachTheoCauHinh } from "./prepare-outgoing-text.js";
import { notifyTechnicalError, sendReplyInParts, type MentionTarget, type ReplyTarget } from "./send-reply-in-parts.js";
import { waitForCliMsgId } from "./self-echo-registry.js";
import { ThreadType } from "zca-js";
import { env } from "../config/env.js";
import { botReplyIdempotencyKey } from "../hub-sink/events.js";
import { emitHubEvent, isHubAccount } from "../hub-sink/hub-sink.js";
import { beginOwnSend, recordOutboundOrigin } from "../hub-sink/outbound-origin-registry.js";
import { currentTurnLogContext } from "../shared/turn-log-context.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";
import { recordReplyActivity } from "../brain-core/activity/record-activity.js";

/**
 * Giao câu trả lời của agent xuống Zalo cho lượt chat THƯỜNG: làm sạch -> gửi
 * -> ghi history.
 *
 * Tách khỏi `message-turn-processor.ts` vì đó là phần ĐIỀU PHỐI cả lượt (mở
 * lượt, lưu ảnh, chốt usage, lưu trace, nhánh lỗi) - còn đây là một việc gọn:
 * biến chữ của model thành tin trên Zalo. File kia đã vượt ngưỡng 200 dòng khi
 * lớp làm sạch nối vào.
 *
 * KHÔNG dùng chung với scheduler: lượt theo lịch có luật `[SILENT]` riêng phải
 * chạy TRƯỚC bước làm sạch, và job hỏng thì im chứ không nhắn câu lỗi.
 */

const log = createLogger("message-turn");

export type KetQuaGiao = {
  /** Chữ THẬT SỰ đã tới Zalo - rỗng khi bị chặn hoặc không gửi được gì */
  daGui: string;
  /** Bị chặn vì rò system prompt, hoặc gửi hỏng giữa chừng */
  hong: boolean;
  /** PHASE-0.81 DL-17: số phần (tin Zalo) đã gửi trong lần gọi này - caller gửi nhiều lần cộng dồn làm `partOffset` */
  soPhan?: number;
};

export async function deliverChatReply(
  target: ReplyTarget,
  accountId: string,
  threadId: string,
  text: string,
  mentionTarget?: MentionTarget,
  // [2026-09-27 Claude Sonnet 5] PHASE-0.80 doc 28 T-2 - "agent" (model thật viết) hay một trong hai câu dự
  // phòng agent-loop tự viết khi hỏng (`AgentReplyKind`). Mặc định "agent" cho caller khác (vd lệnh thủ
  // công) không truyền - im lặng coi là câu thật, KHÔNG đoán ngược thành lỗi khi không rõ.
  replyKind: "agent" | "fallback_router_empty" | "fallback_step_limit" = "agent",
  /**
   * PHASE-0.81 DL-17 (R-BC-6): gọi nhiều lần cho CÙNG một lượt (gửi từng đoạn khi stream) ⇒ số phần đã gửi ở các lần
   * trước, để `part` và `idempotency_key` của `bot_reply` không trùng (WP dedupe theo khoá này sẽ bỏ mất phần sau).
   */
  opts: { partOffset?: number } = {},
): Promise<KetQuaGiao> {
  const offset = Math.max(0, opts.partOffset ?? 0);
  // Lớp làm sạch CUỐI trước khi chữ ra Zalo. Hai đường khác nhau ở chỗ dấu
  // markdown bị XÓA hay được DỊCH thành định dạng thật của Zalo; lá chắn rò
  // system prompt và luật `[SILENT]` thì cả hai đều có.
  const sach = lamSachTheoCauHinh(text);

  if (sach.chan) {
    // Câu trả lời rò system prompt. Cắt bớt rồi gửi phần còn lại là gửi nửa
    // vời - không ai biết phần nào còn rò. Chặn hẳn, báo lỗi kỹ thuật.
    // 200 ký tự đầu để chẩn đoán, KHÔNG đổ nguyên prompt vào file log.
    log.error({ dauText: text.slice(0, 200) }, "Chặn câu trả lời rò system prompt - không gửi");
    await notifyTechnicalError(target);
    return { daGui: "", hong: true };
  }

  if (sach.daSua.length > 0) {
    // Sửa chữ của model rồi im lặng là tự bịt mắt mình lúc chẩn đoán
    log.warn({ daSua: sach.daSua }, "Đã làm sạch câu trả lời trước khi gửi");
  }

  // Dịch markdown thành `Style` của Zalo. Chữ TRẦN sau bước này mới là chữ
  // người dùng thấy, nên nó cũng là chữ ghi vào history bên dưới.
  const { text: chuGui, styles } = dinhDangNeuBat(sach.text);

  // Kiểm rỗng SAU khi dịch: câu chỉ toàn dấu markdown (vd đúng một hàng rào
  // code trống) còn chữ trước bước này nhưng rỗng sau, gửi đi là gửi tin trắng.
  if (!chuGui.trim()) {
    log.debug("Câu trả lời rỗng sau khi làm sạch - không gửi");
    return { daGui: "", hong: false };
  }

  // Tin dài bị Zalo chặn (error_code 118) nên phải cắt thành nhiều đoạn.
  // PHASE-0.81 P0-6: đánh dấu "bot đang gửi" trên thread TRƯỚC khi gửi, để echo về sớm hơn
  // response sendMessage đợi tới khi msgId đã ghi `bot` (outbound-origin-registry.ts).
  const xongGui = beginOwnSend(accountId, threadId);
  let reply: Awaited<ReturnType<typeof sendReplyInParts>>;
  try {
    reply = await sendReplyInParts(target, chuGui, styles, mentionTarget);
    // PHASE-0.80: tin của bot vọng về listener KHÔNG được forward lại như inbound
    // (đã đi `bot_reply`), và Hub/WP nhận `bot_reply` từng phần với idempotency
    // `zh:<key>:<account>:<turn>:<part>` (01 §5.3, §6).
    for (const p of reply.parts) if (p.msgId) recordOutboundOrigin(accountId, p.msgId, "bot");
  } finally {
    xongGui();
  }
  if (isHubAccount(accountId) && reply.parts.length > 0) {
    const turnId = currentTurnLogContext()?.turnId ?? 0;
    const keyId = tenantIdOf(accountId);
    const sentAt = new Date().toISOString();
    for (const [i, p] of reply.parts.entries()) {
      await emitHubEvent(accountId, {
        event: "bot_reply",
        account_id: accountId,
        bridge_instance_id: env.CELL_ID,
        conversation_id: threadId,
        thread_kind: target.threadType === ThreadType.Group ? "group" : "user",
        // Hub đòi `message_id` khác rỗng cho bot_reply; Zalo hiếm khi không trả
        // msgId (xem `trichMsgId`) - khi đó dùng id tổng hợp ổn định theo lượt/phần
        // để event không chết ở Hub (WP vẫn dedupe bằng idempotency_key).
        message_id: p.msgId ?? `zh-${accountId}-${turnId}-${offset + i + 1}`,
        text: p.text,
        part: offset + i + 1,
        parts: offset + reply.parts.length,
        attachments: [],
        trace_ref: `turn:${turnId}`,
        idempotency_key: botReplyIdempotencyKey(keyId, accountId, turnId, offset + i + 1),
        sent_at: sentAt,
        reply_kind: replyKind,
      });
    }
  }

  // Chỉ ghi phần ĐÃ gửi được: history phải khớp cái người dùng nhìn thấy. Ghi
  // chữ ĐÃ LÀM SẠCH chứ không phải chữ gốc - lệch thì lượt sau model đọc lại
  // history, thấy chính nó từng viết markdown và tưởng thế là được.
  if (reply.deliveredText) {
    const rowId = await appendMessage(accountId, threadId, { role: "assistant", content: reply.deliveredText });

    // KHÔNG await: cliMsgId chỉ tới qua tiếng vọng self-echo của listener (xem
    // self-echo-registry.ts), có thể mất vài trăm ms tới vài giây - chờ ở đây
    // là delay câu trả lời đã hiện trên Zalo thêm một khoảng vô ích. Vá lại
    // row NGẦM, undo_message chỉ "chưa thu hồi được" trong lúc chờ.
    for (const msgId of reply.sentMsgIds) {
      void waitForCliMsgId(accountId, msgId).then(async (cliMsgId) => {
        if (cliMsgId) await appendSentMsgId(rowId, msgId, cliMsgId);
      });
    }
  }

  // [2026-10-15 03:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B2 — đo hoạt động: tin ĐÃ tới Zalo ⇒ `reply_delivered`; không tin nào tới ⇒ `reply_failed`.
  // Một lượt gửi nhiều đoạn (stream) chỉ ghi một hàng (khoá lượt+mã). Chỉ lượt của khách có danh tính mới ghi; không ném.
  {
    const turnId = currentTurnLogContext()?.turnId ?? 0;
    if (turnId > 0 && (reply.parts.length > 0 || reply.error)) {
      await recordReplyActivity({
        tenantId: tenantIdOf(accountId),
        accountId,
        turnId,
        code: reply.parts.length > 0 ? "reply_delivered" : "reply_failed",
        threadKind: target.threadType === ThreadType.Group ? "group" : "direct",
      });
    }
  }

  // Gửi dở giữa chừng cũng phải nói, đừng để người ta ngồi đợi nốt phần sau
  if (reply.error) {
    await notifyTechnicalError(target);
    return { daGui: reply.deliveredText, hong: true, soPhan: reply.parts.length };
  }

  return { daGui: reply.deliveredText, hong: false, soPhan: reply.parts.length };
}
