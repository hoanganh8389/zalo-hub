import type { API } from "zca-js";
import type { AccountConfig } from "../config/account-store.js";

/**
 * Cầu nối wp-surface ↔ runtime Zalo (account-manager, qr-login-manager). Tách
 * thành giao diện để test dựng app với runtime giả (không zca-js, không mạng)
 * và để `mock-cell` dùng lại cùng route với hành vi giả.
 */
export type QrSessionStatus = {
  status: "idle" | "starting" | "waiting_scan" | "scanned" | "success" | "declined" | "error" | "timeout";
  qrDataUri?: string;
  error?: string;
};

export type WpRuntime = {
  isAccountRunning(accountId: string): boolean;
  getRunningAccountApi(accountId: string): API | undefined;
  /** Zalo uid của phiên đang chạy (selfId) */
  getRunningSelfId(accountId: string): string | undefined;
  startAccount(accountId: string): Promise<void>;
  stopAccount(accountId: string): void;
  attachAccount?(config: AccountConfig, api: API): Promise<void> | void;
  startQrLogin(accountId: string): void;
  getQrLoginStatus(accountId: string): QrSessionStatus;
  hasCredentials(accountId: string): boolean;
  deleteCredentials(accountId: string): void;
  /** Bản mã hoá của credentials (để export/drain) và ghi lại (import) */
  readCredentialsBlob?(accountId: string): Buffer | null;
  writeCredentialsBlob?(accountId: string, blob: Buffer): void;
};

let runtime: WpRuntime | undefined;

export function setWpRuntime(r: WpRuntime): void {
  runtime = r;
}

export function wpRuntime(): WpRuntime {
  if (!runtime) throw new Error("wp-surface runtime chưa được gắn (setWpRuntime)");
  return runtime;
}

/** Runtime thật - import động để wp-surface không kéo zca-js khi test */
export async function attachRealRuntime(): Promise<WpRuntime> {
  const am = await import("../zalo/account-manager.js");
  const qr = await import("../zalo/qr-login-manager.js");
  const cred = await import("../zalo/zalo-credential-store.js");
  const r: WpRuntime = {
    isAccountRunning: am.isAccountRunning,
    getRunningAccountApi: am.getRunningAccountApi,
    getRunningSelfId: (id) => am.getRunningAccounts().find((a) => a.id === id)?.selfId,
    startAccount: am.startAccount,
    stopAccount: am.stopAccount,
    attachAccount: am.attachAccount,
    startQrLogin: (id) => void qr.startQrLogin(id),
    getQrLoginStatus: qr.getQrLoginStatus,
    hasCredentials: cred.hasCredentials,
    deleteCredentials: cred.deleteCredentials,
    readCredentialsBlob: cred.readCredentialsBlob,
    writeCredentialsBlob: cred.writeCredentialsBlob,
  };
  setWpRuntime(r);
  return r;
}
