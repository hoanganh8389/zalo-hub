/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I1/I3 — `user_ref`: MỘT định danh người dùng cho cả hệ, và "chủ" của một số trên hàng sổ cái
//
// `user_ref` KHÔNG phải công thức mới: nó chính là `user_hash` mà SITE đã tính (sha256(blog|wp_user_id|wp_salt)) và đưa vào owner-agent-block
// (`principal.user_hash`, `staff[].user_hash`) và vào header principal của mọi lời gọi MCP. Chỉ site biết `wp_user_id` và salt; cell và Hub CHỈ mang
// giá trị đó, không bao giờ tự tính (khác miền với `bizcityGuestHash` của khách, nên không trùng). Cell giữ hai việc: kiểm dạng, và đọc "chủ của số".
//
// `owner_user_ref` trên hàng sổ = `user_hash` của chủ (principal) của số TẠI LÚC GHI: lưu lượng thuộc về chủ lúc chạy, kể cả khi sau đó số đổi chủ.
// Số chưa khai chủ (chưa có owner-agent bundle) ⇒ null (hàng cũ cũng null).
import { getAccount } from "../../config/account-store.js";

/** 64 hex thường - đúng dạng `user_hash` của site */
export const USER_REF_RE = /^[0-9a-f]{64}$/;

/** `user_ref` hợp lệ (chuẩn hoá chữ thường), khác ⇒ "" */
export function bizcityValidUserRef(v: unknown): string {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return USER_REF_RE.test(s) ? s : "";
}

type Resolver = (tenantId: number, accountId: string) => Promise<string | null>;

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; ref: string | null }>();

const defaultResolver: Resolver = async (_tenantId, accountId) => {
  const acc = await getAccount(accountId);
  const oa = acc?.ownerAgent?.enabled ? acc.ownerAgent : null;
  return oa?.principal ? bizcityValidUserRef(oa.principal.userHash) || null : null;
};

let resolver: Resolver = defaultResolver;

/** Chỉ test: thay hàm tra chủ (null = về mặc định) và xoá bộ nhớ đệm */
export function setOwnerUserRefResolver(fn: Resolver | null): void {
  resolver = fn ?? defaultResolver;
  cache.clear();
}

/**
 * `user_ref` của chủ số, đệm 30 giây. KHÔNG ném: lỗi đọc ⇒ null (một hàng sổ không bao giờ hỏng vì chưa biết chủ).
 * Gọi TRƯỚC `withTx` (không đọc cấu hình trong giao dịch sổ cái).
 */
export async function ownerUserRefOf(tenantId: number, accountId: string, now = Date.now()): Promise<string | null> {
  if (!accountId) return null;
  const key = `${tenantId}|${accountId}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) return hit.ref;
  let ref: string | null = null;
  try {
    ref = await resolver(tenantId, accountId);
  } catch {
    ref = null;
  }
  cache.set(key, { at: now, ref });
  if (cache.size > 2000) cache.clear();
  return ref;
}
