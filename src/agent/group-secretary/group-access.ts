// @axis twin-agent-axis@1 tool group_secretary
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-19 09:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 W1 (B3) — ba bậc quyền trong nhóm Zalo (D124-11), tính bằng MÃ từ sự thật của lượt:
//   bậc 1 = UID chủ số (`isOwnerSender`, mọi nơi) · bậc 2 = người được giao của ĐÚNG nhóm này (owner_agent.groups[] từ site) và
//   nhóm đó có cả chủ (kiểm danh sách thành viên lúc chạy lệnh) · bậc 3 = còn lại. Site kiểm lại lần nữa (BizCity_CRM_Group_Secretary::tier).
//
// Cài đặt nằm MỘT chỗ ở site; cell chỉ giữ bản chiếu (bundle) + một lớp phủ ngắn hạn sau lệnh vừa chạy để không phải chờ bundle mới.
import type { AccountConfig } from "../../config/account-store.js";
import type { OwnerAgentGroup } from "../../config/owner-agent-block.js";
import { isOwnerSender } from "../owner-sender.js";

export type GroupTier = 1 | 2 | 3;

const OVERLAY_TTL_MS = 15 * 60_000;
const ROSTER_TTL_MS = 10 * 60_000;

/** account → gid → {cài đặt, lúc} — kết quả site trả sau một lệnh; hết hạn khi bundle mới chắc chắn đã tới */
const overlay = new Map<string, Map<string, { s: OwnerAgentGroup; at: number }>>();
const rosterCache = new Map<string, { ids: Set<string>; at: number }>();

const EMPTY = (gid: string): OwnerAgentGroup => ({ gid, follow: false, assignees: [], briefEvery: 30 });

type Acc = Pick<AccountConfig, "id" | "ownerUserId" | "ownerAgent">;

export function groupSettingOf(account: Acc, gid: string, now = Date.now()): OwnerAgentGroup {
  const o = overlay.get(account.id)?.get(gid);
  if (o && now - o.at < OVERLAY_TTL_MS) return o.s;
  return account.ownerAgent?.groups?.find((g) => g.gid === gid) ?? EMPTY(gid);
}

/** Sau lệnh thành công: cell dùng ngay cài đặt site vừa trả (bundle tới sau, debounce sẵn có) */
export function rememberGroupSetting(accountId: string, s: OwnerAgentGroup, now = Date.now()): void {
  let m = overlay.get(accountId);
  if (!m) overlay.set(accountId, (m = new Map()));
  m.set(s.gid, { s, at: now });
}

/** Bậc của người gửi trong MỘT nhóm, không gọi mạng (danh sách thành viên kiểm riêng ở `ownerIsInGroup`) */
export function groupTierOf(account: Acc, senderId: string, gid: string, now = Date.now()): GroupTier {
  if (isOwnerSender(account.ownerUserId, senderId)) return 1;
  const sid = (senderId ?? "").trim();
  if (sid && gid && groupSettingOf(account, gid, now).assignees.some((a) => a.uid === sid)) return 2;
  return 3;
}

/** Người gửi có ít nhất một nhóm (1-1) / đúng nhóm này (trong nhóm) để gọi thư ký — cùng điều kiện cho schema lẫn lúc gọi */
export function hasGroupSecretaryAccess(account: Acc, message: { senderId?: string; isGroup?: boolean; threadId?: string } | undefined, now = Date.now()): boolean {
  if (!message) return false;
  if (isOwnerSender(account.ownerUserId, message.senderId)) return true;
  const sid = (message.senderId ?? "").trim();
  if (!sid) return false;
  if (message.isGroup) return groupTierOf(account, sid, message.threadId ?? "", now) === 2;
  const gids = new Set([...(account.ownerAgent?.groups ?? []).map((g) => g.gid), ...(overlay.get(account.id)?.keys() ?? [])]);
  for (const gid of gids) if (groupTierOf(account, sid, gid, now) === 2) return true;
  return false;
}

/**
 * Bậc 2 chỉ có hiệu lực khi chủ cũng ở trong nhóm (chốt Q124-4: "có trong nhóm với trợ lý cùng chủ"). Đọc danh sách thành viên
 * qua phiên Zalo, nhớ 10 phút. Không đọc được ⇒ false (fail closed, nói thật lý do).
 */
export async function ownerIsInGroup(
  account: Acc,
  gid: string,
  readMemberIds: (gid: string) => Promise<string[] | null>,
  now = Date.now(),
): Promise<boolean | null> {
  const owner = (account.ownerUserId ?? "").trim();
  if (!owner) return false;
  const key = `${account.id}:${gid}`;
  const hit = rosterCache.get(key);
  if (hit && now - hit.at < ROSTER_TTL_MS) return hit.ids.has(owner);
  const ids = await readMemberIds(gid).catch(() => null);
  if (!ids) return null;
  rosterCache.set(key, { ids: new Set(ids), at: now });
  return ids.includes(owner);
}

/** zca `getGroupInfo` ⇒ UID thành viên (memVerList "uid_ver" hoặc memberIds); null khi không đọc được */
export function memberIdsFromGroupInfo(info: unknown, gid: string): string[] | null {
  const root = info as { gridInfoMap?: Record<string, unknown> } | null;
  const g = (root?.gridInfoMap?.[gid] ?? root) as { memVerList?: unknown; memberIds?: unknown } | null;
  const raw = Array.isArray(g?.memVerList) ? g!.memVerList : Array.isArray(g?.memberIds) ? g!.memberIds : null;
  if (!raw) return null;
  return (raw as unknown[]).map((m) => String(m).split("_")[0]!).filter((x) => x !== "");
}

/** [2026-10-19 11:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 B10 — vừa có lệnh CHAT đặt đúng trạng thái theo dõi này (tool đã gửi tin báo) ⇒ bundle tới sau không báo lần hai */
export function recentlyCommanded(accountId: string, gid: string, follow: boolean, now = Date.now()): boolean {
  const o = overlay.get(accountId)?.get(gid);
  return !!o && now - o.at < OVERLAY_TTL_MS && o.s.follow === follow;
}

/** Chỉ dùng cho test */
export function resetGroupAccessForTest(): void {
  overlay.clear();
  rosterCache.clear();
}
