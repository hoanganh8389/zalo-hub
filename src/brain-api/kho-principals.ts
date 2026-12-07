/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-12-07 10:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2 — new file: WHO the background sweeps (read-at-save, website / link learning) act as on the site.
// Owner 07/12: "chỉ cần API key active" — a tenant with no QR-logged Zalo number is swept through its web home `web-<key>` (owner-agent-block@1.4 pushed by the site,
// MCP piped by the Hub to the site's web bridge). Only the SITE OWNER's Kho (Q153-Q1): the web home's `principal`, never its staff. A tenant with at least one ready
// number keeps the number path exactly as before (the web home is not added: no double sweep).
import { isWebHomeAccountId } from "../conversation/web-home-store.js";
import { listAccounts, type AccountConfig } from "../config/account-store.js";

export type KhoAccount = Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent"> & { enabled?: boolean };

/** One Kho the sweeps may scan: the account the call goes out on, the principal the site sees, a stable owner key for de-duplication. */
export type KhoPrincipal = { tenantId: number; accountId: string; principalHash: string; ownerKey: string; via: "number" | "web_home" };

const HEX64 = /^[0-9a-f]{64}$/i;

/** A number whose owner agent the sweeps can act as (the rule the sweeps always used). Pure. */
export function numberReady(a: KhoAccount): boolean {
  return a.enabled !== false && !isWebHomeAccountId(a.id) && !!a.ownerAgent?.principal?.userHash && (a.ownerUserId ?? "").trim() !== "";
}

/** The web home of a tenant that may be swept: a `web-<its own key>` row whose block is on and carries the site owner's hash. Pure. */
export function webHomeReady(a: KhoAccount): boolean {
  return isWebHomeAccountId(a.id) && a.id === `web-${a.tenantId}` && a.ownerAgent?.enabled !== false && HEX64.test(a.ownerAgent?.principal?.userHash ?? "");
}

/**
 * Every Kho to sweep, numbers first, one entry per (tenant, owner): ready numbers as before (`ownerKey` = the Zalo uid of the owner); a tenant that has NO ready
 * number gets its web home (`ownerKey` = `web:owner`). Pure.
 */
export function khoPrincipalsOf(accounts: readonly KhoAccount[]): KhoPrincipal[] {
  const out: KhoPrincipal[] = [];
  const seen = new Set<string>();
  const numbered = new Set<number>();
  for (const a of accounts) {
    if (!numberReady(a)) continue;
    numbered.add(a.tenantId);
    const owner = a.ownerUserId.trim();
    if (seen.has(`${a.tenantId}|${owner}`)) continue;
    seen.add(`${a.tenantId}|${owner}`);
    out.push({ tenantId: a.tenantId, accountId: a.id, principalHash: a.ownerAgent!.principal!.userHash, ownerKey: owner, via: "number" });
  }
  for (const a of accounts) {
    if (!webHomeReady(a) || numbered.has(a.tenantId) || seen.has(`${a.tenantId}|web:owner`)) continue;
    seen.add(`${a.tenantId}|web:owner`);
    out.push({ tenantId: a.tenantId, accountId: a.id, principalHash: a.ownerAgent!.principal!.userHash.toLowerCase(), ownerKey: "web:owner", via: "web_home" });
  }
  return out;
}

/** Tenants that have accounts on this cell but no Kho the sweeps can scan (for the "why nothing happens" line of the dashboards). Pure. */
export function unsweptTenantsOf(accounts: readonly KhoAccount[], principals: readonly KhoPrincipal[]): Map<number, string[]> {
  const swept = new Set(principals.map((p) => p.tenantId));
  const out = new Map<number, string[]>();
  for (const a of accounts) {
    if (a.tenantId <= 0 || swept.has(a.tenantId)) continue;
    if (a.enabled === false && !isWebHomeAccountId(a.id)) continue; // a switched-off number is not a reason
    out.set(a.tenantId, [...(out.get(a.tenantId) ?? []), a.id]);
  }
  return out;
}

/** The accounts a sweep reads: every row (the web home is stored `enabled = false` on purpose, it is never a Zalo login). */
export async function listKhoAccounts(): Promise<KhoAccount[]> {
  return listAccounts();
}
