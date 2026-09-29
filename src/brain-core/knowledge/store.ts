import { getDb, nowIso, type DbExecutor } from "../../db/index.js";
import { upsertSql } from "../../db/sql.js";

/**
 * A6.1/A6.3 - bản notebook của Guru lưu tại cell (C-4, D-S81-2). MỌI câu truy vấn khoá theo `tenant_id` trước
 * (chunk tenant A không bao giờ ra ở tenant B). Site là owner; cell chỉ thay theo bản kéo về, không sửa ngược.
 */

export type KnowledgeBinding = { guruRef: string; notebookIds: number[]; versions: Record<string, string> };
export type LocalNotebook = { notebookId: number; guruRef: string; title: string; version: string; bytes: number; chunkCount: number; syncedAt: string };
export type KnowledgeChunk = { chunk_id: string; source_id: number; source_title: string; text: string; hash: string; updated_at: string };

// ── bindings (trạng thái mong muốn, từ bundle C-5) ──

export async function setBindings(tenantId: number, bindings: KnowledgeBinding[]): Promise<void> {
  const db = getDb();
  await db.withTx(async (tx) => {
    await tx.run("DELETE FROM knowledge_bindings WHERE tenant_id = ?", [tenantId]);
    for (const b of bindings) {
      await tx.run("INSERT INTO knowledge_bindings (tenant_id, guru_ref, notebook_ids, versions, updated_at) VALUES (?, ?, ?, ?, ?)", [
        tenantId,
        b.guruRef,
        JSON.stringify([...new Set(b.notebookIds)]),
        JSON.stringify(b.versions),
        nowIso(),
      ]);
    }
  });
}

