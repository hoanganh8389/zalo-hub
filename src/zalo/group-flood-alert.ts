import type { API, ThreadType } from "zca-js";
import { appendMessage } from "../conversation/history-store.js";
import { enqueueSend } from "../middleware/rate-limiter.js";
import { createLogger } from "../shared/logger.js";
import type { GroupAdmins } from "./group-admin-lookup.js";

/**
 * Dựng + gửi 3 loại tin công khai trong nhóm cho tính năng phát hiện dồn dập:
 * cảnh báo (luôn gửi), sắp-kick (chờ admin phản đối), và kết quả cuối. Gửi
 * NGOÀI agent-turn (không có `ToolContext`) nên tự `enqueueSend` + tự
 * `appendMessage` sau khi gửi thành công - đúng mẫu `scheduled-job-send.ts`'s
 * `sendAndConclude` (lỗi ghi history KHÔNG được báo nhầm thành lỗi gửi).
 *
 * Tag NHIỀU admin cùng lúc (`tag-member-tool.ts` chỉ tag được 1 người) - mỗi
 * mention là `@Tên` nối tiếp nhau ở đầu câu, `pos`/`len` tính đúng theo từng
 * đoạn (mẫu field `mentions` xác nhận từ `sendMessage` thật của zca-js).
 */

const log = createLogger("group-flood-alert");

export type FloodTarget = { userId: string; name: string };
type SendCtx = { api: API; accountId: string; threadId: string; threadType: ThreadType };

function dungTinTagAdmin(admins: GroupAdmins | null, than: string): { msg: string; mentions: { pos: number; uid: string; len: number }[] } {
  const ids = admins
    ? Array.from(new Set([admins.ownerId, ...admins.adminIds].filter((x): x is string => Boolean(x))))
    : [];
  if (ids.length === 0) return { msg: than, mentions: [] };

  const mentions: { pos: number; uid: string; len: number }[] = [];
  let prefix = "";
  let pos = 0;
  for (const id of ids) {
    const mentionText = `@${admins!.names[id] ?? id}`;
    mentions.push({ pos, uid: id, len: mentionText.length });
    prefix += `${mentionText} `;
    pos += mentionText.length + 1;
  }
  return { msg: `${prefix}${than}`, mentions };
}

async function guiVaGhi(ctx: SendCtx, msg: string, mentions: { pos: number; uid: string; len: number }[]): Promise<void> {
  await enqueueSend(`${ctx.accountId}:${ctx.threadId}`, () =>
    ctx.api.sendMessage(
      { msg, mentions: mentions.length > 0 ? mentions : undefined },
      ctx.threadId,
      ctx.threadType,
    ),
  );
  try {
    await appendMessage(ctx.accountId, ctx.threadId, { role: "assistant", content: msg });
  } catch (err) {
    log.warn({ err, threadId: ctx.threadId }, "Ghi history cảnh báo dồn dập thất bại (tin vẫn đã gửi)");
  }
}

/** Tầng 1 - luôn gửi khi phát hiện dồn dập, không cần cấu hình gì */
export async function guiCanhBaoDonDap(
  ctx: SendCtx,
  admins: GroupAdmins | null,
  target: FloodTarget,
  count: number,
  windowSeconds: number,
): Promise<void> {
  // [2026-10-22 05:27 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-FLOOD-TEXT — owner reworded the flood warning
  const than = `Cảnh báo: ${target.name} (${target.userId}) đang gửi dồn dập (${count} tin trong ${windowSeconds} giây) trong nhóm, spam. Nếu có nghi vấn kích động, có thể kick ra khỏi nhóm giúp mình nhé.`;
  const { msg, mentions } = dungTinTagAdmin(admins, than);
  await guiVaGhi(ctx, msg, mentions);
}

/** Chỉ gửi khi account bật auto-kick VÀ có tín hiệu lặp nội dung */
export async function guiCanhBaoSapKick(
  ctx: SendCtx,
  admins: GroupAdmins | null,
  target: FloodTarget,
  vetoSeconds: number,
): Promise<void> {
  // [2026-10-22 05:27 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-FLOOD-TEXT — owner reworded the pre-kick notice
  const than = `${target.name} (${target.userId}) có thể bị remove ra khỏi nhóm sau ${vetoSeconds} giây vì nghi ngờ spam (nội dung lặp lại nhiều lần).`;
  const { msg, mentions } = dungTinTagAdmin(admins, than);
  await guiVaGhi(ctx, msg, mentions);
}

export type KetQuaKick =
  | { kind: "executed" }
  | { kind: "vetoed"; vetoByName: string }
  | { kind: "failed"; errorMessage: string };

/** Tin báo kết quả cuối cùng - không tag ai, chỉ thông báo trơn */
export async function guiKetQuaKick(ctx: SendCtx, target: FloodTarget, ket: KetQuaKick): Promise<void> {
  const msg =
    ket.kind === "executed"
      ? `Đã đưa ${target.name} ra khỏi nhóm do nghi spam, gửi tin dồn dập.` // [2026-10-22 05:27 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-FLOOD-TEXT — owner reworded the result notices
      : ket.kind === "vetoed"
        ? `Đã HUỶ kick ${target.name} vì ${ket.vetoByName} đã can thiệp.`
        : `Không kick được ${target.name} (${ket.errorMessage}). Mời admin thật xử lý thủ công giúp.`;
  await guiVaGhi(ctx, msg, []);
}
