import { hkdfSync } from "node:crypto";
import { env } from "./env.js";
import { decryptWith, encryptWith } from "./secret-cipher-core.js";

/**
 * Khoá mã hoá THEO TENANT (1c-1, cổng cứng D-L28): thay vì một khoá chung cho
 * mọi cookie Zalo (`env.ts` cũ), mỗi tenant có khoá riêng suy từ khoá gốc bằng
 * HKDF-SHA256 (`info = "zalo-hub/tenant/<key_id>"`). Lộ một khoá tenant không
 * đọc được cookie tenant khác; khoá gốc không bao giờ rời tiến trình.
 *
 * Xoay khoá: đặt `CREDENTIALS_ENCRYPTION_KEY_PREVIOUS` = khoá cũ, khoá mới vào
 * `CREDENTIALS_ENCRYPTION_KEY`. `decryptAny` thử khoá mới trước rồi khoá cũ;
 * caller thấy `rotated=true` thì ghi lại bằng khoá mới (`scripts/rotate-keys.ts`
 * làm hàng loạt). Tenant 0 (cell-local) dùng thẳng khoá gốc - tương thích dữ
 * liệu Libe cũ.
 */

const SALT = Buffer.from("zalo-hub-tenant-key-v1", "utf8");

function deriveKeyHex(masterHex: string, tenantId: number): string {
  if (tenantId <= 0) return masterHex;
  const master = Buffer.from(masterHex, "hex");
  const out = hkdfSync("sha256", master, SALT, `zalo-hub/tenant/${tenantId}`, 32);
  return Buffer.from(out).toString("hex");
}

export function tenantKeyHex(tenantId: number, masterHex = env.CREDENTIALS_ENCRYPTION_KEY): string {
  return deriveKeyHex(masterHex, tenantId);
}

export function encryptForTenant(tenantId: number, plaintext: string): string {
  return encryptWith(tenantKeyHex(tenantId), plaintext);
}

export type DecryptResult = { value: string; rotated: boolean };

/**
 * Giải mã bằng khoá hiện tại; hỏng thì thử khoá cũ (nếu có). `rotated=true`
 * nghĩa là payload đang dùng khoá cũ - caller nên mã hoá lại rồi lưu.
 */
export function decryptForTenant(tenantId: number, payload: string): DecryptResult {
  try {
    return { value: decryptWith(tenantKeyHex(tenantId), payload), rotated: false };
  } catch (err) {
    const prev = env.CREDENTIALS_ENCRYPTION_KEY_PREVIOUS;
    if (!prev) throw err;
    return { value: decryptWith(tenantKeyHex(tenantId, prev), payload), rotated: true };
  }
}

/** Khoá thô (Buffer) cho file credentials.enc của account thuộc tenant */
export function tenantKeyBuffer(tenantId: number, masterHex = env.CREDENTIALS_ENCRYPTION_KEY): Buffer {
  return Buffer.from(tenantKeyHex(tenantId, masterHex), "hex");
}

export function previousTenantKeyBuffer(tenantId: number): Buffer | null {
  const prev = env.CREDENTIALS_ENCRYPTION_KEY_PREVIOUS;
  return prev ? Buffer.from(tenantKeyHex(tenantId, prev), "hex") : null;
}
