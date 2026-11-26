// [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — phụ thuộc thật của lượt đăng nhập Facebook (tiến trình fbchat-login, kho phiên mã hoá, khởi động nick),
// tách khỏi route /wp/accounts/:id/fb-login để máy kết nối gọn dùng chung (không kéo wp-surface).
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { FbLoginFlow } from "./fb-login-flow.js";
import type { FbLoginDeps } from "./fb-login-registry.js";
import { saveFbSession } from "./fb-session-store.js";

const log = createLogger("fb-login");

export const macDinhFbLoginDeps: FbLoginDeps = {
  newFlow: () => new FbLoginFlow(env.FB_LOGIN_BIN, { onLog: (l) => log.debug(l) }),
  uidTaken: async (uid, accountId) => {
    const { listAccounts } = await import("../config/account-store.js");
    return (await listAccounts()).some((a) => a.id !== accountId && a.fbUid === uid);
  },
  onSuccess: async (accountId, done) => {
    saveFbSession(accountId, { uid: done.uid, cookies: done.cookies, nativeSession: done.nativeSession, savedAt: new Date().toISOString() });
    const { updateAccount } = await import("../config/account-store.js");
    await updateAccount(accountId, { fbUid: done.uid, enabled: true });
    // Nối Messenger ở nền: route trả lời ngay, trạng thái nick đi qua /wp/accounts (connected / degraded…)
    const { startFbAccount } = await import("./fb-account-manager.js");
    void startFbAccount(accountId).catch((err) => log.warn({ accountId }, `không nối được Messenger: ${(err as Error).message}`));
  },
  now: () => Date.now(),
};
