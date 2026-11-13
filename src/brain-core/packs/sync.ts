// @axis twin-agent-axis@1 pack projection-pack@1
import { listAccountsOfTenant, type AccountConfig } from "../../config/account-store.js";
import type { AgentMode, OwnerAgentBlock } from "../../config/owner-agent-block.js";
import { env } from "../../config/env.js";
import { getDb } from "../../db/index.js";
import { getSnapshot } from "../entitlement/store.js";
import { brainLogger } from "../log.js";
import { fetchPackPage, listPacksRemote, type PackClientDeps, type PackList } from "./hub-pack-client.js";
// [2026-10-07 11:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B4 — nhật ký đồng bộ cho trang Client & MCP
import { bizcityNoteClientSync } from "./client-sync-log.js";
import { cleanPackItems } from "./pack-items.js";
import {
  deletePack,
  deletePacksNotOf,
  getPackMeta,
  isBaseAudiencePackKind,
  isPackKind,
  isPersonalPackKind,
  isPersonScopable,
  packBytes,
  packRowHash,
  replacePack,
  tenantPackBytes,
  OWNER_PACK_KINDS,
  PACK_KIND_MODE,
  SITE_PACK_HASH,
  type PackKind,
} from "./store.js";

const log = brainLogger("pack-sync");

/**
 * PHASE-0.87 BC-3 - pull projection packs of a number (generalises the C-4 knowledge sync). Trigger: after a bundle
 * that carries `owner_agent`, on `POST /wp/packs/invalidate`, every 10 min (reconcile), and in the background when a
 * turn reads a pack whose last check is older than 60 s (freshness, D-TAA-3) - never synchronously on the reply path.
 *
 * Rules (projection-pack@1 §7): list 304 ⇒ nothing written; a kind whose version is unchanged and not stale ⇒ skipped;
 * pull ALL pages then replace in one upsert; any failure ⇒ old copy kept; over the tenant byte cap ⇒ old copy kept +
 * `capped`; kind `enabled:false` ⇒ local copy deleted (the site says the owner/mode is gone); the list's
 * `owner_user_id_hash` must equal the principal asked for, otherwise nothing is stored (`owner_mismatch`).
 *
 * Wave 2 W2-9 (projection-pack@1.2.0, fixture `taa/packs.principal.json`): one list per PRINCIPAL of the number - the
 * owner first, then each staff member with at least one pack mode - each call carrying `principal=<user_hash>` (the
 * owner too). Per-person kinds are stored under that person's hash; a site-wide kind is pulled once per run (from the
 * first principal whose list enables it) and stored under SITE_PACK_HASH; it is deleted only when every list of the
 * run was read and none enables it. Rows of principals no longer in the bundle are deleted first.
 */

export const PACK_RECONCILE_MS = 10 * 60_000;
export const PACK_FRESHNESS_MS = 60_000;
export const DEFAULT_PACK_MAX_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 200;

type PrincipalCode = "ok" | "not_modified" | "hub_unreachable" | "owner_mismatch" | "partial";

export type PackSyncReport = {
  code: "ok" | "disabled" | "busy" | PrincipalCode;
  pulled: PackKind[];
  unchanged: PackKind[];
  deleted: PackKind[];
  errors: { kind: string; code: string }[];
  capped: boolean;
  /** W2-9: outcome per principal, in sync order (role only - never the hash) */
  principals: { role: "owner" | "staff"; code: PrincipalCode }[];
};

/** A principal whose packs the cell keeps for one number */
export type PackPrincipal = { role: "owner" | "staff"; userHash: string; modes: AgentMode[] };

const PACK_MODES = new Set<string>(Object.values(PACK_KIND_MODE));

/** W2-9: owner (if any) then each staff member with at least one pack mode; duplicates of a hash dropped. Pure. */
export function packPrincipalsOf(block: OwnerAgentBlock | null | undefined): PackPrincipal[] {
  if (!block?.enabled) return [];
  const out: PackPrincipal[] = [];
  if (block.principal) out.push({ role: "owner", userHash: block.principal.userHash, modes: [...block.principal.modes] });
  for (const s of block.staff ?? []) {
    if (!s.modes.some((m) => PACK_MODES.has(m))) continue;
    if (out.some((p) => p.userHash === s.userHash)) continue;
    out.push({ role: "staff", userHash: s.userHash, modes: [...s.modes] });
  }
  return out;
}

