import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { ThreadType } from "zca-js";
import { z } from "zod";
import {
  getLatestRecallableMessage,
  getRecallableMessage,
  markMessageRecalled,
  type RecallableMessage,
} from "../../conversation/message-recall-store.js";
import { getThreadType } from "../../conversation/thread-store.js";
import type { ToolContext } from "./index.js";
import { chanDocCheoThread } from "./cross-thread-gate.js";
import { ketQuaLoi } from "./tool-failure-result.js";

/**
 * Thu hồi (undo) một tin BOT ĐÃ GỬI - dùng CHUNG chốt chặn của nhóm đọc chéo
 * thread (`chanDocCheoThread`): chỉ chủ tài khoản, chỉ trong chat riêng.
 *
 * Vì sao dùng chung gate với list_threads/read_thread dù đây là hành động GHI
 * chứ không phải đọc: tin cần thu hồi thường nằm ở MỘT THREAD KHÁC (chủ đang
 * DM với bot, nói "thu hồi tin bot vừa nhắn cho X trong nhóm Y") - đây chính
 * là năng lực đọc/sửa chéo thread mà gate đã canh, không phải trường hợp mới.
 *
 * CHỈ thu hồi được tin gửi qua đường trả lời chat chính (deliverChatReply) -
 * xem cột `sent_msg_ids` ở database.ts. Tin do tool khác gửi thẳng (send_file,
 * create_image, tag_member...) CHƯA capture id nên không thu hồi được bằng
 * tool này - đây là giới hạn đã biết, không phải bug.
 */
export function createUndoMessageTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được, và chỉ trong chat riêng. Thu hồi (gỡ khỏi màn hình người nhận) một tin CHỮ " +
      "mà bot đã gửi trước đó, trong bất kỳ thread nào bot đang tham gia. Bỏ trống messageId để thu hồi tin GẦN " +
      "NHẤT bot gửi trong thread đó; hoặc gọi read_thread trước để lấy đúng id (hiện dạng 'bot (id=...)') nếu " +
      "chủ muốn thu hồi một tin cụ thể không phải tin gần nhất. Chỉ thu hồi được tin CHỮ gửi trong lượt trả lời " +
      "bình thường - tin do file/ảnh/voice/video hay tag thành viên gửi ra chưa hỗ trợ. Zalo chỉ cho thu hồi " +
      "trong một khoảng thời gian ngắn sau khi gửi, tin quá cũ có thể bị máy chủ từ chối.",
    inputSchema: z.object({
      threadId: z
        .string()
        .min(1)
        .describe(
          "Thread ID có tin cần thu hồi. Dùng threadId của chat hiện tại nếu thu hồi tin bot vừa nhắn ngay đây; gọi list_threads trước nếu là nhóm/chat khác.",
        ),
      messageId: z
        .number()
        .int()
        .optional()
        .describe("id của tin lấy từ read_thread. Bỏ trống = thu hồi tin GẦN NHẤT bot gửi trong thread này."),
    }),
    execute: async ({ threadId, messageId }) => {
      const chan = chanDocCheoThread(ctx);
      if (chan) return chan;

      const tin: RecallableMessage | undefined =
        messageId !== undefined
          ? await getRecallableMessage(ctx.account.id, threadId, messageId)
          : await getLatestRecallableMessage(ctx.account.id, threadId);

      if (!tin) {
        return ketQuaLoi(
          messageId !== undefined
            ? `Không tìm thấy tin id=${messageId} của bot trong thread "${threadId}", hoặc tin đó không còn dữ liệu để thu hồi (tin cũ, hoặc gửi bằng file/ảnh/voice/video).`
            : `Không có tin nào của bot trong thread "${threadId}" còn thu hồi được (chưa gửi tin chữ nào ở đây, hoặc tin gần nhất gửi bằng file/ảnh/voice/video).`,
        );
      }

      const threadType = ((await getThreadType(ctx.account.id, threadId)) ?? ThreadType.User) as ThreadType;

      let thanhCong = 0;
      let loiCuoi = "";
      for (const { msgId, cliMsgId } of tin.sentMsgIds) {
        try {
          await zaloOf(ctx).undo({ msgId, cliMsgId }, threadId, threadType);
          thanhCong++;
        } catch (err) {
          loiCuoi = err instanceof Error ? err.message : String(err);
        }
      }

      if (thanhCong === 0) {
        return ketQuaLoi(
          `Thu hồi thất bại: ${loiCuoi || "không rõ lý do"}. Zalo chỉ cho thu hồi tin trong một khoảng thời gian ngắn sau khi gửi, tin quá cũ có thể không còn thu hồi được.`,
        );
      }

      await markMessageRecalled(tin.id, tin.content);

      const noiDungRutGon = tin.content.length > 80 ? `${tin.content.slice(0, 80)}...` : tin.content;
      return thanhCong === tin.sentMsgIds.length
        ? `Đã thu hồi tin (nội dung cũ: "${noiDungRutGon}").`
        : `Đã thu hồi được ${thanhCong}/${tin.sentMsgIds.length} phần của tin (tin dài bị chia nhiều đoạn khi gửi) - phần còn lại lỗi: ${loiCuoi}`;
    },
  });
}
