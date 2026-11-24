import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { lamSachTraLoi } from "../../zalo/sanitize-reply-text.js";
import { ghiChuDaGuiChu } from "./sent-by-tool-note.js";
import {
  findMembersByName,
  groupKey,
  markFullLoad,
  membersFromGroupInfo,
  needsFullLoad,
  noteGroupMembers,
  type GroupMember,
} from "../../zalo/group-member-directory.js";

// [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-6 (AF-12 d) — tag theo TÊN: mã tự tìm uid (danh bạ nhóm ⇒ getGroupInfo), không bao giờ bắt model / người dùng đưa userId.
// Bản cũ bắt buộc `memberId` ("cần biết đúng userId") trong khi không nơi nào đưa uid cho model ⇒ bot hỏi người dùng "cho mình userId của @…".

/* eslint-disable @typescript-eslint/no-explicit-any */
export function createTagMemberTool({ port, account, message, ghiNhanDaGui }: ToolContext) {
  const api = zaloOf({ port });
  return tool({
    description:
      "Gửi tin nhắn có tag (@mention) một thành viên trong nhóm, theo TÊN hiển thị. Chỉ dùng trong group chat. Không cần userId - hệ thống tự tìm. Không bao giờ hỏi người dùng userId / UID của ai.",
    inputSchema: z.object({
      memberName: z.string().describe("Tên hiển thị của thành viên cần tag, đúng như người dùng gọi (vd \"Trang Hana\")"),
      text: z.string().describe("Nội dung nhắn kèm sau phần tag"),
      memberId: z.string().optional().describe("Không bắt buộc - bỏ trống, hệ thống tự tìm theo tên"),
    }),
    execute: async ({ memberId, memberName, text }) => {
      if (!message.isGroup) return ketQuaLoi("Chỉ tag được trong nhóm chat");

      // `text` là một câu trả lời ĐẦY ĐỦ do model viết, gửi thẳng vào nhóm - nên
      // phải qua đúng lớp làm sạch như câu trả lời thường, không thì nó là lối
      // đi vòng qua cả ba lớp chặn.
      const sach = lamSachTraLoi(text);
      if (sach.chan) {
        return ketQuaLoi(
          "Nội dung định tag có dấu hiệu lộ chỉ dẫn nội bộ nên chưa gửi được. Viết lại bằng lời của bạn rồi thử lại.",
        );
      }
      const noiDung = sach.text.trim() || text;
      const tenHoi = memberName.replace(/^@+/, "").trim();
      if (!tenHoi) return ketQuaLoi("Thiếu tên người cần tag. Viết lại với tên hiển thị của người đó.");

      const key = groupKey(account.id, message.threadId);
      let nguoi: GroupMember | undefined;
      const idHopLe = memberId && /^\d{5,}$/.test(memberId.trim()) ? memberId.trim() : undefined;
      if (idHopLe) {
        nguoi = { uid: idHopLe, name: tenHoi };
      } else {
        let khop = findMembersByName(key, tenHoi);
        if (khop.length === 0 && needsFullLoad(key)) {
          try {
            const info: any = await api.getGroupInfo(message.threadId);
            noteGroupMembers(key, membersFromGroupInfo(info, message.threadId));
            markFullLoad(key);
          } catch {
            // không đọc được danh sách nhóm ⇒ vẫn gửi dạng chữ ở dưới, không chặn
          }
          khop = findMembersByName(key, tenHoi);
        }
        if (khop.length > 1) {
          const ten = khop.slice(0, 3).map((k) => k.name).join(", ");
          return ketQuaLoi(
            `Trong nhóm có ${khop.length} người khớp tên "${tenHoi}": ${ten}. Hỏi lại người dùng muốn tag ai bằng TÊN đầy đủ (không hỏi userId).`,
          );
        }
        nguoi = khop[0];
      }

      try {
        if (!nguoi) {
          // Không tìm thấy trong nhóm: vẫn nhắc tên bằng chữ thường, nói thật là chưa gắn được tag
          const chu = `@${tenHoi} ${noiDung}`;
          await enqueueSend(`${account.id}:${message.threadId}`, () =>
            api.sendMessage({ msg: chu }, message.threadId, message.threadType),
          );
          ghiNhanDaGui?.(ghiChuDaGuiChu(chu));
          return `Đã gửi tin nhắc "@${tenHoi}" dạng chữ - không thấy người tên này trong danh sách thành viên nhóm nên chưa gắn được tag thật. Nói với người dùng như vậy, không hỏi userId.`;
        }
        const mentionText = `@${nguoi.name}`;
        await enqueueSend(`${account.id}:${message.threadId}`, () =>
          api.sendMessage(
            {
              msg: `${mentionText} ${noiDung}`,
              mentions: [{ pos: 0, uid: nguoi!.uid, len: mentionText.length }],
            },
            message.threadId,
            message.threadType,
          ),
        );
        ghiNhanDaGui?.(ghiChuDaGuiChu(`${mentionText} ${noiDung}`));
        return `Đã gửi tin nhắn tag ${nguoi.name}`;
      } catch (err) {
        return ketQuaLoi(`Tag thất bại: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  });
}
