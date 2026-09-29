import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { previousTenantKeyBuffer, tenantKeyBuffer } from "../config/tenant-cipher.js";
import { tenantIdOf } from "../tenant/tenant-registry.js";

// Cookie Zalo = full quyền tài khoản, nên mã hóa AES-256-GCM khi lưu đĩa.
// Layout file: [iv 12 bytes][authTag 16 bytes][ciphertext]
//
// PHASE-0.80 1c-1: khoá THEO TENANT (HKDF từ khoá gốc, `tenant-cipher.ts`).
// Account cell-local (tenant 0) dùng khoá gốc ⇒ file cũ của Libe đọc được
// nguyên vẹn. Xoay khoá: đọc bằng khoá cũ (`CREDENTIALS_ENCRYPTION_KEY_PREVIOUS`)
// rồi ghi lại bằng khoá mới ngay tại `loadCredentials`.

export type StoredCredentials = {
  cookie: unknown;
  imei: string;
  userAgent: string;
};

export function credentialsPath(accountId: string): string {
  return path.join(dataDir, "accounts", accountId, "credentials.enc");
}

export function hasCredentials(accountId: string): boolean {
  return fs.existsSync(credentialsPath(accountId));
}

function encryptBlob(key: Buffer, plaintext: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function decryptBlob(key: Buffer, payload: Buffer): Buffer {
  const iv = payload.subarray(0, 12);
  const authTag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

export function saveCredentials(accountId: string, creds: StoredCredentials): void {
  const payload = encryptBlob(tenantKeyBuffer(tenantIdOf(accountId)), Buffer.from(JSON.stringify(creds), "utf-8"));
  const file = credentialsPath(accountId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, payload, { mode: 0o600 });
}

export function loadCredentials(accountId: string): StoredCredentials | null {
  const file = credentialsPath(accountId);
  if (!fs.existsSync(file)) return null;

  const payload = fs.readFileSync(file);
  const tenantId = tenantIdOf(accountId);
  let plaintext: Buffer;
  try {
    plaintext = decryptBlob(tenantKeyBuffer(tenantId), payload);
  } catch (err) {
    const prev = previousTenantKeyBuffer(tenantId);
    if (!prev) throw err;
    plaintext = decryptBlob(prev, payload);
    // Xoay khoá: ghi lại bằng khoá mới để lần sau không cần khoá cũ nữa
    fs.writeFileSync(file, encryptBlob(tenantKeyBuffer(tenantId), plaintext), { mode: 0o600 });
  }
  return JSON.parse(plaintext.toString("utf-8")) as StoredCredentials;
}

/** Xoá credentials + thư mục account (qr/reset, xoá account, xoá tenant) */
export function deleteCredentials(accountId: string): void {
  fs.rmSync(path.join(dataDir, "accounts", accountId), { recursive: true, force: true });
}

/**
 * Bản mã hoá cho drain/export (1c-9): giải mã bằng khoá tenant rồi bọc lại
 * bằng `transferKey` do Hub cấp cho một lần chuyển - cell đích không có khoá
 * của cell nguồn và ngược lại.
 */
export function exportCredentialsWith(accountId: string, transferKey: Buffer): Buffer | null {
  const creds = loadCredentials(accountId);
  if (!creds) return null;
  return encryptBlob(transferKey, Buffer.from(JSON.stringify(creds), "utf-8"));
}

export function importCredentialsWith(accountId: string, transferKey: Buffer, blob: Buffer): void {
  const plaintext = decryptBlob(transferKey, blob);
  const creds = JSON.parse(plaintext.toString("utf-8")) as StoredCredentials;
  saveCredentials(accountId, creds);
}

/** Đọc/ghi file mã hoá nguyên trạng - chỉ cho sao lưu volume, không dùng để chuyển cell */
export function readCredentialsBlob(accountId: string): Buffer | null {
  const file = credentialsPath(accountId);
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

export function writeCredentialsBlob(accountId: string, blob: Buffer): void {
  const file = credentialsPath(accountId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, blob, { mode: 0o600 });
}
