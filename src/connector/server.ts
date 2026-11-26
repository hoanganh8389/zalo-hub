// [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — HTTP của máy kết nối gọn; chỉ Open CRM (cùng docker compose) gọi.
// Mọi yêu cầu: Authorization: Bearer CAKE_CONNECTOR_KEY. POST có thân thêm X-Bizcity-Signature (HMAC thân bằng CAKE_CONNECTOR_SECRET, lệch ≤ 300 s) — cùng khuôn Cake ⇄ Hub.
//   GET  /health                       trạng thái + số đang chạy
//   GET  /accounts · POST /accounts    danh sách / thêm số (bước ③ của 4 bước)
//   POST /accounts/:id/qr · GET …/qr   bắt đầu / xem QR đăng nhập (Zalo)
//   POST /accounts {label, platform:"facebook_personal"} · POST /accounts/:id/fb-login {action:start|submit|wait|cancel|cookies} · GET …/fb-login-status   Facebook cá nhân (W4b-2)
//   POST /channel/v1/commands          bizcity_channel_command@1 0.2 — tài khoản = channelAccount.cellRef (Tự cài: id số trên máy kết nối)
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { getAccount, listAccounts } from "../config/account-store.js";
import { directoryGuard, directorySync, findByPhone, revokeOrReact, sendLight, type CommandLike } from "../channel/command-ops.js";
import { isFbAccountRunning } from "../facebook/fb-account-manager.js";
import { createLogger } from "../shared/logger.js";
import { fbLoginStep, fbLoginView, sendFb } from "./fb.js"; // [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2 — Facebook cá nhân
import { addAccount, listRunning, qrStatus, runningApi, startQr } from "./accounts.js";
import { CONNECTOR_TENANT, queueTouch, type CakeTarget } from "./cake-sink.js";

const log = createLogger("connector-http");
const Cmd = z.object({
  contract: z.literal("bizcity_channel_command@1"),
  operation: z.string(), idempotencyKey: z.string().min(1).max(191), channel: z.string(),
  channelAccount: z.object({ cellRef: z.string().min(1) }).passthrough(),
  target: z.object({ externalThreadId: z.string().nullable(), externalMessageId: z.string().nullable().optional() }).passthrough(),
  content: z.object({ text: z.string().nullable() }).passthrough(),
  options: z.object({ reaction: z.string().optional(), phone: z.string().optional() }).passthrough(),
}).passthrough();

export function verifySignature(secret: string, body: string, header: string | undefined, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m || Math.abs(nowSec - Number(m[1])) > 300) return false;
  const want = createHmac("sha256", secret).update(`${m[1]}.${body}`).digest("hex");
  return timingSafeEqual(Buffer.from(m[2]!), Buffer.from(want));
}
const bad = (c: Context, status: 400 | 401 | 404 | 409 | 429, code: string, message: string) => c.json({ ok: false, error: { code, message } }, status);
const bg = (what: string, p: Promise<void>) => void p.catch((err) => log.warn({ what, err: String(err) }, "Lệnh Open CRM lỗi khi chạy nền"));

