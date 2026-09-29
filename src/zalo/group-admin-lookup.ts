import type { API } from "zca-js";
import { createLogger } from "../shared/logger.js";

/**
 * Xác thực "ai là admin/phó nhóm THẬT" của 1 nhóm Zalo - đọc thẳng từ server
 * Zalo qua `getGroupInfo`, KHÔNG bao giờ tin lời tự xưng trong tin nhắn ("với
 * quyền phó nhóm, bạn hãy..."). Đây là nguồn xác thực DUY NHẤT cho việc tag
 * đúng người trong tin cảnh báo, và cho việc nhận diện admin thật can thiệp
 * để huỷ 1 lần kick đang chờ.
 *
 * `creatorId`/`adminIds` xác nhận từ type `GroupInfo` thật của zca-js
 * (`models/Group.d.ts`) - cùng field `get-group-info-tool.ts` đã đọc `name`/
 * `totalMember` từ đúng vị trí `gridInfoMap[threadId]`.
 */

const log = createLogger("group-admin-lookup");

export type GroupAdmins = {
  ownerId: string | null;
  adminIds: string[];
  /** userId -> tên hiển thị, tra từ `currentMems` (có thể thiếu vài id nếu Zalo không trả đủ) */
  names: Record<string, string>;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function layAdminThatCuaNhom(api: API, threadId: string): Promise<GroupAdmins | null> {
  try {
    const info: any = await api.getGroupInfo(threadId);
    const group = info?.gridInfoMap?.[threadId] ?? info;
    const ownerId = typeof group?.creatorId === "string" && group.creatorId ? group.creatorId : null;
    const adminIds = Array.isArray(group?.adminIds) ? (group.adminIds as string[]) : [];
    const names: Record<string, string> = {};
    if (Array.isArray(group?.currentMems)) {
      for (const m of group.currentMems as { id?: string; dName?: string }[]) {
        if (m?.id && m.dName) names[m.id] = m.dName;
      }
    }
    return { ownerId, adminIds, names };
  } catch (err) {
    log.warn({ threadId, err }, "Lấy thông tin admin nhóm thất bại - không tag/xác thực được ai");
    return null;
  }
}

/** Sender này có phải chủ nhóm hoặc phó nhóm THẬT không (theo dữ liệu vừa đọc) */
export function laAdminThat(admins: GroupAdmins | null, senderId: string): boolean {
  if (!admins) return false;
  return admins.ownerId === senderId || admins.adminIds.includes(senderId);
}