/** Cập nhật binding của MỘT Guru (bundle có agent đó) - không đụng Guru khác của tenant */
export async function setBinding(tenantId: number, b: KnowledgeBinding): Promise<void> {
  const db = getDb();
  if (b.notebookIds.length === 0) {
    await db.run("DELETE FROM knowledge_bindings WHERE tenant_id = ? AND guru_ref = ?", [tenantId, b.guruRef]);
    return;
  }
  await db.run(
    upsertSql(
      {
        table: "knowledge_bindings",
        insert: ["tenant_id", "guru_ref", "notebook_ids", "versions", "updated_at"],
        conflict: ["tenant_id", "guru_ref"],
        update: { notebook_ids: "EXCLUDED.notebook_ids", versions: "EXCLUDED.versions", updated_at: "EXCLUDED.updated_at" },
      },
      db.dialect,
    ),
    [tenantId, b.guruRef, JSON.stringify([...new Set(b.notebookIds)]), JSON.stringify(b.versions), nowIso()],
  );
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function listBindings(tenantId: number): Promise<KnowledgeBinding[]> {
  const rows = await getDb().all<{ guru_ref: string; notebook_ids: string; versions: string }>(
    "SELECT guru_ref, notebook_ids, versions FROM knowledge_bindings WHERE tenant_id = ? ORDER BY guru_ref",
    [tenantId],
  );
  return rows.map((r) => ({
    guruRef: r.guru_ref,
    notebookIds: parseJson<unknown[]>(r.notebook_ids, []).map(Number).filter((n) => Number.isInteger(n) && n > 0),
    versions: parseJson<Record<string, string>>(r.versions, {}),
  }));
}

export async function getBinding(tenantId: number, guruRef: string): Promise<KnowledgeBinding | null> {
  return (await listBindings(tenantId)).find((b) => b.guruRef === guruRef) ?? null;
}

export async function listBindingTenants(): Promise<number[]> {
  const rows = await getDb().all<{ tenant_id: number }>("SELECT DISTINCT tenant_id FROM knowledge_bindings");
  return rows.map((r) => Number(r.tenant_id));
}

// ── notebooks + chunks (bản đã kéo) ──

type NbRow = { notebook_id: number; guru_ref: string; title: string; version: string; bytes: number; chunk_count: number; synced_at: string };

export async function listLocalNotebooks(tenantId: number): Promise<LocalNotebook[]> {
  const rows = await getDb().all<NbRow>(
    "SELECT notebook_id, guru_ref, title, version, bytes, chunk_count, synced_at FROM knowledge_notebooks WHERE tenant_id = ? ORDER BY notebook_id",
    [tenantId],
  );
  return rows.map((r) => ({
    notebookId: Number(r.notebook_id),
    guruRef: r.guru_ref,
    title: r.title,
    version: r.version,
    bytes: Number(r.bytes),
    chunkCount: Number(r.chunk_count),
    syncedAt: r.synced_at,
  }));
}

async function upsertChunkRows(x: DbExecutor, tenantId: number, notebookId: number, chunks: KnowledgeChunk[]): Promise<void> {
  const sql = upsertSql(
    {
      table: "knowledge_chunks",
      insert: ["tenant_id", "notebook_id", "chunk_id", "source_id", "source_title", "text", "hash", "updated_at"],
      conflict: ["tenant_id", "chunk_id"],
      update: {
        notebook_id: "EXCLUDED.notebook_id",
        source_id: "EXCLUDED.source_id",
        source_title: "EXCLUDED.source_title",
        text: "EXCLUDED.text",
        hash: "EXCLUDED.hash",
        updated_at: "EXCLUDED.updated_at",
      },
    },
    x.dialect,
  );
  for (const c of chunks) {
    await x.run(sql, [tenantId, notebookId, c.chunk_id, Number(c.source_id) || 0, c.source_title.slice(0, 255), c.text.slice(0, 4000), c.hash.slice(0, 80), c.updated_at]);
  }
}

/** Trang delta: upsert chunk + xoá `deleted_chunk_ids` (chỉ trong đúng notebook của đúng tenant) */
export async function applyChunkPage(tenantId: number, notebookId: number, chunks: KnowledgeChunk[], deletedIds: string[]): Promise<void> {
  await getDb().withTx(async (tx) => {
    await upsertChunkRows(tx, tenantId, notebookId, chunks);
    for (const id of deletedIds) {
      await tx.run("DELETE FROM knowledge_chunks WHERE tenant_id = ? AND notebook_id = ? AND chunk_id = ?", [tenantId, notebookId, id]);
    }
  });
}

/** `full:true` - thay TOÀN BỘ chunk của notebook trong một giao dịch (không để trống giữa chừng) */
export async function replaceNotebookChunks(tenantId: number, notebookId: number, chunks: KnowledgeChunk[]): Promise<void> {
  await getDb().withTx(async (tx) => {
    await tx.run("DELETE FROM knowledge_chunks WHERE tenant_id = ? AND notebook_id = ?", [tenantId, notebookId]);
    await upsertChunkRows(tx, tenantId, notebookId, chunks);
  });
}

/** Ghi metadata SAU khi kéo xong (bytes/chunk_count đếm lại từ bảng chunk) */
export async function markNotebookSynced(tenantId: number, nb: { notebookId: number; guruRef: string; title: string; version: string }): Promise<LocalNotebook> {
  const db = getDb();
  const agg = await db.get<{ n: number; bytes: number | null }>(
    "SELECT COUNT(*) AS n, SUM(LENGTH(text)) AS bytes FROM knowledge_chunks WHERE tenant_id = ? AND notebook_id = ?",
    [tenantId, nb.notebookId],
  );
  const row = {
    notebookId: nb.notebookId,
    guruRef: nb.guruRef,
    title: nb.title.slice(0, 255),
    version: nb.version.slice(0, 64),
    bytes: Number(agg?.bytes ?? 0),
    chunkCount: Number(agg?.n ?? 0),
    syncedAt: nowIso(),
  };
  await db.run(
    upsertSql(
      {
        table: "knowledge_notebooks",
        insert: ["tenant_id", "guru_ref", "notebook_id", "title", "version", "bytes", "chunk_count", "synced_at"],
        conflict: ["tenant_id", "notebook_id"],
        update: {
          guru_ref: "EXCLUDED.guru_ref",
          title: "EXCLUDED.title",
          version: "EXCLUDED.version",
          bytes: "EXCLUDED.bytes",
          chunk_count: "EXCLUDED.chunk_count",
          synced_at: "EXCLUDED.synced_at",
        },
      },
      db.dialect,
    ),
    [tenantId, row.guruRef, row.notebookId, row.title, row.version, row.bytes, row.chunkCount, row.syncedAt],
  );
  return row;
}

export async function deleteNotebook(tenantId: number, notebookId: number): Promise<void> {
  await getDb().withTx(async (tx) => {
    await tx.run("DELETE FROM knowledge_chunks WHERE tenant_id = ? AND notebook_id = ?", [tenantId, notebookId]);
    await tx.run("DELETE FROM knowledge_notebooks WHERE tenant_id = ? AND notebook_id = ?", [tenantId, notebookId]);
  });
}

/** Tenant bị xoá (A6.6): xoá sạch binding + notebook + chunk. Trả số chunk đã xoá. */
export async function deleteTenantKnowledge(tenantId: number, x: DbExecutor = getDb()): Promise<number> {
  const r = await x.run("DELETE FROM knowledge_chunks WHERE tenant_id = ?", [tenantId]);
  await x.run("DELETE FROM knowledge_notebooks WHERE tenant_id = ?", [tenantId]);
  await x.run("DELETE FROM knowledge_bindings WHERE tenant_id = ?", [tenantId]);
  return r.changes;
}

export async function tenantKnowledgeBytes(tenantId: number): Promise<number> {
  const row = await getDb().get<{ bytes: number | null }>("SELECT SUM(LENGTH(text)) AS bytes FROM knowledge_chunks WHERE tenant_id = ?", [tenantId]);
  return Number(row?.bytes ?? 0);
}

/** `since` cho lần kéo delta kế tiếp = mốc `updated_at` (giờ của site) lớn nhất đã có; rỗng = kéo toàn bộ */
export async function notebookSince(tenantId: number, notebookId: number): Promise<string> {
  const row = await getDb().get<{ m: string | null }>(
    "SELECT MAX(updated_at) AS m FROM knowledge_chunks WHERE tenant_id = ? AND notebook_id = ?",
    [tenantId, notebookId],
  );
  return row?.m ?? "";
}

export async function loadNotebookChunks(tenantId: number, notebookId: number): Promise<KnowledgeChunk[]> {
  const rows = await getDb().all<KnowledgeChunk>(
    "SELECT chunk_id, source_id, source_title, text, hash, updated_at FROM knowledge_chunks WHERE tenant_id = ? AND notebook_id = ? ORDER BY chunk_id",
    [tenantId, notebookId],
  );
  return rows.map((r) => ({ ...r, source_id: Number(r.source_id) }));
}
