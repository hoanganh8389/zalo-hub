import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { coreToolsetOn, mergedToolOff } from "./core-toolset.js"; // [2026-11-13 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 3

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
// [2026-11-13 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 3 — CORE_TOOLSET=on: create_poll là MỘT tool bình chọn, `action` create (mặc định) | lock; lock_poll rời schema.
// Giữ tên create_poll (không đặt tên mới `poll`) để mọi sổ đăng ký tool (quyền gói, đo, phạm vi, executor) không phải đổi.
type ExecOpts = { toolCallId: string; messages: unknown[]; abortSignal?: AbortSignal };
type Chay = { execute: (i: unknown, o: ExecOpts) => Promise<unknown> };
type PollGop = { action?: "create" | "lock"; pollId?: number; groupId?: string; question?: string; options?: string[]; allowMultiChoices?: boolean; isAnonymous?: boolean; expiredTimeMinutes?: number };

export function createCreatePollTool(ctx: ToolContext) {
  if (!coreToolsetOn()) return createCreatePollToolOnly(ctx);
  const tao = createCreatePollToolOnly(ctx) as unknown as Chay;
  return tool({
    description: "Bình chọn (poll) trong nhóm đang chat. action create (mặc định): tạo bình chọn mới. action lock: khoá bình chọn đang diễn ra bằng pollId lấy từ lúc tạo.",
    inputSchema: z.object({
      action: z.enum(["create", "lock"]).optional().describe("create (mặc định) hoặc lock"),
      pollId: z.number().int().positive().optional().describe("Chỉ với lock: poll_id của bình chọn cần khoá"),
      groupId: z.string().optional().describe("ID nhóm - ĐỂ TRỐNG thì tự áp dụng cho NHÓM ĐANG CHAT này"),
      question: z.string().max(500).optional().describe("Với create: câu hỏi của bình chọn"),
      options: z.array(z.string().min(1)).max(20).optional().describe("Với create: các phương án, tối thiểu 2"),
      allowMultiChoices: z.boolean().optional().describe("Với create: cho chọn nhiều phương án (mặc định false)"),
      isAnonymous: z.boolean().optional().describe("Với create: ẩn danh người bình chọn (mặc định false)"),
      expiredTimeMinutes: z.number().int().positive().optional().describe("Với create: số phút tới khi tự đóng, bỏ trống = không hết hạn"),
    }),
    execute: async (input: PollGop, opts: ExecOpts) => {
      if (input.action === "lock") {
        if (mergedToolOff(ctx, "lock_poll")) return ketQuaLoi("Khoá bình chọn đang tắt ở trợ lý này.");
        if (!input.pollId) return ketQuaLoi("Thiếu pollId của bình chọn cần khoá (lấy từ kết quả lúc tạo).");
        return (createLockPollTool(ctx) as unknown as Chay).execute({ pollId: input.pollId }, opts);
      }
      if (!input.question?.trim() || (input.options?.length ?? 0) < 2) return ketQuaLoi("Tạo bình chọn cần question và ít nhất 2 options.");
      const { action: _a, pollId: _p, ...tao_input } = input;
      return tao.execute(tao_input, opts);
    },
  });
}

function createCreatePollToolOnly(ctx: ToolContext) {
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
