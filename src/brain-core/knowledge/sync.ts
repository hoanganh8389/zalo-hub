import { listAccountsOfTenant } from "../../config/account-store.js";
import { tenantAgentId } from "../../config/agent-store.js";
import { env } from "../../config/env.js";
import { getSnapshot } from "../entitlement/store.js";
import { brainLogger } from "../log.js";
import { fetchChunks, listNotebooks, type NotebookInfo, type NotebookList } from "./hub-knowledge-client.js";
import { invalidateKnowledgeIndex } from "./retrieve.js";
import {
  applyChunkPage,
  deleteNotebook,
  listBindings,
  listBindingTenants,
  listLocalNotebooks,
  markNotebookSynced,
  notebookSince,
  replaceNotebookChunks,
  tenantKnowledgeBytes,
  type KnowledgeChunk,
} from "./store.js";

const log = brainLogger("knowledge-sync");

/**
 * A6.3 (C-4, D-S81-2, S81-R2d) - đồng bộ notebook của Guru về cell. Bundle (`agents[].knowledge`) cho biết Guru nào
 * có notebook; danh sách notebook THẬT do site trả qua Hub là nguồn sự thật (site là owner). Notebook có version khác
 * ⇒ kéo chunk theo `since` (phân trang); trang `full:true` ⇒ thay toàn bộ trong một giao dịch sau khi kéo hết trang;
 * notebook không còn gắn ⇒ xoá; vượt `snapshot.knowledge_max_bytes` ⇒ dừng + cảnh báo. Lỗi mạng ⇒ giữ bản cũ,
 * không xoá gì. Kích hoạt: sau khi áp bundle, mỗi 10 phút, khi nhận `POST /wp/guru/invalidate`.
 */

export const KNOWLEDGE_SYNC_INTERVAL_MS = 10 * 60_000;
/** S81-P1: trần mặc định 20 MB/tenant khi snapshot chưa đặt */
export const DEFAULT_KNOWLEDGE_MAX_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 1_000;

type Deps = { fetch?: typeof fetch };

export type SyncReport = {
  code: "ok" | "disabled" | "busy" | "hub_unreachable" | "partial";
  pulled: number[];
  deleted: number[];
  unchanged: number[];
  errors: { notebook_id: number; code: string }[];
  capped: boolean;
};

const running = new Set<number>();
const lists = new Map<string, NotebookList>();

type Desired = { ref: string; accountId: string; nb: NotebookInfo };

export async function syncTenantKnowledge(keyId: number, deps: Deps = {}): Promise<SyncReport> {
  const report: SyncReport = { code: "ok", pulled: [], deleted: [], unchanged: [], errors: [], capped: false };
  if (!env.CELL_SECRET || keyId <= 0) return { ...report, code: "disabled" };
  if (running.has(keyId)) return { ...report, code: "busy" };
  running.add(keyId);
  try {
    const bindings = await listBindings(keyId);
    const accounts = await listAccountsOfTenant(keyId);
    const desired = new Map<number, Desired>();
    let listFailed = false;
    for (const b of bindings) {
      const acc = accounts.find((a) => a.agentId === tenantAgentId(keyId, b.guruRef));
      if (!acc) continue; // không số nào dùng Guru này ⇒ không có notebook nào phải giữ cho nó
      const cacheKey = `${keyId}|${acc.id}|${b.guruRef}`;
      const prev = lists.get(cacheKey);
      const r = await listNotebooks(keyId, acc.id, b.guruRef, prev?.etag ?? "", deps);
      let list: NotebookList | undefined;
      if (r.ok && r.status === 304) list = prev;
      else if (r.ok && r.status === 200) {
        list = r.body;
        lists.set(cacheKey, r.body);
      } else {
        listFailed = true;
        log.warn({ keyId, ref: b.guruRef, status: r.status, code: !r.ok ? r.code : "" }, "Không lấy được danh sách notebook - giữ bản cũ");
        continue;
      }
      for (const nb of list?.notebooks ?? []) {
        const id = Number(nb.notebook_id);
        if (Number.isInteger(id) && id > 0 && !desired.has(id)) desired.set(id, { ref: b.guruRef, accountId: acc.id, nb });
      }
    }

    const local = await listLocalNotebooks(keyId);
    // Chỉ xoá khi MỌI danh sách đều lấy được - lỗi mạng không bao giờ làm mất tri thức đang dùng
    if (!listFailed) {
      for (const l of local) {
        if (desired.has(l.notebookId)) continue;
        await deleteNotebook(keyId, l.notebookId);
        invalidateKnowledgeIndex(keyId, l.notebookId);
        report.deleted.push(l.notebookId);
      }
    } else {
      report.code = "partial";
    }

    const cap = (await getSnapshot(keyId))?.knowledge_max_bytes ?? DEFAULT_KNOWLEDGE_MAX_BYTES;
    const localById = new Map(local.map((l) => [l.notebookId, l]));
    for (const [id, d] of desired) {
      const have = localById.get(id);
      if (have && have.version === d.nb.version && d.nb.version !== "") {
        report.unchanged.push(id);
        continue;
      }
      const outcome = await pullNotebook(keyId, d, have ? await notebookSince(keyId, id) : "", cap, have?.bytes ?? 0, deps);
      if (outcome === "pulled") report.pulled.push(id);
      else if (outcome === "not_bound") report.deleted.push(id);
      else if (outcome === "capped") {
        report.capped = true;
        log.warn({ keyId, notebookId: id, capBytes: cap }, "Tri thức của tenant vượt trần dung lượng - dừng đồng bộ");
        break;
      } else report.errors.push({ notebook_id: id, code: outcome });
    }
    if (report.errors.length > 0 && report.code === "ok") report.code = "partial";
    if (report.pulled.length + report.deleted.length > 0) {
      log.info({ keyId, pulled: report.pulled, deleted: report.deleted, unchanged: report.unchanged.length }, "Đồng bộ notebook xong");
    }
    return report;
  } catch (err) {
    log.warn({ keyId, err: err instanceof Error ? err.message : String(err) }, "Đồng bộ notebook lỗi - giữ bản cũ");
    return { ...report, code: "hub_unreachable" };
  } finally {
    running.delete(keyId);
  }
}

