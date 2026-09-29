import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { readSetting, writeSetting } from "../config/settings-cache.js";

/**
 * Mật khẩu dashboard: đổi được từ web thay vì phải sửa `.env` rồi khởi động lại.
 *
 * DB thắng env, đúng nếp mọi cấu hình chỉnh-nóng khác của dự án. Env vẫn giữ
 * vai trò CÔNG TẮC: không set `DASHBOARD_PASSWORD` là dashboard tắt hẳn.
 *
 * Lưu bằng scrypt (có sẵn trong Node): đọc được DB cũng không suy ngược ra
 * mật khẩu. QUÊN MẬT KHẨU: xoá dòng `dashboard_password` trong `runtime_settings`
 * là quay về mật khẩu trong `.env` - đường khôi phục CỐ Ý.
 */

const KEY = "dashboard_password";
const KEY_LEN = 64;

/** "<salt hex>:<hash hex>" - salt riêng mỗi lần đặt, không dùng chung */
function hashPassword(plain: string, salt = randomBytes(16).toString("hex")): string {
  const hash = scryptSync(plain, salt, KEY_LEN).toString("hex");
  return `${salt}:${hash}`;
}

function readStored(): string | undefined {
  return readSetting(KEY);
}

/** Đã từng đổi mật khẩu từ web chưa (chưa thì đang dùng giá trị trong .env) */
export function hasStoredPassword(): boolean {
  return readStored() !== undefined;
}

/**
 * Mật khẩu nhập vào có đúng không. Bản lưu trong DB (nếu có) thắng `.env`.
 * So sánh thời gian không đổi ở CẢ HAI nhánh.
 */
export function verifyPassword(input: string): boolean {
  const stored = readStored();
  if (stored === undefined) {
    if (!env.DASHBOARD_PASSWORD) return false;
    return safeEqualUtf8(input, env.DASHBOARD_PASSWORD);
  }

  const [salt, hash] = stored.split(":");
  // Bản ghi hỏng (sửa tay) thì coi như không khớp, KHÔNG rơi về env
  if (!salt || !hash) return false;

  const thu = Buffer.from(scryptSync(input, salt, KEY_LEN).toString("hex"), "utf8");
  const that = Buffer.from(hash, "utf8");
  if (thu.length !== that.length) return false;
  return timingSafeEqual(thu, that);
}

/** So sánh 2 chuỗi có độ dài KHÁC nhau mà không lộ độ dài qua thời gian chạy */
function safeEqualUtf8(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  const dai = Math.max(ba.length, bb.length);
  const pa = Buffer.alloc(dai);
  const pb = Buffer.alloc(dai);
  ba.copy(pa);
  bb.copy(pb);
  return timingSafeEqual(pa, pb) && ba.length === bb.length;
}

/**
 * Đặt mật khẩu mới. Gọi xong PHẢI đá hết phiên cũ ở tầng gọi
 * (`dashboard-auth.ts` làm việc đó qua `passwordFingerprint`).
 */
export async function setStoredPassword(plain: string): Promise<void> {
  await writeSetting(KEY, hashPassword(plain));
}

/**
 * Dấu vân tay của mật khẩu ĐANG hiệu lực, để phiên cũ tự hết giá trị khi đổi.
 */
export function currentPasswordMaterial(): string {
  return readStored() ?? env.DASHBOARD_PASSWORD ?? "";
}
