import { tool } from "ai";
import { z } from "zod";
import { getRecentMessages } from "../../conversation/history-store.js";
import { findThreadStatus, getThreadSummary } from "../../conversation/thread-store.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { chanDocCheoThread } from "./cross-thread-gate.js";

/**
 * Đọc tóm tắt + tin nhắn gần đây của MỘT thread khác (nhóm hoặc chat riêng
 * khác) - đây chính là năng lực "báo cáo tổng hợp nhiều nhóm" mà chủ tài
 * khoản yêu cầu. Xem `cross-thread-gate.ts` để biết vì sao chỉ chủ mới gọi
 * được: đọc chéo thread là năng lực không tool nào khác trong repo có.
 *
 * Trả CẢ tóm tắt (nếu có) lẫn tin gần đây, không chỉ một trong hai: tóm tắt
 * gọn nhưng có thể đã cũ (chỉ cập nhật khi backlog đủ lớn), tin gần đây tươi
 * nhưng dài dòng - model tự kết hợp cả hai để trả lời đúng thứ chủ hỏi.
 */
export function createReadThreadTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được, và chỉ trong chat riêng. Đọc tóm tắt và tin nhắn gần đây của MỘT nhóm/chat khác " +
      "mà bot đang tham gia - dùng để trả lời khi chủ hỏi 'nhóm X đang bàn gì', tổng hợp nhiều nhóm, hay viết báo cáo. " +
      "Gọi list_threads trước nếu chưa biết threadId. Tin của bot còn thu hồi được hiện kèm '(id=...)' - " +
      "dùng đúng id đó gọi undo_message nếu chủ muốn thu hồi một tin cụ thể không phải tin gần nhất.",
    inputSchema: z.object({
      threadId: z.string().min(1).describe("Thread ID lấy từ list_threads"),
      soTinGanDay: z.number().int().min(1).max(100).optional().describe("Số tin gần nhất cần đọc, mặc định 30"),
    }),
    execute: async ({ threadId, soTinGanDay }) => {
      const chan = chanDocCheoThread(ctx);
      if (chan) return chan;

      const trangThai = await findThreadStatus(ctx.account.id, threadId);
      if (!trangThai) return ketQuaLoi(`Không tìm thấy cuộc trò chuyện với threadId "${threadId}". Gọi list_threads để lấy đúng ID.`);

      const { summary } = await getThreadSummary(ctx.account.id, threadId);
      const tin = await getRecentMessages(ctx.account.id, threadId, soTinGanDay ?? 30);

      const phanTin = tin.length
        ? tin
            .map((m) => {
              // id chỉ hữu ích với tin CỦA BOT còn thu hồi được (undo_message) -
              // gắn thêm vào tin user chỉ tổ rối, không tool nào dùng tới.
              const nhan = m.role === "assistant" && m.sentMsgIds && m.id ? ` (id=${m.id})` : "";
              return `[${m.role === "user" ? m.senderName || "user" : "bot"}${nhan}] ${m.content}`;
            })
            .join("\n")
        : "(chưa có tin nhắn nào)";

      return [
        summary ? `Tóm tắt phần hội thoại cũ:\n${summary}` : null,
        `${tin.length} tin gần nhất:`,
        phanTin,
      ]
        .filter(Boolean)
        .join("\n\n");
    },
  });
}
