import { Reactions, ThreadType, type API } from "zca-js";
import { REACTION_ICONS, isReactionIconKey } from "../zalo/reaction-icons.js";
import { withTempFile } from "../shared/temp-file-store.js";
import { downloadFromPublicUrl } from "../shared/safe-remote-download.js";

/**
 * 1c-7: bảng hành động `/wp/accounts/:id/actions/:action` - CÙNG danh sách
 * đóng và cùng tên như zca-bridge (`src/zalo/actions.ts`, D-H5) để WP không
 * phải học vocabulary thứ hai. Cell chỉ kiểm request hợp lệ + phiên sống +
 * Zalo có làm thật không; QUYỀN (ai được kick, ai được đổi tên nhóm) là việc
 * của WP/Bot Studio.
 *
 * Zalo từ chối IM LẶNG ở nhiều chỗ (bài học Libe): remove/add member trả
 * `errorMembers`, review trả map trạng thái, deputy/blocked trả rỗng ⇒ những
 * ca không ném lỗi nhưng không xác minh được báo `unverified: true`.
 */

export type ActionScope = "thread" | "group" | "account";
export type ActionSpec = { scope: ActionScope; destructive: boolean };

export const ACTION_SPECS: Record<string, ActionSpec> = {
  react: { scope: "thread", destructive: false },
  send_sticker: { scope: "thread", destructive: false },
  typing: { scope: "thread", destructive: false },
  mark_seen: { scope: "thread", destructive: false },
  undo: { scope: "thread", destructive: false },
  create_poll: { scope: "group", destructive: false },
  lock_poll: { scope: "account", destructive: false },
  list_pending_members: { scope: "group", destructive: false },
  get_group_admins: { scope: "group", destructive: false },
  kick_member: { scope: "group", destructive: true },
  transfer_group_owner: { scope: "group", destructive: true },
  set_group_deputy: { scope: "group", destructive: true },
  review_pending_member: { scope: "group", destructive: true },
  set_member_blocked: { scope: "group", destructive: true },
  set_invite_link: { scope: "group", destructive: true },
  rename_group: { scope: "group", destructive: true },
  change_group_avatar: { scope: "group", destructive: true },
  pin_note: { scope: "group", destructive: true },
  create_group: { scope: "account", destructive: true },
  add_group_members: { scope: "group", destructive: true },
};

export const ACTION_NAMES = Object.keys(ACTION_SPECS);
export const REACTION_KEYS = Object.keys(REACTION_ICONS);

export class ActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus: 400 | 404 | 409 | 422 | 502 = 422,
  ) {
    super(message);
    this.name = "ActionError";
  }
}

const UID_RE = /^\d{3,32}$/;

function str(v: unknown, max = 500): string {
  return typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "";
}
function bool(v: unknown): boolean | null {
  if (v === true || v === 1 || v === "1" || v === "true") return true;
  if (v === false || v === 0 || v === "0" || v === "false") return false;
  return null;
}
function uid(v: unknown, field: string): string {
  const s = str(v, 64);
  if (!UID_RE.test(s)) throw new ActionError("invalid_param", `${field} must be a Zalo uid`, 400);
  return s;
}
function uidList(v: unknown, field: string, max: number): string[] {
  if (!Array.isArray(v) || v.length === 0) throw new ActionError("invalid_param", `${field} must be a non-empty array`, 400);
  if (v.length > max) throw new ActionError("invalid_param", `${field} allows at most ${max} uids`, 400);
  return [...new Set(v.map((x) => uid(x, field)))];
}
function required(v: unknown, field: string, max = 500): string {
  const s = str(v, max);
  if (!s) throw new ActionError("invalid_param", `${field} is required`, 400);
  return s;
}
function requiredBool(v: unknown, field: string): boolean {
  const b = bool(v);
  if (b === null) throw new ActionError("invalid_param", `${field} must be boolean`, 400);
  return b;
}

export type ActionTarget = { threadId: string; kind: ThreadType };
export type ActionParams = Record<string, unknown>;

