import { isWebHomeAccountId } from "../conversation/web-home-store.js";
import { getDb } from "../db/index.js";

/**
 * R-CLIENT-TREE (CANON v1.132, PHASE-0.91 doc 61/81/91) - one place that names the tree every dashboard page uses:
 * Client (domain + key) › platform group › account / page / site › items. Sessions, Lịch hẹn and Memory all call these
 * helpers so the same client and the same channel always carry the same label.
 *
 * The domain is the host of the tenant's `callback_url` (the site the Hub registered); `client_instance_id` is an opaque
 * Hub id, never shown as a name. A tenant the cell has not seen yet is shown by its key alone.
 */

export type PlatformGroup = "zalo" | "facebook" | "web" | "zalo_oa" | "tiktok_shop" | "shopee" | "other";

/** R-CT-3: one-way map from the contact/thread `platform` (R-CID-5b) to its UI group */
export function platformGroup(platform: string | null | undefined): PlatformGroup {
  switch ((platform ?? "").toLowerCase()) {
    case "zalo":
      return "zalo";
    case "messenger":
    case "fb":
    case "fb_group":
      return "facebook";
    case "wp":
    case "web_guest":
      return "web";
    case "zalo_oa":
      return "zalo_oa";
    case "tiktok_shop":
      return "tiktok_shop";
    case "shopee":
      return "shopee";
    default:
      return "other";
  }
}

export const PLATFORM_GROUP_LABEL: Record<PlatformGroup, string> = {
  zalo: "Zalo cá nhân",
  facebook: "Facebook",
  web: "Web",
  zalo_oa: "Zalo OA",
  tiktok_shop: "TikTok Shop",
  shopee: "Shopee",
  other: "Khác",
};

/** Platform of a cell account: the tenant web home (`web-<keyId>`) is the site's web channel, every other account a Zalo number */
export function platformOfAccount(accountId: string): "wp" | "zalo" {
  return isWebHomeAccountId(accountId) ? "wp" : "zalo";
}

export type ClientRef = {
  tenantId: number;
  /** `k-<key_id>` - stable, always present */
  key: string;
  /** host of the site, '' when the cell has not seen the tenant's callback yet */
  domain: string;
  /** what the UI prints: `domain · k-12`, or `k-12` alone */
  label: string;
};

export function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** Pure: the label of one tenant from its row */
export function clientRefOf(tenantId: number, callbackUrl: string | null | undefined): ClientRef {
  const key = tenantId > 0 ? `k-${tenantId}` : "cell";
  const domain = hostOf(callbackUrl);
  return { tenantId, key, domain, label: domain ? `${domain} · ${key}` : tenantId > 0 ? key : "Số của cell" };
}

/** Labels for many tenants in ONE query (never one query per row) */
export async function clientRefs(tenantIds: Iterable<number>): Promise<Map<number, ClientRef>> {
  const ids = [...new Set([...tenantIds].filter((n) => Number.isFinite(n)))];
  const out = new Map<number, ClientRef>();
  const positive = ids.filter((n) => n > 0);
  const urls = new Map<number, string>();
  if (positive.length > 0) {
    const rows = await getDb().all<{ key_id: number; callback_url: string }>(
      `SELECT key_id, callback_url FROM tenants WHERE key_id IN (${positive.map(() => "?").join(",")})`,
      positive,
    );
    for (const r of rows) urls.set(Number(r.key_id), r.callback_url);
  }
  for (const id of ids) out.set(id, clientRefOf(id, urls.get(id)));
  return out;
}

const GROUP_PLATFORMS: Record<PlatformGroup, string[]> = {
  zalo: ["zalo"],
  facebook: ["messenger", "fb", "fb_group"],
  web: ["wp", "web_guest"],
  zalo_oa: ["zalo_oa"],
  tiktok_shop: ["tiktok_shop"],
  shopee: ["shopee"],
  other: [],
};

/** Reverse of platformGroup(): the `platform` values to filter on for one group (SQL `IN`) */
export function platformsOfGroup(group: string | null | undefined): string[] | null {
  return group && group in GROUP_PLATFORMS ? GROUP_PLATFORMS[group as PlatformGroup] : null;
}

/** `k-37` (or a bare `37` of ≤ 6 digits - a phone number is never read as a key) typed in a search box ⇒ tenant 37 */
export function tenantIdFromQuery(q: string): number | null {
  const s = q.trim();
  const m = /^k-(\d{1,18})$/i.exec(s) ?? /^(\d{1,6})$/.exec(s);
  return m ? Number(m[1]) : null;
}

/** Surface of a thread (a filter, never a tree level - R-CT-5) */
export function surfaceOf(platform: string, threadId: string, threadType: number): string {
  if (platform === "wp" || platform === "web_guest") return threadId.startsWith("web:gpt:") ? "gpt" : threadId.startsWith("web:twinchat:") ? "twinchat" : "web";
  if (platform === "messenger") return "messenger";
  if (platform === "fb" || platform === "fb_group") return "comment";
  return threadType === 1 ? "group" : "direct";
}
