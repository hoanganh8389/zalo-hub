// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-17 10:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B11 — chữ ký "— Trợ lý của anh X" dưới mọi tin gửi thay (D120-11/12).
import { readAccountSetting } from "../config/settings-cache.js";
import { getDb } from "../db/index.js";

/** Khoá account_settings: tên chủ trong chữ ký ("anh Hoàng Anh", "chị Lan", "Shop Hương Nguyên") - dùng nguyên văn */
export const SIGNATURE_NAME_KEY = "outreach.signature_name";
/** "0" = tắt chữ ký (đường lùi, mặc định BẬT) */
export const SIGNATURE_ENABLED_KEY = "outreach.signature_enabled";

/**
 * Dựng dòng ký. Thứ tự lấy tên (D120-12):
 *   1. ô cấu hình của số (dùng nguyên văn - chủ tự gõ "anh …"/"chị …");
 *   2. tên Zalo của contact mang UID chủ (KHÔNG tự thêm "anh"/"chị": không đoán giới tính);
 *   3. không có ⇒ "— Trợ lý" (không bịa tên).
 * Trả "" khi chủ đã tắt chữ ký.
 */
export function buildSignature(p: { configuredName?: string; enabled?: string; ownerDisplayName?: string }): string {
  if ((p.enabled ?? "").trim() === "0") return "";
  const name = (p.configuredName ?? "").trim() || (p.ownerDisplayName ?? "").trim();
  return name ? `— Trợ lý của ${name.slice(0, 80)}` : "— Trợ lý";
}

export async function signatureForAccount(accountId: string, ownerUserId: string): Promise<string> {
  const configuredName = readAccountSetting(accountId, SIGNATURE_NAME_KEY);
  const enabled = readAccountSetting(accountId, SIGNATURE_ENABLED_KEY);
  let ownerDisplayName = "";
  if (!configuredName?.trim() && ownerUserId) {
    const r = await getDb().get<{ display_name: string }>("SELECT display_name FROM contacts WHERE account_id = ? AND user_id = ? LIMIT 1", [accountId, ownerUserId]);
    ownerDisplayName = r?.display_name ?? "";
  }
  return buildSignature({ configuredName, enabled, ownerDisplayName });
}

/** Gắn chữ ký ở CUỐI thân tin (trước khi cắt tin - tính vào ngân sách byte). Thân đã có đúng dòng ký thì không gắn lần hai. */
export function withSignature(body: string, signature: string): string {
  const b = body.trimEnd();
  if (!signature) return b;
  if (b.endsWith(signature)) return b;
  return `${b}\n\n${signature}`;
}