/** Kiểm tham số theo từng action - ném ActionError 400 khi thiếu/sai */
export function parseActionParams(name: string, body: Record<string, unknown>): ActionParams {
  switch (name) {
    case "react": {
      const reaction = required(body.reaction, "reaction", 32).toLowerCase();
      if (!isReactionIconKey(reaction)) throw new ActionError("invalid_param", `reaction must be one of ${REACTION_KEYS.join(", ")}`, 400);
      return { reaction, msg_id: required(body.msg_id, "msg_id", 64), cli_msg_id: str(body.cli_msg_id, 64) };
    }
    case "send_sticker": {
      const id = Number(body.sticker_id);
      if (!Number.isInteger(id) || id <= 0) throw new ActionError("invalid_param", "sticker_id is required", 400);
      return { sticker_id: id, cate_id: Number(body.cate_id) || 0, type: Number(body.type) || 0, keyword: str(body.keyword, 64) };
    }
    case "typing":
      return {};
    case "mark_seen": {
      if (!Array.isArray(body.msg_ids) || body.msg_ids.length === 0) throw new ActionError("invalid_param", "msg_ids is required", 400);
      return { msg_ids: body.msg_ids.slice(0, 200).map((m) => str(m, 64)).filter(Boolean) };
    }
    case "undo":
      return { msg_id: required(body.msg_id, "msg_id", 64), cli_msg_id: required(body.cli_msg_id, "cli_msg_id", 64) };
    case "create_poll": {
      const question = required(body.question, "question", 500);
      const options = Array.isArray(body.options) ? body.options.map((o) => str(o, 200)).filter(Boolean) : [];
      if (options.length < 2 || options.length > 20) throw new ActionError("invalid_param", "options needs 2..20 items", 400);
      return {
        question,
        options,
        allow_multi_choices: bool(body.allow_multi_choices) ?? false,
        is_anonymous: bool(body.is_anonymous) ?? false,
        expired_minutes: Number(body.expired_minutes) > 0 ? Number(body.expired_minutes) : 0,
      };
    }
    case "lock_poll": {
      const id = Number(body.poll_id);
      if (!Number.isInteger(id) || id <= 0) throw new ActionError("invalid_param", "poll_id is required", 400);
      return { poll_id: id };
    }
    case "list_pending_members":
    case "get_group_admins":
      return {};
    case "kick_member":
      return { user_id: uid(body.user_id, "user_id") };
    case "transfer_group_owner":
      return { user_id: uid(body.user_id, "user_id") };
    case "set_group_deputy":
      return { user_id: uid(body.user_id, "user_id"), is_deputy: requiredBool(body.is_deputy, "is_deputy") };
    case "review_pending_member":
      return { user_ids: uidList(body.user_ids ?? [body.user_id], "user_ids", 50), approve: requiredBool(body.approve, "approve") };
    case "set_member_blocked":
      return { user_id: uid(body.user_id, "user_id"), blocked: requiredBool(body.blocked, "blocked") };
    case "set_invite_link":
      return { enabled: requiredBool(body.enabled, "enabled") };
    case "rename_group":
      return { name: required(body.name, "name", 100) };
    case "change_group_avatar": {
      const url = required(body.image_url, "image_url", 2048);
      if (!/^https?:\/\//i.test(url)) throw new ActionError("invalid_param", "image_url must be http(s)", 400);
      return { image_url: url };
    }
    case "pin_note":
      return { title: required(body.title, "title", 500) };
    case "create_group":
      return { name: str(body.name, 100), member_ids: uidList(body.member_ids, "member_ids", 100) };
    case "add_group_members":
      return { member_ids: uidList(body.member_ids, "member_ids", 100) };
    default:
      throw new ActionError("unknown_action", `unknown action: ${name}`, 404);
  }
}

/** Chạy MỘT action trên phiên sống. Trả object gộp vào response `{ok, success, action, …}`. */
export async function runZaloAction(
  api: API,
  name: string,
  p: ActionParams,
  target: ActionTarget,
): Promise<Record<string, unknown>> {
  switch (name) {
    case "react": {
      const icon = REACTION_ICONS[p.reaction as keyof typeof REACTION_ICONS]?.zalo ?? Reactions.HEART;
      const r = await api.addReaction(icon, {
        data: { msgId: String(p.msg_id), cliMsgId: String(p.cli_msg_id ?? "") },
        threadId: target.threadId,
        type: target.kind,
      });
      return { msg_ids: (r as { msgIds?: unknown }).msgIds ?? [] };
    }
    case "send_sticker": {
      const r = await api.sendSticker(
        { id: Number(p.sticker_id), cateId: Number(p.cate_id), type: Number(p.type) },
        target.threadId,
        target.kind,
      );
      return { message_id: String((r as { msgId?: unknown }).msgId ?? "") };
    }
    case "typing":
      await api.sendTypingEvent(target.threadId, target.kind);
      return {};
    case "mark_seen": {
      // zca-js sendSeenEvent cần mảng tin {msgId, cliMsgId, uidFrom, idTo, msgType, st, at, cmd, ts}
      // - cell không giữ đủ ngữ cảnh cho tin do WP nêu tên; báo unverified thay vì bịa.
      return { unverified: true, note: "mark_seen cần ngữ cảnh tin gốc; cell tự gửi seen khi bot xử lý lượt" };
    }
    case "undo":
      await api.undo({ msgId: String(p.msg_id), cliMsgId: String(p.cli_msg_id) }, target.threadId, target.kind);
      return {};
    case "create_poll": {
      const r = await api.createPoll(
        {
          question: String(p.question),
          options: p.options as string[],
          allowMultiChoices: Boolean(p.allow_multi_choices),
          isAnonymous: Boolean(p.is_anonymous),
          expiredTime: Number(p.expired_minutes) > 0 ? Date.now() + Number(p.expired_minutes) * 60_000 : 0,
        },
        target.threadId,
      );
      return { poll_id: (r as { poll_id?: unknown }).poll_id ?? null };
    }
    case "lock_poll":
      await api.lockPoll(Number(p.poll_id));
      return {};
    case "list_pending_members": {
      const r = (await api.getPendingGroupMembers(target.threadId)) as { users?: unknown[]; time?: unknown };
      return { members: r.users ?? [] };
    }
    case "get_group_admins": {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const info: any = await api.getGroupInfo(target.threadId);
      const g = info?.gridInfoMap?.[target.threadId] ?? {};
      return { creator_id: g.creatorId ?? null, admin_ids: g.adminIds ?? [], name: g.name ?? "", total_member: g.totalMember ?? null };
    }
    case "kick_member": {
      const r = (await api.removeUserFromGroup(String(p.user_id), target.threadId)) as { errorMembers?: string[] };
      const failed = r?.errorMembers ?? [];
      if (failed.includes(String(p.user_id))) throw new ActionError("provider_rejected", "Zalo từ chối kick thành viên này", 502);
      return { error_members: failed };
    }
    case "transfer_group_owner":
      await api.changeGroupOwner(String(p.user_id), target.threadId);
      return { unverified: true };
    case "set_group_deputy":
      if (p.is_deputy) await api.addGroupDeputy(String(p.user_id), target.threadId);
      else await api.removeGroupDeputy(String(p.user_id), target.threadId);
      return { unverified: true };
    case "review_pending_member": {
      const r = (await api.reviewPendingMemberRequest(
        { members: p.user_ids as string[], isApprove: Boolean(p.approve) },
        target.threadId,
      )) as Record<string, unknown>;
      return { result: r };
    }
    case "set_member_blocked":
      if (p.blocked) await api.addGroupBlockedMember(String(p.user_id), target.threadId);
      else await api.removeGroupBlockedMember(String(p.user_id), target.threadId);
      return { unverified: true };
    case "set_invite_link": {
      if (p.enabled) {
        const r = (await api.enableGroupLink(target.threadId)) as { link?: unknown };
        return { link: r?.link ?? null };
      }
      await api.disableGroupLink(target.threadId);
      return {};
    }
    case "rename_group":
      await api.changeGroupName(String(p.name), target.threadId);
      return {};
    case "change_group_avatar": {
      const file = await downloadFromPublicUrl(String(p.image_url), { maxBytes: 8 * 1024 * 1024, timeoutMs: 20_000 });
      if (!file) throw new ActionError("invalid_param", "không tải được ảnh", 400);
      await withTempFile(file.fileName || "avatar.jpg", file.data, (fp) => api.changeGroupAvatar(fp, target.threadId));
      return {};
    }
    case "pin_note":
      await api.createNote({ title: String(p.title), pinAct: true }, target.threadId);
      return {};
    case "create_group": {
      const r = (await api.createGroup({ name: String(p.name || ""), members: p.member_ids as string[] })) as {
        groupId?: string;
        errorMembers?: string[];
        sucessMembers?: string[];
      };
      return { group_id: r.groupId ?? null, error_members: r.errorMembers ?? [], success_members: r.sucessMembers ?? [] };
    }
    case "add_group_members": {
      const r = (await api.addUserToGroup(p.member_ids as string[], target.threadId)) as { errorMembers?: string[] };
      return { error_members: r?.errorMembers ?? [] };
    }
    default:
      throw new ActionError("unknown_action", `unknown action: ${name}`, 404);
  }
}

export { ThreadType };
