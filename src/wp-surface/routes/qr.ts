import { Hono } from "hono";
import { setAccountStatus, updateAccount } from "../../config/account-store.js";
import { audit } from "../../tenant/audit-log.js";
import { CELL_VERSION, fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { mapQrStatus } from "../qr-status-map.js";
import { wpRuntime } from "../runtime.js";

/**
 * QR đăng nhập (1a-2), parity zca: `POST …/qr` trả `{ok, qr_base64}` NGAY
 * (chờ tối đa `QR_WAIT_MS` cho zca-js sinh mã), `qr/reset` xoá phiên cũ rồi
 * cấp mã mới, `qr-status` trả từ vựng zca (`pending_qr|connected|expired|logged_out`).
 * Quét xong, `attachAccount` (account-manager) đặt `status=connected` + `zalo_uid`.
 */

const QR_WAIT_MS = 15_000;
const QR_POLL_MS = 200;

async function choMaQr(accountId: string): Promise<string | null> {
  const rt = wpRuntime();
  const deadline = Date.now() + QR_WAIT_MS;
  while (Date.now() < deadline) {
    const s = rt.getQrLoginStatus(accountId);
    if (s.status === "waiting_scan" && s.qrDataUri) return s.qrDataUri.replace(/^data:image\/png;base64,/, "");
    if (s.status === "error" || s.status === "declined" || s.status === "timeout") return null;
    if (s.status === "success") return "";
    await new Promise((r) => setTimeout(r, QR_POLL_MS));
  }
  return null;
}

export const qrRoutes = new Hono<WpEnv>()
  .post("/accounts/:id/qr", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    if (acc.draining) return fail(c, 409, "account_draining", "account đang chuyển cell");
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 — nick Facebook đăng nhập bằng /fb-login (Z7), không có QR
    if (acc.platform === "facebook_personal") return fail(c, 409, "platform_mismatch", "Nick Facebook không đăng nhập bằng QR Zalo");
    const rt = wpRuntime();
    if (!acc.enabled) await updateAccount(acc.id, { enabled: true });
    await setAccountStatus(acc.id, "pending_qr");
    rt.startQrLogin(acc.id);
    const qr = await choMaQr(acc.id);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "qr.start", requestId: t.requestId });
    if (qr === "") return c.json({ ok: true, qr_base64: "", status: "connected" });
    if (qr === null) {
      const s = rt.getQrLoginStatus(acc.id);
      return fail(c, 502, "qr_unavailable", `Không lấy được mã QR (${s.status}${s.error ? `: ${s.error}` : ""})`, "Thử lại sau vài giây.");
    }
    return c.json({ ok: true, qr_base64: qr });
  })

  .post("/accounts/:id/qr/reset", async (c) => {
    const t = c.get("tenant");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const rt = wpRuntime();
    rt.stopAccount(acc.id);
    rt.deleteCredentials(acc.id);
    await setAccountStatus(acc.id, "logged_out", "");
    if (!acc.enabled) await updateAccount(acc.id, { enabled: true });
    rt.startQrLogin(acc.id);
    const qr = await choMaQr(acc.id);
    await audit({ tenantId: t.keyId, accountId: acc.id, action: "qr.reset", requestId: t.requestId });
    if (qr === null) return fail(c, 502, "qr_unavailable", "Không lấy được mã QR sau khi reset");
    return c.json({ ok: true, qr_base64: qr, reset: true });
  })

  .get("/accounts/:id/qr-status", async (c) => {
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);
    const rt = wpRuntime();
    const mapped = mapQrStatus(rt.getQrLoginStatus(acc.id), rt.isAccountRunning(acc.id), rt.hasCredentials(acc.id));
    return c.json({ ok: true, ...mapped, zalo_uid: rt.getRunningSelfId(acc.id) ?? acc.zaloUid ?? "", bridge_version: CELL_VERSION });
  });
