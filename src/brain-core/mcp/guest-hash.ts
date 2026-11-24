/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-06 09:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-2 — user_hash của KHÁCH (R-APA-8): cell tự tính từ binding của nó
import { createHash } from "node:crypto";

/** 64 hex thường - đúng dạng site/Hub chấp nhận cho `x-bizcity-guest-hash` */
export const BIZCITY_HEX64_RE = /^[0-9a-f]{64}$/;

/**
 * user_hash của một khách nhắn 1-1 với một số Zalo của tenant (THUẦN). Không chứa UID thô, không đảo ngược được nếu không
 * biết UID; cùng người ⇒ cùng hash trên mọi số của cùng tenant (trần/người của site đếm đúng người). Miền chữ riêng
 * (`bizcity-guest|`) nên không bao giờ trùng user_hash của chủ/nhân sự (site tính từ WP user_id).
 */
export function bizcityGuestHash(tenantId: number, uid: string): string {
  return createHash("sha256").update(`bizcity-guest|${tenantId}|zalo|${uid.trim()}`).digest("hex");
}

/** Chỉ nhận đúng 64 hex (chuẩn hoá chữ thường); khác ⇒ "" */
export function bizcityValidGuestHash(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return BIZCITY_HEX64_RE.test(s) ? s : "";
}
