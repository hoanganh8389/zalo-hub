// @axis twin-agent-axis@1 tool group_secretary
/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-19 11:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 B10 (D124-13) — chủ bật / tắt "Theo dõi nhóm" trên WEB (Channel Gateway › Nhóm của số) cũng phải có
// MỘT tin báo vào nhóm như lệnh chat. Cell thấy thay đổi khi áp bundle mới (owner_agent.groups[]): nhóm vừa đổi trạng thái theo dõi ⇒ gửi tin báo
// (mẫu chủ đã duyệt hoặc mẫu mặc định). Thay đổi do lệnh chat thì tool đã báo rồi (lớp phủ 15 phút) ⇒ bỏ qua, không báo hai lần.
import { ThreadType, type API } from "zca-js";
import type { OwnerAgentGroup } from "../../config/owner-agent-block.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { getThreadDisplayName } from "../../conversation/thread-store.js";
import { enqueueSend } from "../../middleware/rate-limiter.js";
import { getDateTimeParts } from "../../shared/current-datetime.js";
import { createLogger } from "../../shared/logger.js";
import { noticeText } from "../tools/group-secretary-tool.js";
import { recentlyCommanded } from "./group-access.js";

const log = createLogger("group-web-follow");

export type FollowChange = { gid: string; on: boolean; setting: OwnerAgentGroup };

/** Nhóm đổi trạng thái theo dõi giữa hai bản cài đặt (thuần) */
export function followChanges(prev: readonly OwnerAgentGroup[] | undefined, next: readonly OwnerAgentGroup[] | undefined): FollowChange[] {
  // [2026-11-21 02:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.156 HOTFIX — case 2026-11-21 13:55: a bundle came WITHOUT owner_agent.groups (site upload left the
  // group secretary unloaded) ⇒ every followed group got "dừng nhiệm vụ thư ký". A missing list is UNKNOWN, never "all off". An unknown previous list
  // (cell restart, or right after such a case) announces only a single newly followed group (the owner's first follow on the web), never a restore wave.
  if (next === undefined) return [];
  if (prev === undefined) {
    const on = next.filter((g) => g.follow);
    return on.length === 1 ? [{ gid: on[0]!.gid, on: true, setting: on[0]! }] : [];
  }
  const before = new Map((prev ?? []).map((g) => [g.gid, g.follow]));
  const out: FollowChange[] = [];
  for (const g of next ?? []) if ((before.get(g.gid) ?? false) !== g.follow) out.push({ gid: g.gid, on: g.follow, setting: g });
  // nhóm biến mất khỏi bundle = về mặc định (không theo dõi)
  const nextIds = new Set((next ?? []).map((g) => g.gid));
  for (const g of prev ?? []) if (g.follow && !nextIds.has(g.gid)) out.push({ gid: g.gid, on: false, setting: { ...g, follow: false } });
  return out;
}

export type WebFollowDeps = {
  api?: API | undefined;
  send?: (gid: string, text: string) => Promise<void>;
  nameOf?: (gid: string) => Promise<string>;
  now?: () => Date;
};

/** Gửi tin báo cho từng nhóm vừa đổi trạng thái do WEB; trả số tin đã gửi. Không ném. */
export async function announceWebFollowChanges(accountId: string, prev: readonly OwnerAgentGroup[] | undefined, next: readonly OwnerAgentGroup[] | undefined, deps: WebFollowDeps = {}): Promise<number> {
  const changes = followChanges(prev, next).filter((c) => !recentlyCommanded(accountId, c.gid, c.on));
  if (!changes.length) return 0;
  const api = deps.api;
  const send =
    deps.send ??
    (api ? (gid: string, text: string) => enqueueSend(`${accountId}:${gid}`, () => api.sendMessage({ msg: text }, gid, ThreadType.Group)).then(() => undefined) : null);
  if (!send) {
    log.warn({ accountId, groups: changes.length }, "Số chưa có phiên Zalo — chưa gửi được tin báo theo dõi nhóm");
    return 0;
  }
  const nameOf = deps.nameOf ?? ((gid: string) => getThreadDisplayName(accountId, gid).catch(() => ""));
  const at = getDateTimeParts(botTimeZone(), deps.now?.() ?? new Date()).time.slice(0, 5);
  let sent = 0;
  for (const c of changes) {
    const name = (await nameOf(c.gid)) || "nhóm này";
    const labels = c.setting.assignees.map((a) => a.label || `…${a.uid.slice(-4)}`);
    const text = noticeText(c.on ? "follow_on" : "follow_off", name, "", labels, c.setting.notice ?? "", c.setting.briefEvery, at);
    try {
      await send(c.gid, text);
      sent++;
    } catch (err) {
      log.warn({ accountId, err: err instanceof Error ? err.message : String(err) }, "Gửi tin báo theo dõi nhóm lỗi");
    }
  }
  return sent;
}
