import type { API } from "zca-js";
import type { AccountConfig } from "../config/account-store.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { layAdminThatCuaNhom } from "./group-admin-lookup.js";
import { guiCanhBaoDonDap, guiCanhBaoSapKick } from "./group-flood-alert.js";
import { markHandled, recordAndCheckFlood } from "./group-flood-detector.js";
import { kiemTraHuyKickNeuAdminCanThiep, lenLichKick } from "./group-flood-kick-scheduler.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * Điều phối chính cho tính năng phát hiện dồn dập/spam trong nhóm. Gọi cho
 * MỌI tin nhóm đến (`incoming-message-router.ts`, fire-and-forget) - KHÔNG
 * PHẢI tool cho LLM gọi, chạy nền độc lập với agent loop (giống STT/đọc file).
 *
 * Thứ tự bắt buộc: kiểm huỷ kick TRƯỚC (tin này có thể chính là lời can thiệp
 * của admin) rồi mới đếm nhịp - đảo ngược thứ tự sẽ có 1 khung hình nơi tin
 * can thiệp của admin bị đếm nhầm vào bộ đếm dồn dập của chính họ.
 */

const log = createLogger("group-flood-response");

export async function xuLyDonDapNhom(config: AccountConfig, api: API, msg: ParsedMessage): Promise<void> {
  if (!msg.isGroup || msg.isSelf || !msg.text.trim()) return;

  await kiemTraHuyKickNeuAdminCanThiep(api, msg);

  const check = recordAndCheckFlood(
    { accountId: config.id, threadId: msg.threadId, senderId: msg.senderId },
    msg.text,
    Date.now(),
  );
  if (!check.isFlood || check.onCooldown) return;

  const admins = await layAdminThatCuaNhom(api, msg.threadId);
  const sendCtx = { api, accountId: config.id, threadId: msg.threadId, threadType: msg.threadType };
  const target = { userId: msg.senderId, name: msg.senderName };
  const windowSeconds = getTuning("GROUP_FLOOD_WINDOW_SECONDS");

  try {
    await guiCanhBaoDonDap(sendCtx, admins, target, check.count, windowSeconds);
  } catch (err) {
    log.warn({ err, threadId: msg.threadId }, "Gửi cảnh báo dồn dập thất bại");
  }

  if (config.autoKickFloodEnabled && check.isRepeatingContent) {
    const vetoSeconds = getTuning("GROUP_FLOOD_KICK_VETO_SECONDS");
    try {
      await guiCanhBaoSapKick(sendCtx, admins, target, vetoSeconds);
      void lenLichKick({
        api,
        accountId: config.id,
        threadId: msg.threadId,
        threadType: msg.threadType,
        targetUserId: msg.senderId,
        targetName: msg.senderName,
        messageCount: check.count,
        windowSeconds,
      });
    } catch (err) {
      log.warn({ err, threadId: msg.threadId }, "Gửi cảnh báo sắp kick thất bại - không lên lịch kick");
    }
  }

  markHandled({ accountId: config.id, threadId: msg.threadId, senderId: msg.senderId }, Date.now());
}