const lists = new Map<string, PackList>();
const running = new Set<string>();
const checkedAt = new Map<string, number>();
const keyOf = (tenantId: number, accountId: string) => `${tenantId}|${accountId}`;
const listKeyOf = (tenantId: number, accountId: string, userHash: string) => `${tenantId}|${accountId}|${userHash}`;

async function isStale(tenantId: number, accountId: string, kind: PackKind, userHash: string, person = false): Promise<boolean> {
  const r = await getDb().get<{ stale: number }>("SELECT stale FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?", [
    tenantId,
    accountId,
    kind,
    packRowHash(kind, userHash, person),
  ]);
  return Number(r?.stale ?? 0) === 1;
}

function overallCode(codes: PrincipalCode[]): PackSyncReport["code"] {
  if (codes.length === 0) return "disabled";
  if (codes.every((c) => c === codes[0])) return codes[0]!;
  if (codes.every((c) => c === "ok" || c === "not_modified")) return "ok";
  return "partial";
}

export async function syncAccountPacks(
  tenantId: number,
  account: Pick<AccountConfig, "id" | "ownerAgent">,
  deps: PackClientDeps & { capBytes?: number } = {},
): Promise<PackSyncReport> {
  const report: PackSyncReport = { code: "ok", pulled: [], unchanged: [], deleted: [], errors: [], capped: false, principals: [] };
  if (!env.CELL_SECRET || tenantId <= 0) return { ...report, code: "disabled" };
  const k = keyOf(tenantId, account.id);
  if (running.has(k)) return { ...report, code: "busy" };
  running.add(k);
  try {
    const principals = packPrincipalsOf(account.ownerAgent);
    if (principals.length === 0) {
      // Owner block gone from the bundle ⇒ no pack of this number may stay on the cell
      for (const kind of OWNER_PACK_KINDS) {
        if (await getPackMeta(tenantId, account.id, kind)) {
          await deletePack(tenantId, account.id, kind);
          report.deleted.push(kind);
        }
      }
      for (const key of [...lists.keys()]) if (key.startsWith(`${k}|`)) lists.delete(key);
      return { ...report, code: "disabled" };
    }
    // W2-9: nhân sự bị xoá/tạm ngưng (hoặc chủ đổi người) ⇒ gói riêng của họ rời cell ngay, trước khi kéo gì
    await deletePacksNotOf(tenantId, account.id, principals.map((p) => p.userHash));

    const cap = deps.capBytes ?? (await getSnapshot(tenantId))?.knowledge_max_bytes ?? DEFAULT_PACK_MAX_BYTES;
    const site = { handled: new Set<PackKind>(), disabled: new Set<PackKind>(), allListsRead: true };
    for (const p of principals) {
      const code = await syncPrincipal(tenantId, account.id, p, cap, deps, report, site);
      if (code !== "ok" && code !== "not_modified") site.allListsRead = false;
      report.principals.push({ role: p.role, code });
    }
    // Site-wide kind: delete the single copy only when every list was read this run and none enabled it
    if (site.allListsRead) {
      for (const kind of site.disabled) {
        if (site.handled.has(kind)) continue;
        if (await getPackMeta(tenantId, account.id, kind, SITE_PACK_HASH)) {
          await deletePack(tenantId, account.id, kind, SITE_PACK_HASH);
          report.deleted.push(kind);
        }
      }
    }
    report.code = overallCode(report.principals.map((p) => p.code));
    bizcityNoteClientSync(tenantId, account.id, { kind: "pack_sync", ok: report.code === "ok" || report.code === "not_modified", detail: { code: report.code, pulled: report.pulled, unchanged: report.unchanged, deleted: report.deleted, errors: report.errors, capped: report.capped } });
    return report;
  } catch (err) {
    log.warn({ tenantId, err: err instanceof Error ? err.message : String(err) }, "Đồng bộ gói lỗi - giữ bản cũ");
    bizcityNoteClientSync(tenantId, account.id, { kind: "pack_sync", ok: false, detail: { code: "hub_unreachable" } });
    return { ...report, code: "hub_unreachable" };
  } finally {
    running.delete(k);
  }
}

