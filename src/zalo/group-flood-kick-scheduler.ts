import type { API, ThreadType } from "zca-js";
import {
  insertFloodKickAttempt,
  markFloodKickExecuted,
  markFloodKickFailed,
  markFloodKickVetoed,
} from "../conversation/flood-kick-log-store.js";
import { getTuning } from "../config/runtime-tuning-settings.js";
import { createLogger } from "../shared/logger.js";
import { guiKetQuaKick } from "./group-flood-alert.js";
import { laAdminThat, layAdminThatCuaNhom, type GroupAdmins } from "./group-admin-lookup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * Lên lịch kick 1 tài khoản bị nghi spam SAU 1 cửa sổ chờ phản đối - nếu 1
 * admin/phó nhóm THẬT (xác thực qua `group-admin-lookup.ts`, KHÔNG tin lời tự
 * xưng) gửi bất kỳ tin nào trong đúng nhóm đó lúc chờ thì HUỶ. Hết giờ không
 * bị huỷ mới thật sự gọi `removeUserFromGroup`.
 *
 * Đơn giản hoá cố ý: tối đa 1 lịch kick đang chờ / 1 thread tại 1 thời điểm -
 * đủ cho ca thực tế (bot rác gây rối), không cần hàng đợi nhiều mục tiêu.
 */

const log = createLogger("group-flood-kick-scheduler");

type LenLichKickCtx = {
  api: API;
  accountId: string;
  threadId: string;
  threadType: ThreadType;
  targetUserId: string;
  targetName: string;
  messageCount: number;
  windowSeconds: number;
};

type PendingKick = {
  targetUserId: string;
  targetName: string;
  /**
   * Promise vì ghi audit đi qua cổng DB async, nhưng lịch phải được GIỮ CHỖ
   * ngay trong tick gọi (xem `lenLichKick`) - nên id chỉ có sau, ai cần thì đợi.
   */
  logId: Promise<number>;
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
};

const pending = new Map<string, PendingKick>();
const keyOf = (accountId: string, threadId: string): string => `${accountId}:${threadId}`;

/**
 * Lên lịch. Trả về Promise chỉ để TEST await được (production gọi
 * fire-and-forget) - resolve khi đã XONG hẳn (kick/huỷ/lỗi), không resolve
 * nếu bị bỏ qua vì thread đã có 1 lịch khác đang chờ.
 */
export function lenLichKick(ctx: LenLichKickCtx, vetoMs?: number): Promise<void> {
  const key = keyOf(ctx.accountId, ctx.threadId);
  if (pending.has(key)) {
    log.debug({ threadId: ctx.threadId }, "Đã có 1 lịch kick khác đang chờ ở thread này - bỏ qua");
    return Promise.resolve();
  }

  const waitMs = vetoMs ?? getTuning("GROUP_FLOOD_KICK_VETO_SECONDS") * 1000;
  // KHÔNG await trước `pending.set`: hai tin dồn dập tới sát nhau mà chờ ghi
  // audit xong mới giữ chỗ thì cả hai cùng lọt qua `pending.has` bên trên và
  // lên HAI lịch cho một thread - phá bất biến "1 lịch/thread".
  const logId = insertFloodKickAttempt({
    accountId: ctx.accountId,
    threadId: ctx.threadId,
    targetUserId: ctx.targetUserId,
    targetName: ctx.targetName,
    messageCount: ctx.messageCount,
    windowSeconds: ctx.windowSeconds,
  });

  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(key);
      void logId
        .then((id) => thucThiKick(ctx, id))
        .catch((err) => log.error({ err, threadId: ctx.threadId }, "Không ghi được audit kick - bỏ lượt kick"))
        .finally(resolve);
    }, waitMs);
    pending.set(key, { targetUserId: ctx.targetUserId, targetName: ctx.targetName, logId, timer, resolve });
  });
}

async function thucThiKick(ctx: LenLichKickCtx, logId: number): Promise<void> {
  const sendCtx = { api: ctx.api, accountId: ctx.accountId, threadId: ctx.threadId, threadType: ctx.threadType };
  const target = { userId: ctx.targetUserId, name: ctx.targetName };
  try {
    const result = await ctx.api.removeUserFromGroup(ctx.targetUserId, ctx.threadId);
    if (result.errorMembers.includes(ctx.targetUserId)) {
      const errorMessage = "Zalo từ chối (bot có thể không đủ quyền admin/phó nhóm, hoặc người này đã rời nhóm)";
      await markFloodKickFailed(logId, errorMessage);
      await guiKetQuaKick(sendCtx, target, { kind: "failed", errorMessage }).catch(() => {});
      return;
    }
    await markFloodKickExecuted(logId);
    await guiKetQuaKick(sendCtx, target, { kind: "executed" }).catch(() => {});
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await markFloodKickFailed(logId, errorMessage);
    await guiKetQuaKick(sendCtx, target, { kind: "failed", errorMessage }).catch(() => {});
  }
}

/**
 * Gọi cho MỌI tin nhóm đến. Thoát sớm (không gọi `getGroupInfo`) nếu thread
 * này không có lịch kick nào đang chờ - tránh tốn 1 lời gọi API mỗi tin.
 */
export async function kiemTraHuyKickNeuAdminCanThiep(api: API, msg: ParsedMessage): Promise<void> {
  const key = keyOf(msg.accountId, msg.threadId);
  const entry = pending.get(key);
  if (!entry) return;

  const admins: GroupAdmins | null = await layAdminThatCuaNhom(api, msg.threadId);
  if (!laAdminThat(admins, msg.senderId)) return;

  // Kiểm lại còn pending đúng entry này không - phòng race hiếm (timer vừa bắn
  // đúng lúc await getGroupInfo ở trên đang chạy)
  if (pending.get(key) !== entry) return;
  clearTimeout(entry.timer);
  pending.delete(key);
  await markFloodKickVetoed(await entry.logId, msg.senderId);

  const sendCtx = { api, accountId: msg.accountId, threadId: msg.threadId, threadType: msg.threadType };
  await guiKetQuaKick(
    sendCtx,
    { userId: entry.targetUserId, name: entry.targetName },
    { kind: "vetoed", vetoByName: msg.senderName },
  ).catch(() => {});
  entry.resolve();
}

/** Chỉ dùng cho test - huỷ mọi timer đang chờ + xoá sạch state */
export function _resetPendingKicks(): void {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
}
