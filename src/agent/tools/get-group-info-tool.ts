import { zaloOf } from "../channel-port.js";
import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import { groupKey, markFullLoad, membersFromGroupInfo, noteGroupMembers } from "../../zalo/group-member-directory.js";

// [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-7 — trả thành viên CÓ TÊN (mô tả cũ hứa "id + tên" nhưng chỉ trả id), và nạp danh bạ nhóm cho tag_member.

/* eslint-disable @typescript-eslint/no-explicit-any */
export function createGetGroupInfoTool({ port, account, message }: ToolContext) {
  const api = zaloOf({ port });
  return tool({
    description:
      "Lấy thông tin nhóm hiện tại: tên nhóm, số thành viên, danh sách thành viên (tên + id). Muốn tag ai thì gọi tag_member với TÊN là đủ, không cần id.",
    inputSchema: z.object({}),
    execute: async () => {
      if (!message.isGroup) return ketQuaLoi("Đây là chat riêng, không phải nhóm");
      try {
        const info: any = await api.getGroupInfo(message.threadId);
        const group = info?.gridInfoMap?.[message.threadId] ?? info;

        const name = group?.name ?? "(không rõ tên)";
        const totalMember = group?.totalMember ?? group?.memberIds?.length ?? "?";

        const coTen = membersFromGroupInfo(info, message.threadId);
        if (coTen.length > 0) {
          noteGroupMembers(groupKey(account.id, message.threadId), coTen);
          markFullLoad(groupKey(account.id, message.threadId));
        }
        const dongThanhVien =
          coTen.length > 0
            ? coTen
                .slice(0, 50)
                .map((m) => `${m.name} (${m.uid})`)
                .join(", ")
            : // Zalo không trả currentMems: rơi về id như bản cũ (memVerList phần tử dạng "uid_ver")
              (Array.isArray(group?.memVerList) ? group.memVerList : (group?.memberIds ?? []))
                .slice(0, 50)
                .map((m: string) => String(m).split("_")[0])
                .join(", ");

        return [
          `Tên nhóm: ${name}`,
          `Số thành viên: ${totalMember}`,
          `Thành viên (tối đa 50): ${dongThanhVien || "(không đọc được)"}`,
        ].join("\n");
      } catch (err) {
        return ketQuaLoi(
          `Lấy thông tin nhóm thất bại: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  });
}
