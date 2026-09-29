import { env } from "../config/env.js";
import { getDb, nowIso } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { audit } from "../tenant/audit-log.js";
import { listAccountIdsOfTenant, tenantIdOf } from "../tenant/tenant-registry.js";
import { getTenant, listTenants } from "../tenant/tenant-store.js";
import { applyConfigBundle, configBundleSchema } from "./config-bundle.js";

const log = createLogger("config-reconciler");

/**
 * D-ZA-2 (doc 22 §4, 23 §6) - KÉO đối soát cấu hình, lưới an toàn cho đường ĐẨY (4a-8).
 *
 * Đẩy (WP → Hub → `PUT /wp/config`) nhanh nhưng mất được: Hub/cell down lúc site lưu,
 * cell mới, DB khôi phục từ backup cũ. Cell tự hỏi lại qua Hub:
 *   `POST <HUB_BASE_URL>/zalo-hub/config-pull {key_id, have_version}` (Bearer CELL_SECRET)
 * Hub hỏi site bằng kênh callback theo số (cell không bao giờ biết URL hay credential của site)
 * và chỉ trả account của key đó nằm trên CHÍNH cell này.
 *
 * Khi nào: lúc khởi động, mỗi 10 phút, và khi có tin tới số của tenant CHƯA có cấu hình
 * (`config_version = 0`, chạy nền - tin đó vẫn đi theo mode hiện tại, mặc định manual, và vẫn về CRM).
 * Áp dụng bằng CHÍNH `applyConfigBundle` của `PUT /wp/config` (cùng kiểm, cùng luật version chỉ tăng).
 * Lỗi ⇒ giữ nguyên cấu hình cũ; không bao giờ xoá gì vì kéo lỗi.
 */
export const RECONCILE_INTERVAL_MS = 10 * 60_000;
const FIRST_MESSAGE_COOLDOWN_MS = 60_000;
const PULL_TIMEOUT_MS = 15_000;

export type ReconcileCode =
  | "disabled"
  | "tenant_inactive"
  | "unchanged"
  | "applied"
  | "stale"
  | "invalid_bundle"
  | "hub_unreachable"
  | string;

type Deps = { fetch?: typeof fetch; now?: () => number };

function hubPullUrl(): string {
  return `${env.HUB_BASE_URL.replace(/\/+$/, "")}/zalo-hub/config-pull`;
}

async function markChecked(keyId: number, sourceUpdatedAt?: number): Promise<void> {
  const src = sourceUpdatedAt && sourceUpdatedAt > 0 ? new Date(sourceUpdatedAt * 1000).toISOString() : null;
  await getDb().run(
    src
      ? "UPDATE tenants SET config_checked_at = ?, config_source_updated_at = ? WHERE key_id = ?"
      : "UPDATE tenants SET config_checked_at = ? WHERE key_id = ?",
    src ? [nowIso(), src, keyId] : [nowIso(), keyId],
  );
}