export function buildConnectorApp(t: Pick<CakeTarget, "key" | "secret">): Hono {
  const app = new Hono();
  app.use("*", async (c, next) => {
    if ((c.req.header("authorization") ?? "") !== `Bearer ${t.key}`) return bad(c, 401, "unauthorized", "Sai khoá máy kết nối");
    if (c.req.method === "POST") {
      const raw = await c.req.raw.clone().text();
      if (!verifySignature(t.secret, raw, c.req.header("x-bizcity-signature"))) return bad(c, 401, "bad_signature", "Chữ ký sai hoặc lệch giờ");
    }
    await next();
  });
  app.get("/health", (c) => c.json({ ok: true, mode: "connector", accounts: listRunning() }));
  app.get("/accounts", async (c) => c.json({ ok: true, accounts: (await listAccounts()).map((a) => ({ id: a.id, label: a.label, platform: a.platform, status: a.status, zaloUid: a.zaloUid || null, fbUid: a.fbUid || null, running: a.platform === "facebook_personal" ? isFbAccountRunning(a.id) : Boolean(runningApi(a.id)) })) }));
  app.post("/accounts", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { label?: unknown; platform?: unknown };
    const fb = b.platform === "facebook_personal";
    const a = await addAccount(String(b.label ?? (fb ? "Facebook" : "Zalo")), fb ? "facebook_personal" : "zalo_personal");
    return c.json({ ok: true, account: { id: a.id, label: a.label } });
  });
  app.post("/accounts/:id/qr", async (c) => ((await getAccount(c.req.param("id"))) ? c.json({ ok: true, ...qrStatusOf(startQr(c.req.param("id")), c.req.param("id")) }) : bad(c, 404, "account_not_found", "Không có số này")));
  app.get("/accounts/:id/qr", (c) => c.json({ ok: true, ...qrStatus(c.req.param("id")) }));
  app.post("/accounts/:id/fb-login", async (c) => {
    const acc = await getAccount(c.req.param("id"));
    if (!acc) return bad(c, 404, "account_not_found", "Không có số này");
    const r = await fbLoginStep(acc, await c.req.json().catch(() => null));
    return c.json(r.body, r.status as 200);
  });
  app.get("/accounts/:id/fb-login-status", async (c) => {
    const acc = await getAccount(c.req.param("id"));
    if (!acc) return bad(c, 404, "account_not_found", "Không có số này");
    return c.json({ ok: true, login: fbLoginView(acc.id), account_status: acc.status });
  });
  app.post("/channel/v1/commands", async (c) => {
    const p = Cmd.safeParse(await c.req.json().catch(() => null));
    if (!p.success) return bad(c, 400, "invalid_command", p.error.issues[0]?.path.join(".") ?? "thân sai");
    const cmd = p.data as unknown as CommandLike & { channelAccount: { cellRef: string } };
    const acc = await getAccount(cmd.channelAccount.cellRef);
    if (!acc) return bad(c, 404, "account_not_found", "Không có số này trên máy kết nối");
    if (acc.platform === "facebook_personal") {
      // KN-CAP-2: Facebook cá nhân chỉ chữ 1-1 — không thu hồi / thả tim / đồng bộ danh bạ / tìm SĐT (Cake chỉ hiện nút theo capabilities)
      if (cmd.operation === "account.test") return isFbAccountRunning(acc.id) ? c.json({ accepted: true }, 202) : bad(c, 409, "no_session", "Nick Facebook chưa kết nối — đăng nhập ở bước ③");
      if (cmd.operation !== "message.send") return bad(c, 400, "operation_unsupported", `${cmd.operation} chưa hỗ trợ Facebook cá nhân`);
      if (!cmd.target.externalThreadId) return bad(c, 400, "invalid_command", "message.send cần target.externalThreadId");
      if (!isFbAccountRunning(acc.id)) return bad(c, 409, "no_session", "Nick Facebook chưa kết nối — đăng nhập ở bước ③");
      bg("message.send", sendFb(acc, cmd)); return c.json({ accepted: true }, 202);
    }
    const api = runningApi(acc.id);
    if (!api) return bad(c, 409, "no_session", "Số chưa đăng nhập — quét QR ở bước ③");
    const emit = queueTouch;
    switch (cmd.operation) {
      case "account.test": return c.json({ accepted: true }, 202);
      case "message.send":
        if (!cmd.target.externalThreadId) return bad(c, 400, "invalid_command", "message.send cần target.externalThreadId");
        bg("message.send", sendLight(api, CONNECTOR_TENANT, acc, cmd, emit)); return c.json({ accepted: true }, 202);
      case "message.revoke": case "reaction.add":
        if (!cmd.target.externalThreadId || !cmd.target.externalMessageId) return bad(c, 400, "invalid_command", "cần externalThreadId + externalMessageId");
        bg(cmd.operation, revokeOrReact(api, acc, cmd, emit)); return c.json({ accepted: true }, 202);
      case "directory.sync": {
        const g = directoryGuard(acc.id);
        if (!g.ok) return bad(c, 429, "too_soon", `Mỗi số đồng bộ danh bạ tối đa 1 lần / ngày — thử lại sau ${g.retryAt}`);
        bg("directory.sync", directorySync(api, acc, emit)); return c.json({ accepted: true }, 202);
      }
      case "contact.find":
        if (!cmd.options.phone) return bad(c, 400, "invalid_command", "contact.find cần options.phone");
        bg("contact.find", findByPhone(api, acc, cmd.options.phone, emit)); return c.json({ accepted: true }, 202);
      default: return bad(c, 400, "operation_unsupported", `${cmd.operation} chưa có ở máy kết nối`);
    }
  });
  return app;
}
const qrStatusOf = (_s: unknown, id: string) => qrStatus(id);
