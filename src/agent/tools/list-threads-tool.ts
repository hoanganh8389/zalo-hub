import { tool } from "ai";
import { z } from "zod";
import { listThreads } from "../../conversation/thread-store.js";
import type { ToolContext } from "./index.js";
import { chanDocCheoThread } from "./cross-thread-gate.js";

/**
 * Liệt kê các cuộc trò chuyện (chat riêng + nhóm) của CHÍNH account này - để
 * chủ tài khoản hỏi "bot đang có mặt ở những nhóm nào" trước khi đào sâu bằng
 * read_thread. Xem `cross-thread-gate.ts` để biết vì sao chỉ chủ mới gọi được.
 *
 * Chỉ liệt kê trong phạm vi ACCOUNT đang chạy lượt này - mỗi nick Zalo có
 * "chủ" và tập nhóm riêng, không trộn qua account khác.
 */
export function createListThreadsTool(ctx: ToolContext) {
  return tool({
    description:
      "CHỈ CHỦ TÀI KHOẢN dùng được, và chỉ trong chat riêng. Liệt kê các cuộc trò chuyện (chat riêng, nhóm) " +
      "mà bot đang tham gia, kèm tên, số tin nhắn, lần hoạt động gần nhất. Dùng trước khi gọi read_thread " +
      "để biết đúng thread cần đọc.",
    inputSchema: z.object({
      timKiem: z.string().optional().describe("Lọc theo tên hiển thị hoặc thread ID, bỏ trống = liệt kê hết"),
    }),
    execute: async ({ timKiem }) => {
      const chan = chanDocCheoThread(ctx);
      if (chan) return chan;

      const items = await listThreads({ accountId: ctx.account.id, query: timKiem, limit: 100 });
      if (items.length === 0) return "Chưa có cuộc trò chuyện nào.";

      return items
        .map((t) => {
          const loai = t.threadType === 1 ? "Nhóm" : "Chat riêng";
          const gio = t.lastMessageAt ? new Date(t.lastMessageAt).toLocaleString("vi-VN") : "chưa rõ";
          return `- [${t.threadId}] ${t.displayName || "(chưa rõ tên)"} - ${loai}, ${t.messageCount} tin, hoạt động gần nhất: ${gio}${t.botEnabled ? "" : " (bot đang TẮT ở đây)"}`;
        })
        .join("\n");
    },
  });
}