/** Đối soát MỘT tenant. Không ném - trả mã để log/metrics/test. */
export async function reconcileTenant(keyId: number, deps: Deps = {}): Promise<{ code: ReconcileCode; version?: number }> {
  if (!env.CELL_SECRET || !env.HUB_BASE_URL) return { code: "disabled" };
  const tenant = await getTenant(keyId);
  if (!tenant || tenant.status !== "active") return { code: "tenant_inactive" };
  const have = tenant.configVersion;
  let status = 0;
  let body: Record<string, unknown> = {};
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(hubPullUrl(), {
      method: "POST",
      headers: { authorization: `Bearer ${env.CELL_SECRET}`, "content-type": "application/json", "x-bizcity-cell-id": env.CELL_ID },
      body: JSON.stringify({ key_id: keyId, have_version: have }),
      signal: AbortSignal.timeout(PULL_TIMEOUT_MS),
    });
    status = res.status;
    body = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  } catch (err) {
    log.warn({ keyId, err: err instanceof Error ? err.message : String(err) }, "Không gọi được Hub config-pull - giữ cấu hình cũ");
    return { code: "hub_unreachable" };
  }
  if (status < 200 || status >= 300 || body.ok !== true) {
    const code = typeof body.code === "string" && body.code ? body.code : `http_${status}`;
    log.warn({ keyId, status, code }, "Hub config-pull từ chối - giữ cấu hình cũ");
    return { code };
  }
  const version = Number(body.version ?? 0);
  const sourceAt = Number(body.source_updated_at ?? 0);
  if (body.code === "unchanged" || version <= have || !body.config_bundle) {
    await markChecked(keyId, sourceAt);
    return { code: "unchanged", version: have };
  }
  const parsed = configBundleSchema.safeParse(body.config_bundle);
  if (!parsed.success) {
    log.warn({ keyId, issues: parsed.error.issues.length }, "Bundle kéo về không hợp lệ - giữ cấu hình cũ");
    return { code: "invalid_bundle" };
  }
  const result = await applyConfigBundle(keyId, parsed.data);
  if (!result.ok) return { code: "invalid_bundle" };
  await markChecked(keyId, sourceAt);
  const stale = result.ignored.includes("stale_version");
  if (!stale) {
    await audit({
      tenantId: keyId,
      actor: "cell",
      action: "config.pull",
      detail: { version: result.version_applied, from: have, agents: result.applied.agents.length, accounts: result.applied.accounts.length, ignored: result.ignored.length },
    });
    log.info({ keyId, from: have, version: result.version_applied }, "Đã kéo và áp cấu hình tenant (D-ZA-2)");
  }
  return { code: stale ? "stale" : "applied", version: result.version_applied };
}

/** Mọi tenant đang có số trên cell, tuần tự (một cell vài chục tenant - không cần song song). */
export async function reconcileAllTenants(deps: Deps = {}): Promise<Record<number, ReconcileCode>> {
  const out: Record<number, ReconcileCode> = {};
  for (const t of await listTenants()) {
    if (t.status !== "active" || listAccountIdsOfTenant(t.keyId).length === 0) continue;
    out[t.keyId] = (await reconcileTenant(t.keyId, deps)).code;
  }
  return out;
}

const configured = new Set<number>();
const lastAttempt = new Map<number, number>();

/**
 * Gọi ở đường tin đến (không await): số của tenant chưa từng có cấu hình ⇒ kéo ngay,
 * tối đa một lần mỗi phút mỗi tenant. Tenant đã có cấu hình được nhớ trong bộ nhớ nên
 * đường nóng không tốn truy vấn DB.
 */
export async function reconcileIfUnconfigured(accountId: string, deps: Deps = {}): Promise<ReconcileCode | null> {
  const keyId = tenantIdOf(accountId);
  if (keyId <= 0 || configured.has(keyId)) return null;
  const now = (deps.now ?? Date.now)();
  if (now - (lastAttempt.get(keyId) ?? 0) < FIRST_MESSAGE_COOLDOWN_MS) return null;
  lastAttempt.set(keyId, now);
  const t = await getTenant(keyId);
  if (t && t.configVersion > 0) {
    configured.add(keyId);
    return null;
  }
  const r = await reconcileTenant(keyId, deps);
  if (r.code === "applied" || r.code === "stale") configured.add(keyId);
  return r.code;
}

/** Chỉ cho test: quên trạng thái trong bộ nhớ */
export function resetReconcilerMemory(): void {
  configured.clear();
  lastAttempt.clear();
}

let timer: ReturnType<typeof setInterval> | undefined;

export function startConfigReconciler(): void {
  if (timer || !env.CELL_SECRET || !env.HUB_BASE_URL) return;
  const run = () =>
    void reconcileAllTenants().catch((err) => log.warn({ err }, "Đối soát cấu hình lỗi - thử lại lượt sau"));
  timer = setInterval(run, RECONCILE_INTERVAL_MS);
  timer.unref();
  // Chờ một nhịp sau khởi động để Hub/DB sẵn sàng
  setTimeout(run, 5_000).unref();
}

export function stopConfigReconciler(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