async function syncPrincipal(
  tenantId: number,
  accountId: string,
  p: PackPrincipal,
  cap: number,
  deps: PackClientDeps,
  report: PackSyncReport,
  site: { handled: Set<PackKind>; disabled: Set<PackKind> },
): Promise<PrincipalCode> {
  const lk = listKeyOf(tenantId, accountId, p.userHash);
  const prev = lists.get(lk);
  const r = await listPacksRemote(tenantId, accountId, prev?.etag ?? "", deps, p.userHash);
  let list: PackList | undefined;
  if (r.ok && r.status === 304) list = prev;
  else if (r.ok && r.status === 200) list = r.body;
  else {
    log.warn({ tenantId, role: p.role, status: r.status, code: !r.ok ? r.code : "" }, "Không lấy được danh sách gói - giữ bản cũ");
    return "hub_unreachable";
  }
  checkedAt.set(keyOf(tenantId, accountId), Date.now());
  if (!list) return "not_modified";
  if (list.owner_user_id_hash && list.owner_user_id_hash !== p.userHash) {
    // Không log hash - chỉ báo lệch (site cũ bỏ qua `principal` ⇒ trả gói của chủ cho lượt nhân sự: không lưu)
    log.warn({ tenantId, role: p.role }, "Chủ của gói khác principal đang kéo - không lưu");
    return "owner_mismatch";
  }
  if (r.ok && r.status === 200) lists.set(lk, r.body);

  let anyStale = false;
  let errors = 0;
  let capped = false;
  let pulled = 0;
  for (const entry of list.packs) {
    if (!isPackKind(entry.kind)) continue; // kind of a later wave - ignored
    const kind = entry.kind;
    // BC-15 (D-TAA-7): the site scoped this kind to the principal (lead/agent) ⇒ their own row, never the shared one
    const person = isPersonScopable(kind) && entry.scope === "person";
    if (isPersonScopable(kind) && !person && (await getPackMeta(tenantId, accountId, kind, p.userHash, true))) {
      await deletePack(tenantId, accountId, kind, p.userHash, true); // scope went back to shop (e.g. promoted to supervisor)
    }
    const personal = isPersonalPackKind(kind) || person;
    if (!personal && site.handled.has(kind)) continue; // site-wide copy already settled by an earlier principal
    // The site decides; the cell still refuses to store a kind of a mode this principal does not hold - except an
    // audience-base kind (L2-6 `catalog`: public shop facts every turn may read), which only needs the site to enable it
    const enabled = entry.enabled && (isBaseAudiencePackKind(kind) || p.modes.includes(PACK_KIND_MODE[kind]));
    if (!enabled) {
      if (!personal) site.disabled.add(kind);
      else if (await getPackMeta(tenantId, accountId, kind, p.userHash, person)) {
        await deletePack(tenantId, accountId, kind, p.userHash, person);
        report.deleted.push(kind);
      }
      continue;
    }
    if (!personal) site.handled.add(kind);
    let have = await getPackMeta(tenantId, accountId, kind, p.userHash, person);
    if (person && !have) {
      // Marker first: from now on this principal reads only its own row (empty ⇒ "chưa có dữ liệu"), even if the pull fails
      have = await replacePack(tenantId, accountId, { kind, userHash: p.userHash, version: "", asOf: "", items: [], person: true });
    }
    const stale = have ? await isStale(tenantId, accountId, kind, p.userHash, person) : false;
    anyStale ||= stale;
    if (have && have.version !== "" && !stale && entry.version && have.version === entry.version) {
      report.unchanged.push(kind);
      continue;
    }
    const outcome = await pullKind(tenantId, accountId, kind, p.userHash, cap, deps, person);
    if (outcome === "pulled") {
      report.pulled.push(kind);
      pulled++;
    } else if (outcome === "capped") {
      report.capped = capped = true;
      log.warn({ tenantId, kind, capBytes: cap }, "Gói vượt trần dung lượng của tenant - giữ bản cũ");
    } else {
      report.errors.push({ kind, code: outcome });
      errors++;
    }
  }
  if (errors > 0 || capped) return "partial";
  if (r.ok && r.status === 304 && pulled === 0 && !anyStale) return "not_modified";
  return "ok";
}

async function pullKind(tenantId: number, accountId: string, kind: PackKind, userHash: string, cap: number, deps: PackClientDeps, person = false): Promise<"pulled" | "capped" | string> {
  const items: unknown[] = [];
  let version = "";
  let asOf = "";
  let cursor = "";
  const base = await tenantPackBytes(tenantId, { accountId, kind, userHash, person });
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await fetchPackPage(tenantId, accountId, kind, cursor, deps, 200, userHash);
    if (!r.ok) return r.code;
    if (r.status !== 200) return "unexpected_304";
    if (r.body.kind !== kind) return "kind_mismatch";
    items.push(...cleanPackItems(kind, r.body.items));
    version = r.body.version || version;
    asOf = r.body.as_of || asOf;
    if (base + packBytes(items) > cap) return "capped";
    if (!r.body.next_cursor) break;
    cursor = r.body.next_cursor;
  }
  await replacePack(tenantId, accountId, { kind, userHash, version, asOf, items, person });
  return "pulled";
}

