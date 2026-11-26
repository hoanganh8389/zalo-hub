// @axis twin-agent-axis@1 pack projection-pack@1
import { getDb, nowIso, type DbExecutor } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";
import type { AgentMode } from "../../config/owner-agent-block.js";
import { isAgentRole, type TurnRole } from "../../agent/turn-role.js";

/**
 * PHASE-0.87 BC-3 - cell copy of projection packs (projection-pack@1 §7). Site owns the data; the cell only replaces a
 * kind with what it pulled. Every query is keyed by `tenant_id` first. A pack is ONE row (see migration 014): the upsert
 * of that row is the atomic replace, a failed pull never touches it (old copy kept).
 *
 * Wave 2 W2-9 (projection-pack@1.2.0, migration 015): the row key is `(tenant_id, account_id, kind, user_hash)` so the
 * owner and every staff member of one number keep their OWN per-person packs (`owner_knowledge`, `notebook_meta`,
 * `astro_self`) side by side. Site-wide kinds (`sales`/`orders`/`customers`/`stock`) are the same data for everyone
 * allowed, so they are stored ONCE per account under `user_hash = ''` (SITE_PACK_HASH) - reads still check the
 * reader's role + mode.
 *
 * PHASE-0.88 L2-6: kind `catalog` is audience base - `readPack` serves it to every role (customers too).
 *
 * Reads go through `readPack`, which enforces the turn's role, mode and principal (R-TAA-8):
 *   customer turn ⇒ `not_owner_turn`; mode not granted ⇒ `mode_not_allowed`; per-person pack of another user_hash
 *   (owner reading staff, staff reading owner or another staff) ⇒ `not_own_notebook`.
 */

