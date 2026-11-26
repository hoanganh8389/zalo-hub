// [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7/8/9/13 — POST /wp/channel/v1/commands: lệnh bizcity_channel_command@1 (0.2) của Open CRM,
// Hub chuyển NGUYÊN VĂN (D018-1) kèm X-BizCity-Account-Id (id tài khoản trên cell — Hub đổi từ cellRef, D018-3). Sau requireService + requireTenant như mọi /wp/*.
//   message.send ⇒ lõi /wp/outbound (performOutbound: chống trùng theo Idempotency-Key, hàng gửi, origin "cake") ⇒ delivery.updated (sent / failed, hints.commandKey)
//   message.revoke / reaction.add ⇒ runZaloAction (undo / react; cliMsgId lấy từ tin vọng của chính mình) — thu hồi xong ⇒ touch revoked
//   directory.sync ⇒ bạn bè + nhóm (tên, ẢNH; KHÔNG lấy SĐT) ⇒ profile.updated / thread.updated backfill — tối đa 1 lần / số / ngày (Zalo coi gọi danh sách lớn là bất thường)
//   contact.find ⇒ lookupPhoneOnZalo (trần / ngày + đệm sẵn có) ⇒ profile.updated có hints.phone
//   account.test ⇒ phiên còn sống ⇒ 202. Trả 202 ngay khi nhận; việc gửi chạy nền, kết quả về Cake bằng bizcity_touch@1 qua outbox (có thử lại).
import { Hono, type Context } from "hono";
import { ThreadType } from "zca-js";
import { z } from "zod";
import type { AccountConfig } from "../../config/account-store.js";
import { emitHubEvent } from "../../hub-sink/hub-sink.js";
import { buildDeliveryTouch, buildProfileTouch, buildRevokeTouch, buildThreadInfoTouch } from "../../hub-sink/bizcity-touch.js";
import { lookupPhoneOnZalo, zaloFinder } from "../../outreach/phone-lookup.js";
import { createLogger } from "../../shared/logger.js";
import { waitForCliMsgId } from "../../zalo/self-echo-registry.js";
import { REACTION_ICONS } from "../../zalo/reaction-icons.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";
import { runZaloAction } from "../zalo-actions.js";
import { performOutbound } from "./outbound.js";

const log = createLogger("channel-commands");

/** Phần cell cần của bizcity_channel_command@1 (khuôn đầy đủ do Cake kiểm trước khi gửi; cell kiểm lại những gì nó dùng). */
const CommandSchema = z.object({
  contract: z.literal("bizcity_channel_command@1"),
  operation: z.enum(["message.send", "message.revoke", "reaction.add", "directory.sync", "contact.find", "account.test", "comment.reply", "comment.private_reply", "thread.mark_read", "history.sync"]),
  idempotencyKey: z.string().min(1).max(191),
  channel: z.string(),
  target: z.object({ externalThreadId: z.string().nullable(), externalMessageId: z.string().nullable().optional() }).passthrough(),
  content: z.object({ text: z.string().nullable(), attachments: z.array(z.object({ ref: z.string(), name: z.string().optional() }).passthrough()).default([]) }).passthrough(),
  options: z.object({ quoteExternalMessageId: z.string().nullable().optional(), reaction: z.string().optional(), phone: z.string().optional() }).passthrough(),
}).passthrough();
type Command = z.infer<typeof CommandSchema>;

const own = (acc: AccountConfig) => ({ ownUid: (acc.platform === "facebook_personal" ? acc.fbUid : acc.zaloUid) || acc.id, label: acc.label });
const chanOf = (acc: AccountConfig) => (acc.platform === "facebook_personal" ? "facebook_personal" : "zalo_personal") as "zalo_personal" | "facebook_personal";
const EMOJI_KEY = Object.fromEntries(Object.entries(REACTION_ICONS).map(([k, v]) => [v.emoji, k]));
const DIRECTORY_MIN_MS = 24 * 3_600_000;
const lastDirectory = new Map<string, number>();
export const resetCakeDirectoryGuard = () => lastDirectory.clear();

