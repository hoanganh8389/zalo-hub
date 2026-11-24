// [2026-11-13 08:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 (group admin giữ 10 tool, chủ chốt 2026-11-13) — tool quản trị nhóm nhận TÊN thành viên;
// mã tự tìm uid (danh bạ nhóm ⇒ getGroupInfo, hoặc danh sách chờ duyệt). Không bao giờ bắt model / người dùng đưa userId (AF-12 d).
import { zaloOf } from "../channel-port.js";
import type { ToolContext } from "./index.js";
import { ketQuaLoi } from "./tool-failure-result.js";
import {
  findMembersByName,
  groupKey,
  markFullLoad,
  matchMembersByName,
  membersFromGroupInfo,
  needsFullLoad,
  noteGroupMembers,
  type GroupMember,
} from "../../zalo/group-member-directory.js";

export type KetQuaTimNguoi = { ok: true; nguoi: GroupMember } | { ok: false; loi: ReturnType<typeof ketQuaLoi> };

/** Mô tả tham số `member` dùng chung cho các tool quản trị nhóm */
export const MEMBER_MO_TA =
  'Tên hiển thị của người đó, đúng như người dùng gọi (vd "Trang Hana"). Hệ thống tự tìm - không bao giờ hỏi người dùng userId / UID.';
export const USER_ID_MO_TA = "Không bắt buộc - bỏ trống, dùng member (tên)";

function uidHopLe(s: string | undefined): string | undefined {
  const t = s?.trim();
  return t ? t : undefined;
}

function ketLuan(khop: GroupMember[], ten: string, noiTim: string): KetQuaTimNguoi {
  if (khop.length === 1) return { ok: true, nguoi: khop[0]! };
  if (khop.length > 1) {
    const ds = khop.slice(0, 3).map((k) => k.name).join(", ");
    return {
      ok: false,
      loi: ketQuaLoi(`Có ${khop.length} người khớp tên "${ten}" ${noiTim}: ${ds}. Hỏi lại người dùng bằng TÊN đầy đủ (không hỏi userId).`),
    };
  }
  return { ok: false, loi: ketQuaLoi(`Không thấy ai tên "${ten}" ${noiTim}. Nói với người dùng như vậy, không hỏi userId.`) };
}

/** Thành viên đang ở trong nhóm `gid`, theo tên (hoặc userId cũ nếu model đã có sẵn) */
export async function timThanhVien(ctx: ToolContext, gid: string, member?: string, userId?: string): Promise<KetQuaTimNguoi> {
  const uid = uidHopLe(userId);
  const ten = (member ?? "").replace(/^@+/, "").trim();
  if (uid) return { ok: true, nguoi: { uid, name: ten || uid } };
  if (!ten) return { ok: false, loi: ketQuaLoi("Thiếu tên người cần thao tác (member). Viết lại với tên hiển thị của người đó, không hỏi userId.") };
  const key = groupKey(ctx.account.id, gid);
  let khop = findMembersByName(key, ten);
  if (khop.length === 0 && needsFullLoad(key)) {
    try {
      const info = await zaloOf(ctx).getGroupInfo(gid);
      noteGroupMembers(key, membersFromGroupInfo(info, gid));
      markFullLoad(key);
    } catch {
      // không đọc được danh sách nhóm ⇒ báo không tìm thấy ở dưới
    }
    khop = findMembersByName(key, ten);
  }
  return ketLuan(khop, ten, "trong nhóm");
}

/** Người đang CHỜ DUYỆT vào nhóm `gid`, theo tên */
export async function timNguoiChoDuyet(ctx: ToolContext, gid: string, member?: string, userId?: string): Promise<KetQuaTimNguoi> {
  const uid = uidHopLe(userId);
  const ten = (member ?? "").replace(/^@+/, "").trim();
  if (uid) return { ok: true, nguoi: { uid, name: ten || uid } };
  if (!ten) return { ok: false, loi: ketQuaLoi("Thiếu tên người đang chờ duyệt (member). Gọi list_pending_group_members để xem tên, không hỏi userId.") };
  try {
    const ds = await zaloOf(ctx).getPendingGroupMembers(gid);
    const ra = ds.users.map((u) => ({ uid: String(u.uid), name: String(u.dpn ?? "").trim() })).filter((u) => u.uid && u.name);
    return ketLuan(matchMembersByName(ra, ten), ten, "trong danh sách chờ duyệt");
  } catch (err) {
    return { ok: false, loi: ketQuaLoi(`Không lấy được danh sách chờ: ${err instanceof Error ? err.message : String(err)}`) };
  }
}
