// [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — Facebook cá nhân trong máy kết nối gọn (fbchat-v2 qua bridge Go, một tiến trình / nick; vòng đời ở facebook/fb-account-manager).
// Tin vào: bridge ⇒ parse ⇒ chống phát lại ⇒ bizcity_touch ⇒ outbox ⇒ Cake. KHÔNG đi facebook/fb-inbound.ts (nó phát qua hub-sink); lệnh ra dùng chung sendFbOutbound của cell.
// Chỉ chữ, 1-1 (nhóm / tệp Facebook: hợp đồng KN-CAP-2 báo không hỗ trợ). Mật khẩu / mã chỉ đi qua thân MỘT yêu cầu, không ghi log.
import { z } from "zod";
import { env } from "../config/env.js";
import { getAccount, setAccountStatus, type AccountConfig } from "../config/account-store.js";
import { buildDeliveryTouch, buildFbTouch } from "../hub-sink/bizcity-touch.js";
import { hashIdentifier } from "../hub-sink/hub-client.js";
import { recordOutboundOrigin, takeOutboundOrigin, whenOwnSendsSettle } from "../hub-sink/outbound-origin-registry.js";
import { chanOf, own, type CommandLike } from "../channel/command-ops.js";
import { setFbInboundHandler, startAllFbAccounts, stopAllFbAccounts } from "../facebook/fb-account-manager.js";
import { claimFbInbound, donCu } from "../facebook/fb-seen.js";
import { macDinhFbLoginDeps } from "../facebook/fb-login-deps.js";
import { chuanHoaCookieFb } from "../facebook/fb-cookie-import.js";
import { buildFbInboundForward } from "../facebook/fb-message-parser.js";
import { sendFbOutbound } from "../facebook/fb-outbound.js";
import { cancelFbLogin, fbLoginStatus, setFbLoginDeps, startFbLogin, submitFbLogin, waitFbLogin } from "../facebook/fb-login-registry.js";
import type { FbBridgeEvent } from "../facebook/fb-rpc-process.js";
import { rememberFbThread } from "../facebook/fb-threads.js";
import { createLogger } from "../shared/logger.js";
import { CONNECTOR_TENANT, queueTouch } from "./cake-sink.js";

const log = createLogger("connector-fb");

/** Một sự kiện từ bridge ⇒ touch (khách ⇒ message.received; chủ gõ trên máy ⇒ message.sent; tin của lệnh Cake vọng về ⇒ bỏ). */
export async function onFbEvent(accountId: string, e: FbBridgeEvent): Promise<"queued" | "duplicate" | "skipped"> {
  const acc = await getAccount(accountId);
  if (!acc || acc.platform !== "facebook_personal") return "skipped";
  const ev = buildFbInboundForward({ id: acc.id, label: acc.label, fbUid: acc.fbUid }, e, env.CELL_ID, "");
  if (!ev) return "skipped";
  if (!(await claimFbInbound(CONNECTOR_TENANT, accountId, ev.message_id))) return "duplicate";
  const chatJid = String((e.data as { chatJid?: string } | undefined)?.chatJid ?? "");
  await rememberFbThread(CONNECTOR_TENANT, accountId, ev.thread_id, ev.e2ee === true, chatJid).catch(() => undefined);
  if (ev.is_self === 1) {
    await whenOwnSendsSettle(accountId, ev.thread_id); // đợi lần gửi của mình xong để biết msgId ⇒ phân biệt tin của lệnh Cake với chủ gõ trên điện thoại
    const o = takeOutboundOrigin(accountId, ev.message_id);
    if (o === "cake") return "skipped";
    if (o === "crm") ev.origin = "crm";
  }
  ev.trace_id = hashIdentifier(`${accountId}:${ev.message_id}`);
  await queueTouch(accountId, buildFbTouch({ id: acc.id, label: acc.label, fbUid: acc.fbUid }, ev));
  void donCu();
  return "queued";
}

/** Cắm đường tin vào + luồng đăng nhập của máy kết nối, rồi bật các nick đã có phiên. Facebook tắt (FB_PERSONAL_ENABLED) ⇒ không làm gì. */
export async function startFb(): Promise<void> {
  if (!env.FB_PERSONAL_ENABLED) return;
  setFbInboundHandler((id, e) => { void onFbEvent(id, e).catch((err) => log.warn({ accountId: id, err: String(err) }, "Không đổi được tin Facebook thành touch")); });
  setFbLoginDeps(macDinhFbLoginDeps);
  await startAllFbAccounts();
}
export const stopFb = () => stopAllFbAccounts();