/** Nhóm hay 1-1: Cake không gửi loại hội thoại trong lệnh ⇒ id nhóm Zalo nằm trong danh sách nhóm của nick. */
async function kindOf(acc: AccountConfig, threadId: string): Promise<"dm" | "group_thread"> {
  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api || acc.platform === "facebook_personal") return "dm";
  try { return Object.keys((await api.getAllGroups())?.gridVerMap ?? {}).includes(threadId) ? "group_thread" : "dm"; } catch { return "dm"; }
}

async function doSend(c: Context<WpEnv>, acc: AccountConfig, cmd: Command): Promise<void> {
  const threadId = cmd.target.externalThreadId!;
  const kind = await kindOf(acc, threadId);
  const res = await performOutbound(c, {
    account_id: acc.id, recipient: threadId, text: cmd.content.text ?? "", thread_kind: kind === "group_thread" ? "group" : "user",
    attachments: cmd.content.attachments.map((a) => ({ url: a.ref, name: a.name ?? "" })), idempotency_key: cmd.idempotencyKey, origin: "cake",
  });
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; message_id?: string | null; code?: string; error?: string };
  if (j.code === "idempotency_in_progress") return; // lần trước còn đang gửi ⇒ nó tự báo
  const r = j.ok ? { status: "sent" as const, msgId: j.message_id ?? null } : { status: "failed" as const, errorCode: String(j.code ?? j.error ?? res.status) };
  await emitHubEvent(acc.id, { event: "bizcity_touch", ...buildDeliveryTouch(chanOf(acc), own(acc), threadId, kind, cmd.idempotencyKey, r) });
}

async function doRevokeOrReact(acc: AccountConfig, cmd: Command): Promise<void> {
  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) return;
  const threadId = cmd.target.externalThreadId!, msgId = cmd.target.externalMessageId!;
  const kind = await kindOf(acc, threadId);
  const target = { threadId, kind: kind === "group_thread" ? ThreadType.Group : ThreadType.User };
  if (cmd.operation === "reaction.add") {
    await runZaloAction(api, "react", { reaction: EMOJI_KEY[cmd.options.reaction ?? ""] ?? "heart", msg_id: msgId, cli_msg_id: "" }, target);
    return;
  }
  const cli = await waitForCliMsgId(acc.id, msgId, 5_000);
  if (!cli) { log.warn({ accountId: acc.id }, "Không có cliMsgId của tin cần thu hồi (tin cũ / mất tiếng vọng) - không thu hồi được"); return; }
  await runZaloAction(api, "undo", { msg_id: msgId, cli_msg_id: cli }, target);
  await emitHubEvent(acc.id, { event: "bizcity_touch", ...buildRevokeTouch(chanOf(acc), own(acc), threadId, kind, msgId) });
}

async function doDirectory(acc: AccountConfig): Promise<void> {
  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) return;
  const o = own(acc);
  const friends = await api.getAllFriends();
  for (const u of (Array.isArray(friends) ? friends : []).slice(0, 5000)) {
    const uid = String(u.userId ?? "");
    if (!/^\d{3,32}$/.test(uid)) continue;
    await emitHubEvent(acc.id, { event: "bizcity_touch", ...buildProfileTouch("zalo_personal", o, { uid, name: String(u.displayName || u.zaloName || ""), avatar: String(u.avatar ?? "") || null }) });
  }
  const ids = Object.keys((await api.getAllGroups())?.gridVerMap ?? {}).slice(0, 1000);
  for (let i = 0; i < ids.length; i += 50) {
    const info = await api.getGroupInfo(ids.slice(i, i + 50));
    for (const [gid, g] of Object.entries(info?.gridInfoMap ?? {}) as [string, { name?: unknown; avt?: unknown; fullAvt?: unknown; totalMember?: unknown }][]) {
      await emitHubEvent(acc.id, { event: "bizcity_touch", ...buildThreadInfoTouch("zalo_personal", o, { gid, name: String(g?.name ?? ""), avatar: String(g?.fullAvt || g?.avt || "") || null, members: Number(g?.totalMember ?? 0) || null }) });
    }
  }
}

