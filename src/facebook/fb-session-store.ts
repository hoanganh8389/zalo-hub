// [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z2 — phiên Facebook cá nhân trên đĩa Cell (D017-3):
//   accounts/<id>/fb-session.enc  cookie + phiên Messenger Lite (sau khi đăng nhập)
//   accounts/<id>/fb-device.enc   trạng thái thiết bị E2EE (bridge đẩy qua sự kiện deviceDataChanged, S4)
// Mã hoá bằng khoá THEO TENANT (config/tenant-cipher.ts, như credentials.enc của Zalo). Mật khẩu không bao giờ tới đây.
// WP, Hub, log, sự kiện không thấy nội dung các file này.
// @axis twin-agent-axis@1 seam fb-session-store
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { decryptForTenant, encryptForTenant } from "../config/tenant-cipher.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

export interface FbSession {
  uid: string;
  cookies: Record<string, string>;
  /** Phiên Messenger Lite (access token…) — đổi được sang cookie mới khi cookie hết hạn */
  nativeSession?: unknown;
  savedAt: string;
}

const dirOf = (accountId: string) => path.join(dataDir, "accounts", accountId);
export const fbSessionPath = (accountId: string) => path.join(dirOf(accountId), "fb-session.enc");
export const fbDevicePath = (accountId: string) => path.join(dirOf(accountId), "fb-device.enc");

/** Ghi qua file tạm rồi đổi tên: Cell chết giữa chừng không để lại file nửa vời (mất E2EE = phải ghép thiết bị lại). */
function ghiAnToan(file: string, accountId: string, plaintext: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, encryptForTenant(tenantIdOf(accountId), plaintext), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function doc(file: string, accountId: string): string | null {
  if (!fs.existsSync(file)) return null;
  const r = decryptForTenant(tenantIdOf(accountId), fs.readFileSync(file, "utf8"));
  if (r.rotated) ghiAnToan(file, accountId, r.value); // xoay khoá: ghi lại bằng khoá mới
  return r.value;
}

export function saveFbSession(accountId: string, s: FbSession): void {
  ghiAnToan(fbSessionPath(accountId), accountId, JSON.stringify(s));
}

export function loadFbSession(accountId: string): FbSession | null {
  const v = doc(fbSessionPath(accountId), accountId);
  return v ? (JSON.parse(v) as FbSession) : null;
}

export function hasFbSession(accountId: string): boolean {
  return fs.existsSync(fbSessionPath(accountId));
}

/** `deviceData` là chuỗi JSON mờ của bridge — Cell không đọc bên trong, chỉ giữ và trả lại. */
export function saveFbDevice(accountId: string, deviceData: string): void {
  ghiAnToan(fbDevicePath(accountId), accountId, deviceData);
}

export function loadFbDevice(accountId: string): string | null {
  return doc(fbDevicePath(accountId), accountId);
}

/** Đăng xuất / checkpoint: bỏ cookie. Giữ thiết bị E2EE trừ khi `ca = true` (xoá nick). */
export function deleteFbSession(accountId: string, ca = false): void {
  fs.rmSync(fbSessionPath(accountId), { force: true });
  if (ca) fs.rmSync(fbDevicePath(accountId), { force: true });
}
