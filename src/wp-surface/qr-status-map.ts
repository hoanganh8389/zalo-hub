import type { AccountStatus } from "../config/account-store.js";
import type { QrSessionStatus } from "./runtime.js";

/**
 * 1a-2: ánh xạ trạng thái QR của Libe (`qr-login-manager.ts`:
 * starting/waiting_scan/scanned/success/declined/error + idle/timeout) sang từ
 * vựng zca mà Hub/WP đã hiểu: `pending_qr | connected | expired | logged_out`
 * (+ `qr_base64` khi đang chờ quét). Bảng dưới là hợp đồng, test kiểm từng ô.
 */
export type ZcaQrStatus = {
  status: AccountStatus;
  session_live: boolean;
  runtime_status: "connected" | "session_unavailable";
  qr_base64?: string;
};

export function mapQrStatus(
  session: QrSessionStatus,
  running: boolean,
  hasCredentials: boolean,
): ZcaQrStatus {
  if (running) return { status: "connected", session_live: true, runtime_status: "connected" };
  const base = { session_live: false, runtime_status: "session_unavailable" as const };
  switch (session.status) {
    case "starting":
    case "scanned":
      return { ...base, status: "pending_qr" };
    case "waiting_scan":
      return {
        ...base,
        status: "pending_qr",
        qr_base64: session.qrDataUri?.replace(/^data:image\/png;base64,/, ""),
      };
    case "success":
      // Login xong nhưng listener chưa kịp gắn (vài ms) - vẫn là connected
      return { status: "connected", session_live: true, runtime_status: "connected" };
    case "declined":
      return { ...base, status: "logged_out" };
    case "error":
    case "timeout":
      return { ...base, status: "expired" };
    case "idle":
    default:
      return { ...base, status: hasCredentials ? "expired" : "logged_out" };
  }
}