/** Owner kinds, each belongs to one agent mode (agent-mode-access@1 §2). Wave 1: notebook; wave 2 (BC-4): the rest. */
export const PACK_KIND_MODE = {
  owner_knowledge: "notebook",
  notebook_meta: "notebook",
  sales: "sales",
  orders: "orders",
  customers: "customers",
  stock: "stock",
  astro_self: "astro_self",
  // PHASE-0.88 L2-6: product facts (bizcity://product/*) - pulled under mode stock, but audience BASE (see below)
  catalog: "stock",
  // [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — danh mục kịch bản (automation-scenario@1 §3): audience owner_agent, một bản mỗi số (SITE_PACK_HASH), lọc theo roles[] TẠI CELL; KHÔNG personal, KHÔNG base
  automation: "automation",
  // [2026-10-09 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2 — nhóm hàng (catalog-map.ts): kéo dưới mode stock, audience BASE như catalog
  catalog_map: "stock",
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101 S101-L6 — skill đã duyệt của site (SKILL.md, chỉ nhãn: name/description/tools/version;
  // thân đọc qua tool skills.get): audience owner_agent, một bản mỗi số (SITE_PACK_HASH) như automation; mode notebook
  skills: "notebook",
  // [2026-10-17 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-1 (S121-A2, I-1) — the person's document register (journal, doc-index@2): mode notebook, per person
  doc_index: "notebook",
  // [2026-10-20 06:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 G0 (B12) — bản đồ nhóm Zalo thư ký đang lo (group-index@1): một bản mỗi số (SITE_PACK_HASH), mode notebook;
  // đọc qua readGroupIndex — người gọi tự chặn theo bậc nhóm (D124-11), vì người được giao (bậc 2) không phải vai agent của số
  group_index: "notebook",
} as const satisfies Record<string, AgentMode>;

export type PackKind = keyof typeof PACK_KIND_MODE;
export const OWNER_PACK_KINDS = Object.keys(PACK_KIND_MODE) as PackKind[];

/** W2-9: kinds whose data belongs to ONE person (fixture `taa/packs.principal.json`) - stored per user_hash */
export const PERSONAL_PACK_KINDS: readonly PackKind[] = ["owner_knowledge", "notebook_meta", "astro_self", "doc_index"]; // [2026-10-17 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-1 (S121-A2, I-1)
/**
 * PHASE-0.88 L2-6 (doc 20 §2, principle 5): kinds whose AUDIENCE is base - public shop facts (name, price, stock label),
 * readable from the cell copy by every turn of the number, customers included ("khách hỏi giá ⇒ trả từ gói"). Still
 * pulled/stored only through a principal holding the mode (sync rule unchanged), stored once per account.
 */
export const BASE_AUDIENCE_PACK_KINDS: readonly PackKind[] = ["catalog", "catalog_map"]; // [2026-10-09 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2 — + catalog_map

export function isBaseAudiencePackKind(k: PackKind): boolean {
  return BASE_AUDIENCE_PACK_KINDS.includes(k);
}

/** W2-9: user_hash of the single per-account copy of a site-wide kind */
export const SITE_PACK_HASH = "";

export function isPackKind(k: string): k is PackKind {
  return Object.prototype.hasOwnProperty.call(PACK_KIND_MODE, k);
}

export function isPersonalPackKind(k: PackKind): boolean {
  return PERSONAL_PACK_KINDS.includes(k);
}

/**
 * BC-15 (D-TAA-7): kinds the site may send PER PERSON (`scope: "person"` in the list, e.g. `customers` of a CRM
 * lead/agent = only their assigned contacts); without that scope they stay the shared per-account copy.
 */
export const PERSON_SCOPABLE_PACK_KINDS: readonly PackKind[] = ["customers"];

export function isPersonScopable(k: PackKind): boolean {
  return PERSON_SCOPABLE_PACK_KINDS.includes(k);
}

/** Where a pack of `kind` read/written for `userHash` lives (site-wide kinds ⇒ SITE_PACK_HASH; `person` ⇒ that principal) */
export function packRowHash(kind: PackKind, userHash: string, person = false): string {
  return isPersonalPackKind(kind) || (person && isPersonScopable(kind)) ? userHash.slice(0, 128) : SITE_PACK_HASH;
}

export type OwnerKnowledgeItem = {
  chunk_id: string;
  notebook_id: number;
  source_id: number;
  source_title: string;
  text: string;
  hash: string;
  updated_at: string;
  /**
   * [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P43 — ngày ghi chú (Ymd) của
   * CHÍNH ghi chú này. Trước đây ngày chỉ nằm ở SỔ (`NotebookMetaItem.day_key`), nên khi
   * site gom mọi ghi chú vào một sổ (S99-P41) thì không còn đọc được ngày từ sổ nữa.
   * Vắng mặt = nguồn không có ngày (tải lên từ web, nhập URL) hoặc site còn bản cũ ⇒
   * rơi về cách cũ, không được coi là "ngày khác".
   */
  day_key?: string;
};
// [2026-10-12 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P31 — optional notebook card (site skeleton projection, S99-P30); absent on an older site.
export type NotebookMetaItem = {
  notebook_id: number; title: string; day_key: string; workspace_id: string; source_count: number; updated_at: string;
  topic?: string; summary?: string; tags?: string[]; skeleton_status?: string;
};

/**
 * [2026-10-17 11:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-1 (S121-A2, I-1) — rows of the `doc_index` pack (doc-index@2). `doc` = one document of the person's book: code TL-123 (file) or
 * JE-45 (entry without file). A sensitive kind arrives with code/kind/title/doc_date/state ONLY (no summary/key).
 * `shelf` = one row per kind (count, date range). `meta` carries the contract. Never a URL, hash, phone or uid.
 */
export type DocIndexDocItem = {
  row: "doc"; code: string; entry_id: number; kind: string; title: string; doc_date: string; state: string;
  summary?: string; key?: Record<string, string>; tags?: string[]; level?: string; nb?: number; updated_at?: string;
  /** [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M2/M3 (doc-index@3) — the spine columns of the row: layer, tier (L1 instant · L2 embed · L3 KG; null outside documents / notebook sources), who may be asked (aud), version, group, contact, the job it belongs to */
  layer?: string; tier?: "L1" | "L2" | "L3"; aud?: "owner" | "customer"; ver?: number; grp?: string; contact?: number; job_ref?: string;
};
export type DocIndexShelfItem = { row: "shelf"; kind: string; title: string; count: number; from: string; to: string };
/** doc-index@3 meta: `rev` = hash of the rest of the pack (equal ⇒ nothing changed), `principal` = the role the site built it for. */
export type DocIndexMetaItem = { row: "meta"; contract: string; rev?: string; principal?: string };
/** [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M2 (doc 20 §3) — label shelves: a notebook (NB-), a Twin Sheet book (label + rows), a skill (KN-, name + CURRENT version, never the body). */
export type DocIndexNotebookItem = { row: "notebook"; ref: string; nb: number; title: string; scope: string };
export type DocIndexSheetItem = { row: "sheet"; sheet_key: string; label: string; origin: string; rows: number; last_date: string };
export type DocIndexSkillItem = { row: "skill"; ref: string; name: string; ver: number; status: string };
/**
 * [2026-10-21 12:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-9, doc-index@3 `jobs[]`) — one job (JB-) of the person: goal, status, steps, product codes.
 * "Việc X tới đâu rồi" is answered from the prompt, no tool call. Never figures, evidence content or URLs (the site already leaves them out).
 */
export type DocIndexJobItem = {
  row: "job"; ref: string; entry_id: number; goal: string; status: string; steps: [number, number]; output_refs: string[]; skill?: string; updated_at?: string;
};
/** [2026-11-14 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B8 — one "ghi nhớ" note of the person (site shelf row note, ≤ 20 newest, outside the doc budget; never in a customer pack) */
export type DocIndexNoteItem = { row: "note"; code: string; entry_id: number; title: string; text: string; saved_at: string };
export type DocIndexItem = DocIndexDocItem | DocIndexShelfItem | DocIndexMetaItem | DocIndexJobItem | DocIndexNotebookItem | DocIndexSheetItem | DocIndexSkillItem | DocIndexNoteItem;

/** [2026-10-20 06:04 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 G0 — một dòng nhóm của gói `group_index` (group-index@1). Không UID, không nội dung tin, không nhãn người. */
export type GroupIndexGroupItem = {
  row: "group"; ref: string; gid: string; name: string; last_at: string; follow: boolean;
  files: { code: string; title: string; date: string }[];
  brief?: { ref: string; level: string; to: string; msg_count: number; lines: string[] };
};
export type GroupIndexItem = GroupIndexGroupItem | { row: "meta"; contract: string };

/**
 * Gói group_index của một số (bản duy nhất). KHÔNG kiểm vai: người gọi phải chặn trước — chủ (bậc 1) đọc mọi dòng, người được giao
 * (bậc 2) chỉ dòng của nhóm mình (groupTierOf). null = chưa có gói.
 */
export async function readGroupIndex(tenantId: number, accountId: string): Promise<{ asOf: string; groups: GroupIndexGroupItem[] } | null> {
  const r = await getDb().get<{ as_of: string; items: string }>(
    "SELECT as_of, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?",
    [tenantId, accountId, "group_index", SITE_PACK_HASH],
  );
  if (!r) return null;
  return { asOf: r.as_of, groups: parseItems<GroupIndexItem>(r.items).filter((i): i is GroupIndexGroupItem => i.row === "group") };
}

export type StoredPack = {
  kind: PackKind;
  accountId: string;
  userHash: string;
  version: string;
  asOf: string;
  bytes: number;
  itemCount: number;
  stale: boolean;
  syncedAt: string;
};

export type PackRead<T> = { ok: true; pack: StoredPack; items: T[] } | { ok: false; code: PackRefusal };
export type PackRefusal = "not_owner_turn" | "mode_not_allowed" | "not_own_notebook" | "pack_missing";

/** Principal of the turn reading the pack - from `resolveTurnRole`, never from the model */
export type PackReader = { role: TurnRole; modes: readonly string[]; userHash: string };

type Row = {
  kind: string;
  account_id: string;
  user_hash: string;
  version: string;
  as_of: string;
  bytes: number;
  item_count: number;
  stale: number;
  synced_at: string;
};

const META_COLS = "kind, account_id, user_hash, version, as_of, bytes, item_count, stale, synced_at";
const KEY_COLS = ["tenant_id", "account_id", "kind", "user_hash"];

const toPack = (r: Row): StoredPack => ({
  kind: r.kind as PackKind,
  accountId: r.account_id,
  userHash: r.user_hash,
  version: r.version,
  asOf: r.as_of,
  bytes: Number(r.bytes),
  itemCount: Number(r.item_count),
  stale: Number(r.stale) === 1,
  syncedAt: r.synced_at,
});

export function packBytes(items: unknown[]): number {
  return Buffer.byteLength(JSON.stringify(items), "utf8");
}

/**
 * Atomic replace of one (kind, principal) (one upsert). Bytes counted in UTF-8 bytes (fixes the C-4 chars/bytes drift).
 * A site-wide kind is always written under SITE_PACK_HASH whatever `userHash` the caller passes.
 */
export async function replacePack(
  tenantId: number,
  accountId: string,
  p: { kind: PackKind; userHash: string; version: string; asOf: string; items: unknown[]; person?: boolean },
  x: DbExecutor = getDb(),
): Promise<StoredPack> {
  const json = JSON.stringify(p.items);
  const row = {
    tenant_id: tenantId,
    account_id: accountId,
    kind: p.kind,
    user_hash: packRowHash(p.kind, p.userHash, p.person),
    version: p.version.slice(0, 64),
    as_of: p.asOf.slice(0, 40),
    bytes: Buffer.byteLength(json, "utf8"),
    item_count: p.items.length,
    items: json,
    stale: 0,
    synced_at: nowIso(),
  };
  const cols = Object.keys(row);
  await x.run(
    upsertSql(
      {
        table: "projection_packs",
        insert: cols,
        conflict: KEY_COLS,
        update: Object.fromEntries(cols.filter((c) => !KEY_COLS.includes(c)).map((c) => [c, `EXCLUDED.${c}`])),
      },
      x.dialect,
    ),
    Object.values(row),
  );
  return toPack({ ...row, stale: 0 });
}

export async function listPacks(tenantId: number, accountId?: string): Promise<StoredPack[]> {
  const rows = accountId
    ? await getDb().all<Row>(`SELECT ${META_COLS} FROM projection_packs WHERE tenant_id = ? AND account_id = ? ORDER BY kind, user_hash`, [tenantId, accountId])
    : await getDb().all<Row>(`SELECT ${META_COLS} FROM projection_packs WHERE tenant_id = ? ORDER BY account_id, kind, user_hash`, [tenantId]);
  return rows.map(toPack);
}

/**
 * Meta of one stored pack. `userHash` given ⇒ that principal's row (site-wide kinds map to SITE_PACK_HASH); omitted ⇒
 * the first row of the kind (wave-1 callers / single-principal numbers).
 */
export async function getPackMeta(tenantId: number, accountId: string, kind: PackKind, userHash?: string, person = false): Promise<StoredPack | null> {
  const r =
    userHash === undefined
      ? await getDb().get<Row>(`SELECT ${META_COLS} FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? ORDER BY user_hash LIMIT 1`, [tenantId, accountId, kind])
      : await getDb().get<Row>(`SELECT ${META_COLS} FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?`, [
          tenantId,
          accountId,
          kind,
          packRowHash(kind, userHash, person),
        ]);
  return r ? toPack(r) : null;
}

/** Total stored bytes of a tenant, optionally excluding one (account, kind, principal) that is about to be replaced */
export async function tenantPackBytes(tenantId: number, except?: { accountId: string; kind: PackKind; userHash?: string; person?: boolean }): Promise<number> {
  const r = except
    ? await getDb().get<{ b: number | null }>(
        "SELECT SUM(bytes) AS b FROM projection_packs WHERE tenant_id = ? AND NOT (account_id = ? AND kind = ? AND user_hash = ?)",
        [tenantId, except.accountId, except.kind, packRowHash(except.kind, except.userHash ?? "", except.person)],
      )
    : await getDb().get<{ b: number | null }>("SELECT SUM(bytes) AS b FROM projection_packs WHERE tenant_id = ?", [tenantId]);
  return Number(r?.b ?? 0);
}

/** Invalidate notice (SEAM-5): mark kinds stale (every principal's copy) so the next sync pulls them even if the version looks unchanged */
export async function markPacksStale(tenantId: number, accountId: string, kinds: readonly PackKind[]): Promise<number> {
  let n = 0;
  for (const k of kinds) {
    n += (await getDb().run("UPDATE projection_packs SET stale = 1 WHERE tenant_id = ? AND account_id = ? AND kind = ?", [tenantId, accountId, k])).changes;
  }
  return n;
}

/** Delete one kind: of one principal when `userHash` is given, else every principal's copy */
export async function deletePack(tenantId: number, accountId: string, kind: PackKind, userHash?: string, person = false): Promise<void> {
  if (userHash === undefined) {
    await getDb().run("DELETE FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ?", [tenantId, accountId, kind]);
    return;
  }
  await getDb().run("DELETE FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?", [
    tenantId,
    accountId,
    kind,
    packRowHash(kind, userHash, person),
  ]);
}

/**
 * W2-9: drop per-person rows of principals no longer in the bundle (staff removed / suspended, owner re-bound). Site-wide
 * rows (SITE_PACK_HASH) are left to the sync. Returns the number of rows removed.
 */
export async function deletePacksNotOf(tenantId: number, accountId: string, keepHashes: readonly string[]): Promise<number> {
  const keep = [SITE_PACK_HASH, ...keepHashes];
  const marks = keep.map(() => "?").join(", ");
  return (await getDb().run(`DELETE FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND user_hash NOT IN (${marks})`, [tenantId, accountId, ...keep])).changes;
}

/** Tenant deletion (projection-pack@1 §7.4). Account unbinding goes through `ACCOUNT_OWNED_TABLES`. */
export async function deleteTenantPacks(tenantId: number, x: DbExecutor = getDb()): Promise<number> {
  return (await x.run("DELETE FROM projection_packs WHERE tenant_id = ?", [tenantId])).changes;
}

/**
 * The only read path for a turn. Checks role, then mode, then principal; a pack of another user never leaves the store
 * even if the same number was re-bound to someone else and the old copy is still there. A per-person kind is read only
 * under the reader's own user_hash: if only someone else's copy exists the answer is `not_own_notebook`.
 */
export async function readPack<T>(tenantId: number, accountId: string, kind: PackKind, reader: PackReader): Promise<PackRead<T>> {
  if (isBaseAudiencePackKind(kind)) {
    // L2-6: public shop facts - every role of the number reads the single per-account copy, no mode needed
    const pub = await getDb().get<Row & { items: string }>(
      `SELECT ${META_COLS}, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?`,
      [tenantId, accountId, kind, SITE_PACK_HASH],
    );
    return pub ? { ok: true, pack: toPack(pub), items: parseItems<T>(pub.items) } : { ok: false, code: "pack_missing" };
  }
  if (!isAgentRole(reader.role)) return { ok: false, code: "not_owner_turn" };
  if (!reader.modes.includes(PACK_KIND_MODE[kind])) return { ok: false, code: "mode_not_allowed" };
  const personal = isPersonalPackKind(kind);
  if (personal && !reader.userHash) return { ok: false, code: "not_own_notebook" };
  // BC-15 (D-TAA-7): a principal the site scoped to "person" (CRM lead/agent) reads ONLY their own copy - the sync writes
  // a marker row as soon as the list says so, so a missing/failed pull answers "chưa có dữ liệu", never the shop copy
  if (isPersonScopable(kind) && reader.userHash) {
    const own = await getDb().get<Row & { items: string }>(
      `SELECT ${META_COLS}, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?`,
      [tenantId, accountId, kind, reader.userHash],
    );
    if (own) return own.version === "" ? { ok: false, code: "pack_missing" } : { ok: true, pack: toPack(own), items: parseItems<T>(own.items) };
  }
  const r = await getDb().get<Row & { items: string }>(
    `SELECT ${META_COLS}, items FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? AND user_hash = ?`,
    [tenantId, accountId, kind, personal ? reader.userHash : SITE_PACK_HASH],
  );
  if (!r) {
    if (!personal) return { ok: false, code: "pack_missing" };
    const other = await getDb().get<{ n: number }>("SELECT 1 AS n FROM projection_packs WHERE tenant_id = ? AND account_id = ? AND kind = ? LIMIT 1", [tenantId, accountId, kind]);
    return { ok: false, code: other ? "not_own_notebook" : "pack_missing" };
  }
  return { ok: true, pack: toPack(r), items: parseItems<T>(r.items) };
}

function parseItems<T>(raw: string): T[] {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}
