import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";

/**
 * Tool bình chọn (poll) trong nhóm. KHÔNG qua `chanKhongPhaiChu` - tạo/khóa
 * poll rủi ro thấp (không phá hoại, không lộ thông tin riêng tư), nên là tool
 * THƯỜNG như `add_reaction`/`tag_member`, ai bot đang phục vụ trong thread
 * cũng gọi được. Không `confirm` vì không phải hành động nguy hiểm.
 *
 * Không lưu DB: `poll_id` trả về ngay trong text kết quả `create_poll`, model
 * tự nhớ trong cùng cuộc hội thoại để dùng cho `lock_poll` sau - cùng kiểu
 * stateless với các tool khác (vd send_sticker không lưu sticker đã gửi).
 *
 * **Bẫy đã dính thật ngay lần test đầu (2026-09-15)**: `groupId` bắt buộc mà
 * model không có cách nào biết ID THẬT của nhóm đang chat (khác
 * `get_group_info` - tool đó nhận `{}` rồi tự dùng `message.threadId`). Model
 * đoán bừa (`""`, `"current"`) rồi Zalo từ chối "Tham số không hợp lệ". Sửa:
 * `groupId` thành OPTIONAL, để trống thì tự dùng `ctx.message.threadId`.
 */
export function createCreatePollTool(ctx: ToolContext) {
  return tool({
    description: "Tạo một bình chọn (poll) trong nhóm đang chat.",
    inputSchema: z.object({
      groupId: z
        .string()
        .optional()
        .describe(
          "ID nhóm cần tạo bình chọn - ĐỂ TRỐNG thì tự áp dụng cho NHÓM ĐANG CHAT này. Chỉ điền khi ra lệnh từ nơi khác nhắm tới một nhóm cụ thể.",
        ),
      question: z.string().min(1).max(500).describe("Câu hỏi của bình chọn"),
      options: z.array(z.string().min(1)).min(2).max(20).describe("Danh sách phương án, tối thiểu 2"),
      allowMultiChoices: z.boolean().optional().describe("Cho phép chọn nhiều phương án (mặc định false)"),
      isAnonymous: z.boolean().optional().describe("Ẩn danh người bình chọn (mặc định false)"),
      expiredTimeMinutes: z.number().int().positive().optional().describe("Số phút tới khi bình chọn tự đóng, bỏ trống = không hết hạn"),
    }),
    execute: async ({ groupId, question, options, allowMultiChoices, isAnonymous, expiredTimeMinutes }) => {
      const gid = groupId && groupId.trim() ? groupId.trim() : ctx.message.threadId;
      try {
        const ketQua = await zaloOf(ctx).createPoll(
          {
            question,
            options,
            allowMultiChoices,
            isAnonymous,
            expiredTime: expiredTimeMinutes ? Date.now() + expiredTimeMinutes * 60_000 : 0,
          },
          gid,
        );
        return `Đã tạo bình chọn "${question}" (poll_id=${ketQua.poll_id}) trong nhóm ${gid}.`;
      } catch (err) {
        return ketQuaLoi(`Tạo bình chọn thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}

export function createLockPollTool(ctx: ToolContext) {
  return tool({
    description: "Khóa (đóng) một bình chọn đang diễn ra, không cho vote thêm nữa. Cần poll_id lấy từ lúc tạo bình chọn.",
    inputSchema: z.object({
      pollId: z.number().int().positive().describe("poll_id của bình chọn cần khóa"),
    }),
    execute: async ({ pollId }) => {
      try {
        await zaloOf(ctx).lockPoll(pollId);
        return `Đã khóa bình chọn poll_id=${pollId}.`;
      } catch (err) {
        return ketQuaLoi(`Khóa bình chọn thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
