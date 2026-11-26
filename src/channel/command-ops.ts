// [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — phần THỰC HIỆN lệnh bizcity_channel_command@1 dùng CHUNG cho cell đầy đủ
// (wp-surface/routes/channel-commands.ts, phát qua hub-sink) và máy kết nối gọn (connector/, phát thẳng Cake) — một mã kênh (KN-CAP-1).
// Mô-đun NHẸ: không import hub-sink / agent / brain; nơi gọi truyền `emit` (đưa touch kết quả đi đâu).
import { createHash } from "node:crypto";
import { ThreadType, type API } from "zca-js";
import type { AccountConfig } from "../config/account-store.js";
import { buildDeliveryTouch, buildProfileTouch, buildRevokeTouch, buildThreadInfoTouch, type BizcityTouchWire } from "../hub-sink/bizcity-touch.js";
import { beginOwnSend, recordOutboundOrigin } from "../hub-sink/outbound-origin-registry.js";
import { enqueueSend } from "../middleware/rate-limiter.js";
import { lookupPhoneOnZalo, zaloFinder } from "../outreach/phone-lookup.js";
import { createLogger } from "../shared/logger.js";
import { claimOutbound, completeOutbound, failOutbound } from "../wp-surface/outbound-idempotency-store.js";
import { runZaloAction } from "../wp-surface/zalo-actions.js";
import { REACTION_ICONS } from "../zalo/reaction-icons.js";
import { waitForCliMsgId } from "../zalo/self-echo-registry.js";

const log = createLogger("command-ops");

export type Emit = (accountId: string, touch: BizcityTouchWire) => Promise<unknown>;
export type CommandLike = {
  operation: string; idempotencyKey: string; channel: string;
  target: { externalThreadId: string | null; externalMessageId?: string | null };
  content: { text: string | null; attachments?: { ref: string; name?: string }[] };
  options: { reaction?: string; phone?: string; quoteExternalMessageId?: string | null };
};

export const own = (acc: AccountConfig) => ({ ownUid: (acc.platform === "facebook_personal" ? acc.fbUid : acc.zaloUid) || acc.id, label: acc.label });
export const chanOf = (acc: AccountConfig) => (acc.platform === "facebook_personal" ? "facebook_personal" : "zalo_personal") as "zalo_personal" | "facebook_personal";
const EMOJI_KEY = Object.fromEntries(Object.entries(REACTION_ICONS).map(([k, v]) => [v.emoji, k]));

/** Nhóm hay 1-1: lệnh không mang loại hội thoại ⇒ id nhóm Zalo nằm trong danh sách nhóm của nick. */
export async function kindOf(api: API | undefined, acc: AccountConfig, threadId: string): Promise<"dm" | "group_thread"> {
  if (!api || acc.platform === "facebook_personal") return "dm";
  try { return Object.keys((await api.getAllGroups())?.gridVerMap ?? {}).includes(threadId) ? "group_thread" : "dm"; } catch { return "dm"; }
}

/** Gửi GỌN (máy kết nối): chống trùng theo Idempotency-Key, cùng hàng gửi của thread, ghi nguồn gốc "cake" ⇒ delivery.updated. Chỉ chữ (tệp: đợt sau). */
export async function sendLight(api: API, tenantId: number, acc: AccountConfig, cmd: CommandLike, emit: Emit): Promise<void> {
  const threadId = cmd.target.externalThreadId!;
  const kind = await kindOf(api, acc, threadId);
  const text = cmd.content.text ?? "";
  const hash = createHash("sha256").update(JSON.stringify({ a: acc.id, threadId, text })).digest("hex");
  const claim = await claimOutbound(tenantId, acc.id, cmd.idempotencyKey, hash);
  const report = (r: { status: "sent" | "failed"; msgId?: string | null; errorCode?: string }) => emit(acc.id, buildDeliveryTouch(chanOf(acc), own(acc), threadId, kind, cmd.idempotencyKey, r));
  if (claim.status === "in_progress") return;
  if (claim.status === "conflict") { await report({ status: "failed", errorCode: "idempotency_conflict" }); return; }
  if (claim.status === "replayed") { await report({ status: "sent", msgId: String((claim.response as { message_id?: unknown }).message_id ?? "") || null }); return; }
  const done = beginOwnSend(acc.id, threadId);
  try {
    const r = (await enqueueSend(`${acc.id}:${threadId}`, () => api.sendMessage({ msg: text }, threadId, kind === "group_thread" ? ThreadType.Group : ThreadType.User))) as { message?: { msgId?: unknown } };
    const msgId = r?.message?.msgId != null ? String(r.message.msgId) : "";
    if (msgId) recordOutboundOrigin(acc.id, msgId, "cake");
    await completeOutbound(claim.id, { ok: true, message_id: msgId || null });
    await report({ status: "sent", msgId: msgId || null });
  } catch (err) {
    await failOutbound(claim.id);
    await report({ status: "failed", errorCode: err instanceof Error ? err.message.slice(0, 60) : "send_failed" });
  } finally { done(); }
}