async function doFind(acc: AccountConfig, phone: string): Promise<void> {
  const api = wpRuntime().getRunningAccountApi(acc.id);
  if (!api) return;
  const r = await lookupPhoneOnZalo({ accountId: acc.id, phoneDigits: phone.replace(/\D/g, ""), now: new Date() }, zaloFinder(api));
  if (r.status !== "found") { log.info({ accountId: acc.id, status: r.status }, "Tìm theo SĐT cho Open CRM không ra người"); return; }
  await emitHubEvent(acc.id, { event: "bizcity_touch", ...buildProfileTouch("zalo_personal", own(acc), { uid: r.hit.uid, name: r.hit.name, phone }) });
}

const runInBackground = (what: string, accountId: string, p: Promise<void>) => void p.catch((err) => log.warn({ accountId, what, err: err instanceof Error ? err.message : String(err) }, "Lệnh Open CRM lỗi khi chạy nền"));

export const channelCommandRoutes = new Hono<WpEnv>().post("/channel/v1/commands", async (c) => {
  const parsed = CommandSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return fail(c, 400, "invalid_command", "Thân không đúng bizcity_channel_command@1", parsed.error.issues[0]?.path.join(".") ?? "");
  const cmd = parsed.data;
  const acc = await accountOfTenant(c, (c.req.header("x-bizcity-account-id") ?? "").trim());
  if (!acc) return notFoundAccount(c);
  if (cmd.channel !== chanOf(acc)) return fail(c, 400, "channel_mismatch", `Tài khoản này là ${chanOf(acc)}, lệnh gửi cho ${cmd.channel}`);
  const zaloOnly = ["message.revoke", "reaction.add", "directory.sync", "contact.find"].includes(cmd.operation);
  if (zaloOnly && acc.platform === "facebook_personal") return fail(c, 400, "operation_unsupported", `${cmd.operation} chưa hỗ trợ Facebook cá nhân`, "KN-CAP-2: Cake chỉ hiện nút theo capabilities");
  const running = acc.platform === "facebook_personal" || Boolean(wpRuntime().getRunningAccountApi(acc.id));
  if (!running) return c.json({ ok: false, code: "no_session", error: "no_session" }, 409);

  switch (cmd.operation) {
    case "account.test":
      return c.json({ accepted: true }, 202);
    case "message.send":
      if (!cmd.target.externalThreadId) return fail(c, 400, "invalid_command", "message.send cần target.externalThreadId");
      runInBackground("message.send", acc.id, doSend(c, acc, cmd));
      return c.json({ accepted: true }, 202);
    case "message.revoke":
    case "reaction.add":
      if (!cmd.target.externalThreadId || !cmd.target.externalMessageId) return fail(c, 400, "invalid_command", `${cmd.operation} cần externalThreadId + externalMessageId`);
      runInBackground(cmd.operation, acc.id, doRevokeOrReact(acc, cmd));
      return c.json({ accepted: true }, 202);
    case "directory.sync": {
      const last = lastDirectory.get(acc.id) ?? 0;
      if (Date.now() - last < DIRECTORY_MIN_MS) return fail(c, 429, "too_soon", "Mỗi số đồng bộ danh bạ tối đa 1 lần / ngày", new Date(last + DIRECTORY_MIN_MS).toISOString());
      lastDirectory.set(acc.id, Date.now());
      runInBackground("directory.sync", acc.id, doDirectory(acc));
      return c.json({ accepted: true }, 202);
    }
    case "contact.find":
      if (!cmd.options.phone) return fail(c, 400, "invalid_command", "contact.find cần options.phone");
      runInBackground("contact.find", acc.id, doFind(acc, cmd.options.phone));
      return c.json({ accepted: true }, 202);
    default:
      return fail(c, 400, "operation_unsupported", `${cmd.operation} chưa làm ở cell (PHASE-018)`);
  }
});
