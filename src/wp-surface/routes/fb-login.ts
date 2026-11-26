// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z7 (Q017-2 = B) — đăng nhập nick Facebook cá nhân từ Open CRM, qua Hub.
//   POST /wp/accounts/:id/fb-login        {action:"start", identifier, password} | {action:"submit", input:{…}} | {action:"wait"} | {action:"cancel"}
//   GET  /wp/accounts/:id/fb-login-status  lượt gần nhất (không gọi Facebook)
// Trả {ok, login:{status: waiting_approval|need_code|success|checkpoint|error|idle, message?, fields?, uid?}}.
// Mật khẩu / mã: chỉ đi qua body của MỘT request, không ghi audit / log / DB; cookie không bao giờ trả về.
import { Hono } from "hono";
import { z } from "zod";
import { env } from "../../config/env.js";
import { audit } from "../../tenant/audit-log.js";
import { FbLoginFlow } from "../../facebook/fb-login-flow.js";
import {
  cancelFbLogin, fbLoginStatus, setFbLoginDeps, startFbLogin, submitFbLogin, waitFbLogin, type FbLoginDeps,
} from "../../facebook/fb-login-registry.js";
import { saveFbSession } from "../../facebook/fb-session-store.js";
import { chuanHoaCookieFb } from "../../facebook/fb-cookie-import.js";
import { createLogger } from "../../shared/logger.js";
import { fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";

const log = createLogger("fb-login");

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), identifier: z.string().min(3).max(200), password: z.string().min(1).max(200) }),
  z.object({ action: z.literal("submit"), input: z.record(z.string().max(64), z.string().max(200)).refine((o) => Object.keys(o).length > 0) }),
  z.object({ action: z.literal("wait") }),
  z.object({ action: z.literal("cancel") }),
  // [2026-11-26] cookie phiên do người dùng dán (đường dự phòng khi Facebook từ chối mật khẩu: nick không số điện thoại / xác thực). Giá trị cookie không bao giờ vào log / audit / phản hồi.
  z.object({ action: z.literal("cookies"), cookies: z.record(z.string().max(16), z.string().max(700)) }),
]);

export const macDinhFbLoginDeps: FbLoginDeps = {
  newFlow: () => new FbLoginFlow(env.FB_LOGIN_BIN, { onLog: (l) => log.debug(l) }),
  uidTaken: async (uid, accountId) => {
    const { listAccounts } = await import("../../config/account-store.js");
    return (await listAccounts()).some((a) => a.id !== accountId && a.fbUid === uid);
  },
  onSuccess: async (accountId, done) => {
    saveFbSession(accountId, { uid: done.uid, cookies: done.cookies, nativeSession: done.nativeSession, savedAt: new Date().toISOString() });
    const { updateAccount } = await import("../../config/account-store.js");
    await updateAccount(accountId, { fbUid: done.uid, enabled: true });
    // Nối Messenger ở nền: route trả lời ngay, trạng thái nick đi qua /wp/accounts (connected / degraded…)
    const { startFbAccount } = await import("../../facebook/fb-account-manager.js");
    void startFbAccount(accountId).catch((err) => log.warn({ accountId }, `không nối được Messenger: ${(err as Error).message}`));
  },
  now: () => Date.now(),
};
let daCauHinh = false;
function cauHinh(): void {
  if (!daCauHinh) { setFbLoginDeps(macDinhFbLoginDeps); daCauHinh = true; }
}
/** Test tiêm luồng giả. */
export function useFbLoginDeps(d: FbLoginDeps): void { setFbLoginDeps(d); daCauHinh = true; }

export const fbLoginRoutes = new Hono<WpEnv>()
  .post("/accounts/:id/fb-login", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    if (acc.platform !== "facebook_personal") return fail(c, 409, "platform_mismatch", "Số Zalo đăng nhập bằng QR, không qua fb-login");
    if (!env.FB_PERSONAL_ENABLED) return fail(c, 409, "platform_disabled", "Cell này chưa bật Facebook cá nhân");
    const parsed = bodySchema.safeParse(await c.req.json().catch(() => null));
    // Không trả lại `issues` của zod: có thể chứa giá trị mật khẩu
    if (!parsed.success) return fail(c, 400, "invalid_body", "Thiếu hoặc sai action / identifier / password / input");
    cauHinh();
    const b = parsed.data;
    if (b.action === "cookies") {
      const ck = chuanHoaCookieFb(b.cookies);
      if (!ck.ok) {
        await audit({ tenantId: t.keyId, accountId: acc.id, action: `fb_login.cookies.error_${ck.code}`, requestId: t.requestId });
        return c.json({ ok: true, login: { status: "error", message: ck.message } });
      }
      if (await macDinhFbLoginDeps.uidTaken(ck.uid, acc.id)) {
        await audit({ tenantId: t.keyId, accountId: acc.id, action: "fb_login.cookies.error_uid_taken", requestId: t.requestId });
        return c.json({ ok: true, login: { status: "error", message: "Nick Facebook này đã được nối ở nơi khác (một nick Facebook chỉ chạy một phiên)." } });
      }
      await cancelFbLogin(acc.id); // tắt lượt đăng nhập mật khẩu đang dở (nếu có)
      await macDinhFbLoginDeps.onSuccess(acc.id, { done: true, uid: ck.uid, cookies: ck.cookies });
      await audit({ tenantId: t.keyId, accountId: acc.id, action: "fb_login.cookies.success", requestId: t.requestId });
      return c.json({ ok: true, login: { status: "success", uid: ck.uid } });
    }
    if (b.action === "cancel") {
      await cancelFbLogin(acc.id);
      return c.json({ ok: true, login: { status: "idle" } });
    }
    const login =
      b.action === "start" ? await startFbLogin(acc.id, { identifier: b.identifier, password: b.password })
        : b.action === "submit" ? await submitFbLogin(acc.id, b.input)
          : await waitFbLogin(acc.id);
    // [2026-11-26 Johnny Chu - Chu Hoàng Anh] lần đăng nhập đầu thật (2026-11-26) chỉ thấy "thông tin có thể sai" mà không biết vì sao: ghi lý do Facebook (đã che email / số / cookie) ở mức warn để docker logs thấy được
    if (login.status === "error") log.warn({ accountId: acc.id, action: b.action }, `fb-login: ${login.message ?? "lỗi"}`);
    // Audit chỉ ghi hành động + kết quả, không ghi email / mật khẩu / mã
    await audit({ tenantId: t.keyId, accountId: acc.id, action: `fb_login.${b.action}.${login.status}`, requestId: t.requestId });
    if (login.status === "checkpoint") {
      const { setAccountStatus } = await import("../../config/account-store.js");
      await setAccountStatus(acc.id, "checkpoint");
    }
    return c.json({ ok: true, login });
  })

  .get("/accounts/:id/fb-login-status", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    if (acc.platform !== "facebook_personal") return fail(c, 409, "platform_mismatch", "Không phải nick Facebook");
    cauHinh();
    return c.json({ ok: true, login: fbLoginStatus(acc.id) ?? { status: "idle" }, account_status: acc.status });
  });