/** Thả tim / thu hồi (cliMsgId lấy từ tin vọng của chính mình — tin cũ quá ⇒ không thu hồi được, ghi log). */
export async function revokeOrReact(api: API, acc: AccountConfig, cmd: CommandLike, emit: Emit): Promise<void> {
  const threadId = cmd.target.externalThreadId!, msgId = cmd.target.externalMessageId!;
  const kind = await kindOf(api, acc, threadId);
  const target = { threadId, kind: kind === "group_thread" ? ThreadType.Group : ThreadType.User };
  if (cmd.operation === "reaction.add") {
    await runZaloAction(api, "react", { reaction: EMOJI_KEY[cmd.options.reaction ?? ""] ?? "heart", msg_id: msgId, cli_msg_id: "" }, target);
    return;
  }
  const cli = await waitForCliMsgId(acc.id, msgId, 5_000);
  if (!cli) { log.warn({ accountId: acc.id }, "Không có cliMsgId của tin cần thu hồi (tin cũ / mất tiếng vọng) - không thu hồi được"); return; }
  await runZaloAction(api, "undo", { msg_id: msgId, cli_msg_id: cli }, target);
  await emit(acc.id, buildRevokeTouch(chanOf(acc), own(acc), threadId, kind, msgId));
}

const DIRECTORY_MIN_MS = 24 * 3_600_000;
const lastDirectory = new Map<string, number>();
export const resetDirectoryGuard = () => lastDirectory.clear();
/** Giới hạn 1 lần / số / ngày (Zalo coi gọi danh sách lớn là bất thường). Trả mốc được chạy lại khi đang bị chặn. */
export function directoryGuard(accountId: string, now = Date.now()): { ok: true } | { ok: false; retryAt: string } {
  const last = lastDirectory.get(accountId) ?? 0;
  if (now - last < DIRECTORY_MIN_MS) return { ok: false, retryAt: new Date(last + DIRECTORY_MIN_MS).toISOString() };
  lastDirectory.set(accountId, now);
  return { ok: true };
}

/** Bạn bè (tên + ảnh, KHÔNG SĐT) + nhóm (tên / ảnh / số thành viên) ⇒ profile.updated / thread.updated backfill. */
export async function directorySync(api: API, acc: AccountConfig, emit: Emit): Promise<void> {
  const o = own(acc);
  const friends = await api.getAllFriends();
  for (const u of (Array.isArray(friends) ? friends : []).slice(0, 5000)) {
    const uid = String(u.userId ?? "");
    if (!/^\d{3,32}$/.test(uid)) continue;
    await emit(acc.id, buildProfileTouch("zalo_personal", o, { uid, name: String(u.displayName || u.zaloName || ""), avatar: String(u.avatar ?? "") || null }));
  }
  const ids = Object.keys((await api.getAllGroups())?.gridVerMap ?? {}).slice(0, 1000);
  for (let i = 0; i < ids.length; i += 50) {
    const info = await api.getGroupInfo(ids.slice(i, i + 50));
    for (const [gid, g] of Object.entries(info?.gridInfoMap ?? {}) as [string, { name?: unknown; avt?: unknown; fullAvt?: unknown; totalMember?: unknown }][]) {
      await emit(acc.id, buildThreadInfoTouch("zalo_personal", o, { gid, name: String(g?.name ?? ""), avatar: String(g?.fullAvt || g?.avt || "") || null, members: Number(g?.totalMember ?? 0) || null }));
    }
  }
}

/** Tìm theo SĐT (trần / ngày + đệm sẵn có) ⇒ profile.updated có hints.phone. */
export async function findByPhone(api: API, acc: AccountConfig, phone: string, emit: Emit): Promise<void> {
  const r = await lookupPhoneOnZalo({ accountId: acc.id, phoneDigits: phone.replace(/\D/g, ""), now: new Date() }, zaloFinder(api));
  if (r.status !== "found") { log.info({ accountId: acc.id, status: r.status }, "Tìm theo SĐT không ra người"); return; }
  await emit(acc.id, buildProfileTouch("zalo_personal", own(acc), { uid: r.hit.uid, name: r.hit.name, phone }));
}