const LoginBody = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), identifier: z.string().min(3).max(200), password: z.string().min(1).max(200) }),
  z.object({ action: z.literal("submit"), input: z.record(z.string().max(64), z.string().max(200)).refine((o) => Object.keys(o).length > 0) }),
  z.object({ action: z.literal("wait") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("cookies"), cookies: z.record(z.string().max(16), z.string().max(700)) }), // đường dự phòng khi Facebook từ chối mật khẩu
]);

export type FbLoginResult = { status: number; body: Record<string, unknown> };
const err = (status: number, code: string, message: string): FbLoginResult => ({ status, body: { ok: false, error: { code, message } } });

/** Một bước đăng nhập Facebook (cùng hợp đồng với /wp/accounts/:id/fb-login của cell). Không trả lại `issues` của zod (có thể chứa mật khẩu). */
export async function fbLoginStep(acc: AccountConfig, raw: unknown): Promise<FbLoginResult> {
  if (acc.platform !== "facebook_personal") return err(409, "platform_mismatch", "Số Zalo đăng nhập bằng QR");
  if (!env.FB_PERSONAL_ENABLED) return err(409, "platform_disabled", "Máy kết nối chưa bật Facebook cá nhân (FB_PERSONAL_ENABLED=true)");
  const p = LoginBody.safeParse(raw);
  if (!p.success) return err(400, "invalid_body", "Thiếu hoặc sai action / identifier / password / input");
  const b = p.data;
  setFbLoginDeps(macDinhFbLoginDeps);
  if (b.action === "cookies") {
    const ck = chuanHoaCookieFb(b.cookies);
    if (!ck.ok) return { status: 200, body: { ok: true, login: { status: "error", message: ck.message } } };
    if (await macDinhFbLoginDeps.uidTaken(ck.uid, acc.id)) return { status: 200, body: { ok: true, login: { status: "error", message: "Nick Facebook này đã được nối ở số khác (một nick chỉ chạy một phiên)." } } };
    await cancelFbLogin(acc.id);
    await macDinhFbLoginDeps.onSuccess(acc.id, { done: true, uid: ck.uid, cookies: ck.cookies });
    return { status: 200, body: { ok: true, login: { status: "success", uid: ck.uid } } };
  }
  if (b.action === "cancel") { await cancelFbLogin(acc.id); return { status: 200, body: { ok: true, login: { status: "idle" } } }; }
  const login = b.action === "start" ? await startFbLogin(acc.id, { identifier: b.identifier, password: b.password }) : b.action === "submit" ? await submitFbLogin(acc.id, b.input) : await waitFbLogin(acc.id);
  if (login.status === "error") log.warn({ accountId: acc.id, action: b.action }, `fb-login: ${login.message ?? "lỗi"}`);
  if (login.status === "checkpoint") await setAccountStatus(acc.id, "checkpoint");
  return { status: 200, body: { ok: true, login } };
}
export const fbLoginView = (accountId: string) => { setFbLoginDeps(macDinhFbLoginDeps); return fbLoginStatus(accountId) ?? { status: "idle" }; };

/** Lệnh gửi tin Facebook (1-1, chữ): chống trùng + origin "cake" ⇒ tin vọng không phát lại; kết quả ⇒ delivery.updated về Cake. */
export async function sendFb(acc: AccountConfig, cmd: CommandLike): Promise<void> {
  const threadId = cmd.target.externalThreadId!;
  const res = await sendFbOutbound({
    tenantId: CONNECTOR_TENANT, account: acc, recipient: threadId, text: cmd.content.text ?? "", attachmentCount: cmd.content.attachments?.length ?? 0,
    threadKind: "user", idempotencyKey: cmd.idempotencyKey, ...(cmd.options.quoteExternalMessageId ? { replyToId: cmd.options.quoteExternalMessageId } : {}),
  });
  const j = res.body as { ok?: boolean; message_id?: string | null; code?: string; error?: string };
  if (j.code === "idempotency_in_progress") return; // lần trước còn đang gửi ⇒ nó tự báo
  if (j.message_id) recordOutboundOrigin(acc.id, String(j.message_id), "cake");
  const r = j.ok ? { status: "sent" as const, msgId: j.message_id ?? null } : { status: "failed" as const, errorCode: String(j.code ?? j.error ?? res.status) };
  await queueTouch(acc.id, buildDeliveryTouch(chanOf(acc), own(acc), threadId, "dm", cmd.idempotencyKey, r));
}