async function pullNotebook(keyId: number, d: Desired, since: string, cap: number, haveBytes: number, deps: Deps): Promise<"pulled" | "not_bound" | "capped" | string> {
  const id = Number(d.nb.notebook_id);
  const pages: { chunks: KnowledgeChunk[]; deleted: string[]; full: boolean; version: string }[] = [];
  let cursor = "";
  let bytes = 0;
  // Phần của chính notebook này sẽ bị thay/ghi đè - không tính hai lần (ước lượng trên: delta có thể trùng chunk cũ)
  const base = Math.max(0, (await tenantKnowledgeBytes(keyId)) - haveBytes);
  for (let i = 0; i < MAX_PAGES; i++) {
    const r = await fetchChunks(keyId, d.accountId, d.ref, id, since, cursor, deps);
    if (!r.ok) {
      if (r.code === "notebook_not_bound") {
        await deleteNotebook(keyId, id);
        invalidateKnowledgeIndex(keyId, id);
        return "not_bound";
      }
      return r.code;
    }
    if (r.status !== 200) return "unexpected_304";
    const p = r.body;
    pages.push({ chunks: p.chunks, deleted: p.deleted_chunk_ids, full: p.full, version: p.version });
    bytes += p.chunks.reduce((s, c) => s + c.text.length, 0);
    if (base + bytes > cap) return "capped";
    if (!p.next_cursor) break;
    cursor = p.next_cursor;
  }
  // Kéo XONG mọi trang rồi mới ghi: `full` ⇒ thay toàn bộ một giao dịch; không thì áp từng trang delta theo thứ tự
  if (pages.some((p) => p.full) || !since) {
    await replaceNotebookChunks(keyId, id, pages.flatMap((p) => p.chunks));
  } else {
    for (const p of pages) await applyChunkPage(keyId, id, p.chunks, p.deleted);
  }
  const version = pages.at(-1)?.version || d.nb.version;
  await markNotebookSynced(keyId, { notebookId: id, guruRef: d.ref, title: d.nb.title ?? "", version });
  invalidateKnowledgeIndex(keyId, id);
  return "pulled";
}

const pending = new Map<number, ReturnType<typeof setTimeout>>();

/** Xếp lịch đồng bộ (debounce 2 s) - gọi sau apply bundle / invalidate. Không chặn caller, không ném. */
export function scheduleKnowledgeSync(keyId: number, delayMs = 2_000, deps: Deps = {}): void {
  if (keyId <= 0 || !env.CELL_SECRET) return;
  const t = pending.get(keyId);
  if (t) clearTimeout(t);
  const timer = setTimeout(() => {
    pending.delete(keyId);
    void syncTenantKnowledge(keyId, deps).catch(() => {});
  }, delayMs);
  timer.unref?.();
  pending.set(keyId, timer);
}

let interval: ReturnType<typeof setInterval> | undefined;

export async function syncAllTenantsKnowledge(deps: Deps = {}): Promise<Record<number, SyncReport["code"]>> {
  const out: Record<number, SyncReport["code"]> = {};
  for (const keyId of await listBindingTenants()) out[keyId] = (await syncTenantKnowledge(keyId, deps)).code;
  return out;
}

export function startKnowledgeSync(): void {
  if (interval || !env.CELL_SECRET || !env.HUB_BASE_URL) return;
  const run = () => void syncAllTenantsKnowledge().catch((err) => log.warn({ err }, "Đồng bộ notebook định kỳ lỗi"));
  interval = setInterval(run, KNOWLEDGE_SYNC_INTERVAL_MS);
  interval.unref();
  setTimeout(run, 15_000).unref();
}

export function stopKnowledgeSync(): void {
  if (interval) clearInterval(interval);
  interval = undefined;
  for (const t of pending.values()) clearTimeout(t);
  pending.clear();
}

/** Chỉ cho test */
export function resetKnowledgeSyncMemory(): void {
  lists.clear();
  running.clear();
}
