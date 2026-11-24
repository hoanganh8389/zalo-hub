// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z3/Z4 — đọc sự kiện / lỗi của bridge thành MỘT quyết định cho nick.
// Hàm thuần, test được không cần binary. Mã lỗi lấy từ bridge fbchat-v2 (connection_status.go FailureCode).
import type { AccountStatus } from "../config/account-store.js";

export type FbDecision =
  /** Bridge tự nối lại (MQTT) — Cell không làm gì, chỉ ghi nhận */
  | { action: "wait"; reason: string }
  /** Dựng lại tiến trình bridge sau backoff */
  | { action: "restart"; reason: string }
  /** Dừng hẳn; KHÔNG thử lại cùng phiên (checkpoint là lỗi cuối) */
  | { action: "stop"; status: Extract<AccountStatus, "auth_required" | "checkpoint" | "degraded">; reason: string; dropSession: boolean }
  /** Chỉ E2EE hỏng: tin thường vẫn chạy, đánh dấu e2ee_ready = false */
  | { action: "e2ee_off"; reason: string };

export interface FbFailure {
  failureCode?: string;
  retryable?: boolean;
  permanent?: boolean;
  nativeReconnecting?: boolean;
  isE2EE?: boolean;
}

export function quyetDinh(f: FbFailure): FbDecision {
  const code = f.failureCode ?? "";
  if (code === "checkpoint_required") {
    return { action: "stop", status: "checkpoint", reason: "Facebook giữ tài khoản để kiểm tra", dropSession: true };
  }
  if (code === "auth_failed") {
    return { action: "stop", status: "auth_required", reason: "Phiên đăng nhập Facebook hết hạn", dropSession: true };
  }
  if (f.isE2EE && (code === "device_state_invalid" || f.permanent)) {
    return { action: "e2ee_off", reason: `E2EE: ${code || "lỗi cố định"}` };
  }
  if (code === "config_invalid" || code === "protocol_error") {
    return { action: "stop", status: "degraded", reason: `Bridge không hợp (${code}) — cần cập nhật bridge`, dropSession: false };
  }
  if (f.nativeReconnecting) return { action: "wait", reason: "bridge đang tự nối lại" };
  if (f.permanent) return { action: "stop", status: "degraded", reason: `lỗi cố định (${code || "không rõ"})`, dropSession: false };
  return { action: "restart", reason: code || "mất kết nối" };
}

/** Lỗi trả về từ RPC `connect` / `connectE2EE` (errorCode của bridge) — cùng bảng với sự kiện. */
export function quyetDinhTuLoiRpc(errorCode: string | undefined, retryable: boolean | undefined, isE2EE: boolean): FbDecision {
  return quyetDinh({ failureCode: errorCode, retryable, permanent: retryable === false, isE2EE });
}

/** Backoff có jitter, trần 60 s (như zalo-listener). lan = số lần dựng lại liên tiếp, bắt đầu từ 1. */
export function choTruocKhiDungLai(lan: number, ngauNhien = Math.random()): number {
  const goc = Math.min(60_000, 1000 * 2 ** Math.max(0, lan - 1));
  return Math.round(goc * (0.8 + 0.4 * ngauNhien));
}