/** Tenant sync: every account with a pack principal (owner or staff) or with packs left to clean */
export async function syncTenantPacks(tenantId: number, deps: PackClientDeps = {}): Promise<Record<string, PackSyncReport["code"]>> {
  const out: Record<string, PackSyncReport["code"]> = {};
  const withPacks = new Set(
    (await getDb().all<{ account_id: string }>("SELECT DISTINCT account_id FROM projection_packs WHERE tenant_id = ?", [tenantId])).map((r) => r.account_id),
  );
  for (const a of await listAccountsOfTenant(tenantId)) {
    if (packPrincipalsOf(a.ownerAgent).length === 0 && !withPacks.has(a.id)) continue;
    out[a.id] = (await syncAccountPacks(tenantId, a, deps)).code;
  }
  return out;
}

const pending = new Map<string, ReturnType<typeof setTimeout>>();

/** Debounced background sync of one number (or a whole tenant with accountId ""). Never throws, never blocks. */
export function schedulePackSync(tenantId: number, accountId = "", delayMs = 2_000, deps: PackClientDeps = {}): void {
  if (tenantId <= 0 || !env.CELL_SECRET) return;
  const k = keyOf(tenantId, accountId);
  const t = pending.get(k);
  if (t) clearTimeout(t);
  const timer = setTimeout(() => {
    pending.delete(k);
    const run = accountId
      ? listAccountsOfTenant(tenantId).then((accs) => {
          const a = accs.find((x) => x.id === accountId);
          return a ? syncAccountPacks(tenantId, a, deps) : null;
        })
      : syncTenantPacks(tenantId, deps);
    void run.catch(() => {});
  }, delayMs);
  timer.unref?.();
  pending.set(k, timer);
}

/**
 * [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P8 — an AWAITED sync of one number with a ceiling: a day question
 * ("hôm nay ghi gì") waits at most `timeoutMs` for the latest copy, then answers from whatever is there (the sync goes on in
 * the background). Returns the report code, or "timeout". Never throws.
 */
export async function syncAccountPacksNow(tenantId: number, accountId: string, timeoutMs = 3_000): Promise<PackSyncReport["code"] | "timeout" | "no_account"> {
  if (tenantId <= 0 || !env.CELL_SECRET) return "disabled";
  try {
    const acc = (await listAccountsOfTenant(tenantId)).find((a) => a.id === accountId);
    if (!acc) return "no_account";
    checkedAt.set(keyOf(tenantId, accountId), Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
      timer.unref?.();
    });
    const run = syncAccountPacks(tenantId, acc).then((r) => r.code).catch(() => "timeout" as const);
    try {
      return await Promise.race([run, late]);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return "timeout";
  }
}

/** Freshness (60 s): a turn that read a pack asks for a background re-check when the last one is older than that */
export function refreshPacksIfOld(tenantId: number, accountId: string, now = Date.now()): boolean {
  const last = checkedAt.get(keyOf(tenantId, accountId)) ?? 0;
  if (now - last < PACK_FRESHNESS_MS) return false;
  checkedAt.set(keyOf(tenantId, accountId), now); // one schedule per window even if many turns read
  schedulePackSync(tenantId, accountId, 200);
  return true;
}

let interval: ReturnType<typeof setInterval> | undefined;

export async function syncAllTenantsPacks(deps: PackClientDeps = {}): Promise<void> {
  const tenants = await getDb().all<{ tenant_id: number }>(
    "SELECT DISTINCT tenant_id FROM accounts WHERE tenant_id > 0 AND owner_agent_json IS NOT NULL UNION SELECT DISTINCT tenant_id FROM projection_packs",
  );
  for (const t of tenants) await syncTenantPacks(Number(t.tenant_id), deps);
}

export function startPackSync(): void {
  if (interval || !env.CELL_SECRET || !env.HUB_BASE_URL) return;
  const run = () => void syncAllTenantsPacks().catch((err) => log.warn({ err }, "Đồng bộ gói định kỳ lỗi"));
  interval = setInterval(run, PACK_RECONCILE_MS);
  interval.unref();
  setTimeout(run, 20_000).unref();
}

export function stopPackSync(): void {
  if (interval) clearInterval(interval);
  interval = undefined;
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
}

/** Test only */
export function resetPackSyncMemory(): void {
  lists.clear();
  running.clear();
  checkedAt.clear();
}
