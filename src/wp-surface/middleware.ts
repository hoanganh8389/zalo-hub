import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getAccount, type AccountConfig } from "../config/account-store.js";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { accountBelongsToTenant } from "../tenant/tenant-registry.js";
import { touchTenantPinned, type TenantRow } from "../tenant/tenant-store.js";
import { fail } from "./errors.js";

const log = createLogger("wp-surface");

/**
 * Hai lớp cổng của `/wp/*` (01 §5.2, 10 §3):
 *
 *   1. `requireService` - Bearer = cell secret, so timing-safe. Secret rỗng ⇒
 *      bề mặt TẮT (401 mọi request, parity zca `wpRoutes.ts:241`).
 *   2. `requireTenant` - `X-BizCity-Key-Id` (bắt buộc, số nguyên dương),
 *      `X-BizCity-Client-Instance`, `X-BizCity-Request-Id`, `X-BizCity-Client-Site` (host, tuỳ chọn). Thiếu ⇒ `401
 *      tenant_missing`. Tenant đã xoá ⇒ 404. Ghi/cập nhật dòng `tenants`.
 *
 * `accountOfTenant()` là hàm kiểm DUY NHẤT `account ∈ tenant` (T-1′): sai ⇒
 * 404 `account_not_found`, KHÔNG lộ tồn tại. Mọi route nhận account id đều
 * đi qua đây - fuzz chéo tenant phải 100% 404 (G-1a).
 */

export type TenantContext = {
  keyId: number;
  clientInstanceId: string;
  requestId: string;
  tenant: TenantRow;
};

export type WpEnv = { Variables: { tenant: TenantContext } };

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function makeRequireService(secretProvider: () => string = () => env.CELL_SECRET): MiddlewareHandler<WpEnv> {
  return async (c, next) => {
    const secret = secretProvider().trim();
    const header = c.req.header("authorization") ?? "";
    const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!secret || !given || !safeEqual(given, secret)) {
      return c.json({ ok: false, error: "unauthorized", code: "unauthorized" }, 401);
    }
    await next();
  };
}

// [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — một dòng log mỗi (khoá, domain lạ) mỗi 10 phút (không ngập log khi site lạ gọi liên tục)
const mismatchLogged = new Map<string, number>();
function logDomainMismatch(keyId: number, pinned: string, seen: string): void {
  const k = `${keyId}|${seen}`;
  const now = Date.now();
  if (now - (mismatchLogged.get(k) ?? 0) < 600_000) return;
  if (mismatchLogged.size > 500) mismatchLogged.clear();
  mismatchLogged.set(k, now);
  log.warn({ keyId, pinned, seen, mode: env.TENANT_DOMAIN_PIN }, "Một khoá một domain: Hub báo domain khác domain đã ghim của khoá");
}

export const requireTenant: MiddlewareHandler<WpEnv> = async (c, next) => {
  const rawKey = (c.req.header("x-bizcity-key-id") ?? "").trim();
  if (!/^[1-9]\d{0,17}$/.test(rawKey)) {
    return fail(c, 401, "tenant_missing", "Thiếu hoặc sai X-BizCity-Key-Id", "Hub phải gửi exact key_id của site.");
  }
  const keyId = Number(rawKey);
  const clientInstanceId = (c.req.header("x-bizcity-client-instance") ?? "").trim().slice(0, 191);
  const requestId = ((c.req.header("x-bizcity-request-id") ?? "").trim() || randomBytes(8).toString("hex")).slice(0, 128);
  // [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — the Hub names the site (host only); touchTenant validates it and never blanks a stored one
  const touch = await touchTenantPinned(keyId, clientInstanceId, c.req.header("x-bizcity-client-site") ?? "");
  const tenant = touch.tenant;
  if (!tenant) {
    return fail(c, 404, "tenant_not_found", "Tenant không tồn tại");
  }
  // [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — một khoá một domain: domain lạ không ghi đè; `enforce` thì từ chối để sổ không lẫn site
  if (touch.pin === "mismatch") {
    logDomainMismatch(keyId, touch.pinnedHost, touch.seenHost);
    if (env.TENANT_DOMAIN_PIN === "enforce") {
      return fail(c, 409, "domain_mismatch", "Khoá này đã gắn với một website khác.", "Một khoá chỉ dùng cho một domain. Site đổi domain thật thì người vận hành cell xoá ghim domain của khoá.");
    }
  }
  c.set("tenant", { keyId, clientInstanceId, requestId, tenant });
  c.header("X-BizCity-Request-Id", requestId);
  await next();
};

/**
 * Account thuộc tenant của request, hoặc null (route trả 404). Kiểm bằng registry
 * (O(1)) rồi đọc DB - hai lớp: registry fail-closed, DB là sự thật.
 */
export async function accountOfTenant(c: Context<WpEnv>, accountId: string): Promise<AccountConfig | null> {
  const t = c.get("tenant");
  if (!accountId || !accountBelongsToTenant(accountId, t.keyId)) return null;
  const acc = await getAccount(accountId);
  if (!acc || acc.tenantId !== t.keyId) return null;
  return acc;
}

export function notFoundAccount(c: Context<WpEnv>) {
  return fail(c, 404, "account_not_found", "bridge account not found");
}

/** Id account do cell sinh cho tenant, cùng format số như zca (Hub giữ mapping `bridge_account_id`) */
export function newAccountId(): string {
  return `${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
}

/** Log an toàn: hash tenant/account thay vì in thẳng */
export function logWp(c: Context<WpEnv>, event: string, extra: Record<string, unknown> = {}): void {
  const t = c.get("tenant");
  log.info({ event, keyId: t?.keyId, requestId: t?.requestId, ...extra }, "wp-surface");
}
