import { env } from "../config/env.js";
import { getDb, nowIso } from "../db/index.js";
import { upsertSql } from "../db/sql.js";

/**
 * Bảng `tenants` (10 §2): tenant = exact `key_id` của Hub (R-LLM-KEY-ONLY).
 * Dòng được tạo/cập nhật khi Hub gọi bất kỳ route `/wp/*` nào với header tenant
 * hợp lệ (Hub đã xác thực bằng cell secret nên header là đáng tin). Không có
 * đường tự đăng ký từ client - cell không có cổng cho client (01 §1).
 */

export type TenantStatus = "active" | "suspended" | "deleted";

export type TenantRow = {
  keyId: number;
  clientInstanceId: string;
  callbackUrl: string;
  status: TenantStatus;
  /** version của config_bundle đã áp dụng gần nhất (01 §5.5) */
  configVersion: number;
  configAppliedAt: string | null;
  /** PHASE-017 D017-5 — nền tảng site đã khai nhận được (config_bundle 1.3). Rỗng = chỉ Zalo. */
  acceptsPlatforms: string[];
  /** [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-6 — đích phát tin (config_bundle `targets`). Rỗng = chỉ site WP (như cũ). */
  deliveryTargets: string[];
  createdAt: string;
  updatedAt: string;
};

type Row = {
  key_id: number;
  client_instance_id: string;
  callback_url: string;
  status: string;
  config_version: number;
  config_applied_at: string | null;
  accepts_platforms?: string | null;
  delivery_targets?: string | null;
  created_at: string;
  updated_at: string;
};

