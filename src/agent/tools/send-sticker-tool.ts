import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import type { ToolContext } from "./index.js";
import { ghiChuDaGuiSticker } from "./sent-by-tool-note.js";
import { ketQuaLoi } from "./tool-failure-result.js";

/**
 * Tìm và gửi 1 sticker (nhãn dán) Zalo theo từ khóa - `api.searchSticker` trả
 * thẳng `{sticker_id, cate_id, type}` khớp đúng hình dạng `api.sendSticker`
 * cần, nên không phải gọi thêm `getStickersDetail` như đường NHẬN sticker
 * (`sticker-resolver.ts`).
 *
 * Luôn lấy kết quả ĐẦU TIÊN - không hỏi lại model chọn giữa nhiều lựa chọn,
 * cùng tinh thần "cứ làm" với create_image (không bắt người dùng chọn giữa
 * nhiều ảnh sinh ra).
 */
export function createSendStickerTool({ port, account, message, ghiNhanDaGui }: ToolContext) {
  const api = zaloOf({ port });
  return tool({
    description:
      "Tìm và gửi 1 nhãn dán (sticker) Zalo theo từ khóa mô tả cảm xúc/ý nghĩa, ví dụ 'haha', 'buồn', 'chúc mừng', 'ok'.",
    inputSchema: z.object({
      tuKhoa: z.string().min(1).describe("Từ khóa mô tả sticker cần gửi - tiếng Việt hoặc tiếng Anh đều được"),
    }),
    execute: async ({ tuKhoa }) => {
      let ketQua;
      try {
        ketQua = await api.searchSticker(tuKhoa, 5);
      } catch (err) {
        return ketQuaLoi(`Tìm sticker thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!ketQua || ketQua.length === 0) {
        return ketQuaLoi(`Không tìm thấy sticker nào khớp từ khóa "${tuKhoa}"`);
      }
      const chon = ketQua[0]!;

      try {
        await enqueueSend(`${account.id}:${message.threadId}`, () =>
          api.sendSticker(
            { id: chon.sticker_id, cateId: chon.cate_id, type: chon.type },
            message.threadId,
            message.threadType,
          ),
        );
      } catch (err) {
        return ketQuaLoi(`Gửi sticker thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }

      ghiNhanDaGui?.(ghiChuDaGuiSticker(tuKhoa));
      return `Đã gửi sticker "${tuKhoa}"`;
    },
  });
}