const toRow = (r: Row): TenantRow => ({
  keyId: Number(r.key_id),
  clientInstanceId: r.client_instance_id,
  callbackUrl: r.callback_url,
  status: (["active", "suspended", "deleted"].includes(r.status) ? r.status : "active") as TenantStatus,
  configVersion: Number(r.config_version),
  configAppliedAt: r.config_applied_at,
  acceptsPlatforms: (r.accepts_platforms ?? "").split(",").map((x) => x.trim()).filter(Boolean),
  deliveryTargets: (r.delivery_targets ?? "").split(",").map((x) => x.trim()).filter(Boolean),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function getTenant(keyId: number): Promise<TenantRow | null> {
  const row = await getDb().get<Row>("SELECT * FROM tenants WHERE key_id = ?", [keyId]);
  return row ? toRow(row) : null;
}

export async function listTenants(): Promise<TenantRow[]> {
  return (await getDb().all<Row>("SELECT * FROM tenants ORDER BY key_id")).map(toRow);
}

/**
 * Ghi nhận tenant từ header của một request đã qua `requireService`. Tenant đã
 * bị `deleted` thì KHÔNG hồi sinh (trả null để middleware trả 404) - xoá tenant
 * là quyết định có audit (1c-5), một request lạc không được làm sống lại.
 */
// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — Hub header X-BizCity-Client-Site ⇒ site host, or '' when not a plain hostname
export function bizcitySiteHostOf(raw: string | null | undefined): string {
  const h = (raw ?? "").trim().toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9.-]{1,253}$/.test(h) && h.includes(".") && !h.startsWith(".") && !h.endsWith(".") && !h.includes("..") ? h : "";
}

/**
 * [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — MỘT KHOÁ MỘT DOMAIN (chủ chốt 2026-10-16, Q116-24): domain đầu tiên Hub báo cho khoá được GHIM (`tenants.callback_url`);
 * domain khác đến sau KHÔNG ghi đè (trước đây domain mới nhất thắng nên sổ có thể lẫn site). Chế độ `TENANT_DOMAIN_PIN`:
 *   off      ⇒ như cũ: domain mới nhất thắng
 *   warn     ⇒ giữ domain đã ghim, ghi log, KHÔNG từ chối (mặc định: chủ xem log rồi mới bật enforce)
 *   enforce  ⇒ giữ domain đã ghim và middleware trả 409 `domain_mismatch`
 * Site đổi domain thật ⇒ `clearTenantPin(keyId)` rồi lượt kế tiếp ghim domain mới. `www.` bị bỏ khi so (bizcitySiteHostOf).
 */
export type DomainPinMode = "off" | "warn" | "enforce";
export type TenantPin = "none" | "pinned" | "ok" | "mismatch";
export type TenantTouch = { tenant: TenantRow | null; pin: TenantPin; pinnedHost: string; seenHost: string };

const hostOfUrl = (u: string): string => bizcitySiteHostOf((u ?? "").replace(/^https?:\/\//i, "").split("/")[0] ?? "");

export async function touchTenant(keyId: number, clientInstanceId: string, siteHost = "", mode?: DomainPinMode): Promise<TenantRow | null> {
  return (await touchTenantPinned(keyId, clientInstanceId, siteHost, mode)).tenant;
}

export async function touchTenantPinned(keyId: number, clientInstanceId: string, siteHost = "", mode: DomainPinMode = env.TENANT_DOMAIN_PIN): Promise<TenantTouch> {
  const db = getDb();
  const now = nowIso();
  // [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — the site host rides the same upsert as `https://<host>` (client-ref reads its host); '' keeps the stored value
  const seenHost = bizcitySiteHostOf(siteHost);
  const stored = await db.get<{ callback_url: string; status: string }>("SELECT callback_url, status FROM tenants WHERE key_id = ?", [keyId]);
  const pinnedHost = stored && stored.status !== "deleted" ? hostOfUrl(stored.callback_url) : "";
  const mismatch = mode !== "off" && seenHost !== "" && pinnedHost !== "" && seenHost !== pinnedHost;
  const host = mismatch ? "" : seenHost; // domain lạ không bao giờ ghi đè domain đã ghim
  await db.run(
    upsertSql(
      {
        table: "tenants",
        insert: ["key_id", "client_instance_id", "callback_url", "status", "created_at", "updated_at"],
        conflict: ["key_id"],
        update: {
          client_instance_id:
            "CASE WHEN EXCLUDED.client_instance_id != '' THEN EXCLUDED.client_instance_id ELSE client_instance_id END",
          callback_url: "CASE WHEN EXCLUDED.callback_url != '' THEN EXCLUDED.callback_url ELSE callback_url END",
          updated_at: "EXCLUDED.updated_at",
        },
        updateWhere: "status != 'deleted'",
      },
      db.dialect,
    ),
    [keyId, clientInstanceId, host ? `https://${host}` : "", "active", now, now],
  );
  const t = await getTenant(keyId);
  const tenant = t && t.status !== "deleted" ? t : null;
  const pin: TenantPin = mismatch ? "mismatch" : seenHost === "" ? "none" : pinnedHost === "" ? "pinned" : "ok";
  return { tenant, pin, pinnedHost, seenHost };
}

/** [2026-10-16 01:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I2 — site đổi domain thật: xoá ghim, lượt kế tiếp ghim domain mới (việc của người vận hành, không có đường từ client) */
export async function clearTenantPin(keyId: number): Promise<void> {
  await getDb().run("UPDATE tenants SET callback_url = '', updated_at = ? WHERE key_id = ?", [nowIso(), keyId]);
}

export async function setTenantCallbackUrl(keyId: number, callbackUrl: string): Promise<void> {
  await getDb().run("UPDATE tenants SET callback_url = ?, updated_at = ? WHERE key_id = ?", [
    callbackUrl,
    nowIso(),
    keyId,
  ]);
}

export async function setTenantStatus(keyId: number, status: TenantStatus): Promise<void> {
  await getDb().run("UPDATE tenants SET status = ?, updated_at = ? WHERE key_id = ?", [status, nowIso(), keyId]);
}

/**
 * Ghi version bundle đã áp dụng. Chỉ tăng, không lùi (T-7: cell bỏ bundle cũ).
 * Trả false nếu `version` không lớn hơn version đang lưu.
 */
export async function advanceConfigVersion(keyId: number, version: number): Promise<boolean> {
  const r = await getDb().run(
    "UPDATE tenants SET config_version = ?, config_applied_at = ?, updated_at = ? WHERE key_id = ? AND config_version < ?",
    [version, nowIso(), nowIso(), keyId, version],
  );
  return r.changes > 0;
}

/**
 * [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 D017-5 — ghi nền tảng site nhận được (từ config_bundle 1.3).
 * Cell chỉ tạo nick / phát sự kiện Facebook cho tenant có `facebook_personal` ở đây: site cũ không biết trường
 * `platform` sẽ ghi tin Facebook vào hộp thư Zalo.
 */
export async function setAcceptedPlatforms(keyId: number, platforms: readonly string[]): Promise<void> {
  const v = [...new Set(platforms.map((p) => p.trim()).filter(Boolean))].sort().join(",");
  await getDb().run("UPDATE tenants SET accepts_platforms = ?, updated_at = ? WHERE key_id = ?", [v, nowIso(), keyId]);
}

/** [2026-11-26 06:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-6 — ghi đích phát tin (D018-2). Chỉ nhận `wp`, `cake`; `wp` là mặc định ngầm nên không lưu. */
export const DELIVERY_TARGETS = ["wp", "cake"] as const;
export async function setDeliveryTargets(keyId: number, targets: readonly string[]): Promise<void> {
  const v = [...new Set(targets.map((t) => t.trim()).filter((t) => t === "cake"))].sort().join(",");
  await getDb().run("UPDATE tenants SET delivery_targets = ?, updated_at = ? WHERE key_id = ?", [v, nowIso(), keyId]);
}

/** Tenant có bật Open CRM (Cake) không — chỉ khi đó cell phát bizcity_touch@1. */
export async function tenantTargetsCake(keyId: number): Promise<boolean> {
  return (await getTenant(keyId))?.deliveryTargets.includes("cake") ?? false;
}

export async function tenantAcceptsPlatform(keyId: number, platform: string): Promise<boolean> {
  if (platform === "zalo_personal") return true; // mọi site đều nhận Zalo
  return (await getTenant(keyId))?.acceptsPlatforms.includes(platform) ?? false;
}
