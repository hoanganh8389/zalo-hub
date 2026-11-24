/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — new file: where the cell learns the TL- codes of what was just saved (the second-brain
// receipt `job_result` with `register_rows` / `summarize`) ⇒ one background read-at-save job per code. The receipt path calls ONE function and never waits.
// [2026-10-24 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — one model call per text document (with session 3f): every queued job settles a promise, so a
// caller can AWAIT one item (extractEntryMetaNow) through the SAME cap + dedupe; an ask for a key in flight joins it, a finished one (24 h) answers from memory.
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { hubMcpConfigured } from "../brain-core/mcp/hub-mcp-client.js";
import { createLogger } from "../shared/logger.js";
import { createEntryMetaQueue, type EntryMetaQueue, type PushOutcome } from "./entry-meta-queue.js";
import { runEntryMetaJob, type EntryMetaJob, type EntryMetaResult, type ExtractDeps } from "./entry-meta-extract.js";

const log = createLogger("entry-meta");

/** `sha256` (PHASE-0.145 S145-B7): the original's bytes hash when the row carries it (journal-entry `original.sha256`) — the queue's dedupe key then */
export type ReceiptItem = { ref: string; title: string; kind: "image" | "document"; sha256?: string };
const SHA256_RE = /^[0-9a-f]{64}$/;
/** a valid lower-case sha256 or undefined. Pure. */
export function sha256Of(v: unknown): string | undefined {
  const s = String(v ?? "").trim().toLowerCase();
  return SHA256_RE.test(s) ? s : undefined;
}
type ReceiptLike = { register_rows?: readonly Record<string, unknown>[] | undefined; /** PHASE-0.145: files AND photos just kept */ read_refs?: readonly Record<string, unknown>[] | undefined; summarize?: readonly { doc_code: string; title: string }[] | undefined };
type Who = { accountId: string; threadId: string };

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i;

/** The saved rows of one receipt (TL- only, de-duplicated, ≤ 20, register rows first). Pure. */
export function entryMetaItemsOf(job: ReceiptLike): ReceiptItem[] {
  const out: ReceiptItem[] = [];
  const seen = new Set<string>();
  const add = (code: unknown, title: unknown, hint: string, sha?: unknown): void => {
    const ref = String(code ?? "").trim().toUpperCase();
    if (!/^TL-\d{1,12}$/.test(ref) || seen.has(ref) || out.length >= 20) return;
    seen.add(ref);
    const t = String(title ?? "").slice(0, 160);
    const sha256 = sha256Of(sha); // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — a receipt row that carries the hash (today's doc-register@1 rows do not) dedupes by bytes
    out.push({ ref, title: t, kind: /ảnh|hình|image|photo/i.test(hint) || IMAGE_EXT.test(t) ? "image" : "document", ...(sha256 ? { sha256 } : {}) });
  };
  for (const r of job.register_rows ?? []) add(r.doc_code, r.file_name || r.title, `${String(r.kind_label ?? "")} ${String(r.file_name ?? "")}`, r.sha256 ?? (r.original as { sha256?: unknown } | undefined)?.sha256);
  for (const r of job.read_refs ?? []) add(r.doc_code, r.file_name || r.title, `${String(r.kind_label ?? "")} ${String(r.file_name ?? "")}`, (r.original as { sha256?: unknown } | undefined)?.sha256 ?? r.sha256); // PHASE-0.145 — photos too
  for (const s of job.summarize ?? []) add(s.doc_code, s.title, "");
  return out;
}

type QueuedJob = EntryMetaJob & { settle?: (r: EntryMetaResult) => void; key?: string; /** PHASE-0.145 S145-B7: the ref key when `key` is the sha key */ alias?: string };
/** [2026-10-26 12:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — a FAILED read (site refused the write, model empty, download failed …) is asked again after this long; before it stayed "duplicate" for 24 h and the row sat "đang đọc" for hours (a skipped one — no text, not configured — still waits 24 h) */
export const FAILED_RETRY_MS = 60 * 60_000;
const RECENT_TTL_MS = 24 * 60 * 60_000;
const RECENT_MAX = 2000;
let queue: EntryMetaQueue<QueuedJob> | null = null;
let deps: ExtractDeps = {};
let configured: () => boolean = hubMcpConfigured;
const inflight = new Map<string, Promise<EntryMetaResult>>();
const recent = new Map<string, { at: number; r: EntryMetaResult }>();

function q(): EntryMetaQueue<QueuedJob> {
  if (!queue)
    queue = createEntryMetaQueue<QueuedJob>(async (job) => {
      let r: EntryMetaResult = { status: "failed", ref: job.ref.toUpperCase(), code: "entry_meta_error" };
      try {
        r = await runEntryMetaJob(job, deps);
      } finally {
        if (r.status === "failed" && job.key) q().retryAfter(job.key, FAILED_RETRY_MS);
        if (r.status === "failed" && job.alias) q().retryAfter(job.alias, FAILED_RETRY_MS); // PHASE-0.145 S145-B7
        job.settle?.(r);
      }
    });
  return queue;
}

/** tests: a fresh queue (+ fake deps); null ⇒ real deps */
export function resetEntryMetaQueueForTest(d: ExtractDeps | null = null, made: EntryMetaQueue<QueuedJob> | null = null, isConfigured: (() => boolean) | null = null): void {
  deps = d ?? {};
  queue = made;
  configured = isConfigured ?? hubMcpConfigured;
  inflight.clear();
  recent.clear();
}
export const entryMetaQueueIdle = (): Promise<void> => q().idle();

/** the JOIN key of a row (inflight / recent / bizcityRecentEntryMeta): always tenant + ref */
const keyOf = (scope: SiteToolScope, ref: string): string => `${scope.keyId}|${ref}`;
/**
 * [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 (doc 90 §2) — the queue's DEDUPE key: the original's sha256 when known (two TL rows with the same bytes are
 * read once), else tenant + ref (as before). Pure.
 */
export function entryMetaDedupeKey(keyId: number, ref: string, sha256?: string): string {
  const sha = sha256Of(sha256);
  return sha ? `${keyId}|sha:${sha}` : `${keyId}|${ref}`;
}

/** push one item; a queued one gets a promise in `inflight`, settled into `recent`. `keySuffix` = a person's "Đọc lại" (its own dedupe key, one per request). */
function enqueue(scope: SiteToolScope, it: ReceiptItem, who: Who, keySuffix = ""): { outcome: PushOutcome; done?: Promise<EntryMetaResult> } {
  const suffix = keySuffix ? `#re:${keySuffix}` : "";
  const refKey = keyOf(scope, it.ref) + suffix;
  const key = entryMetaDedupeKey(scope.keyId, it.ref, it.sha256) + suffix; // PHASE-0.145 S145-B7: sha first, the ref key rides as an alias
  let settle!: (r: EntryMetaResult) => void;
  const done = new Promise<EntryMetaResult>((res) => (settle = res));
  const outcome = q().push(key, `${scope.accountId}|${it.kind}`, { scope: { ...scope, turnId: `em-${it.ref}` }, ref: it.ref, title: it.title, who, settle, key, ...(key !== refKey ? { alias: refKey } : {}) }, key !== refKey ? [refKey] : []);
  if (outcome !== "queued") return { outcome };
  // inflight / recent stay keyed by ref: extractEntryMetaNow (which knows no hash) joins the same job
  inflight.set(refKey, done);
  void done.then((r) => {
    inflight.delete(refKey);
    if (recent.size >= RECENT_MAX) recent.delete(recent.keys().next().value as string);
    recent.set(refKey, { at: Date.now(), r });
  });
  return { outcome, done };
}

/**
 * The receipt hook: one job per saved row, keyed tenant + ref (24 h), capped per number per kind per day. Returns what happened to each (tests / log).
 * `who.threadId` is the 1-1 thread of the person (the summary purpose bills that number). Never waits.
 */
export function bizcityQueueEntryMeta(job: ReceiptLike, scope: SiteToolScope, who: Who): Record<string, PushOutcome> {
  const res: Record<string, PushOutcome> = {};
  if (!configured()) return res; // no MCP to the site ⇒ nothing to write back (tests, a cell without a Hub)
  try {
    for (const it of entryMetaItemsOf(job)) res[it.ref] = enqueue(scope, it, who).outcome;
    if (Object.keys(res).length) log.info({ accountId: scope.accountId, items: res }, "Đọc lúc lưu: xếp hàng");
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Đọc lúc lưu: không xếp hàng được - bỏ qua");
  }
  return res;
}

/**
 * [2026-10-24 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — the re-read sweep's door into the SAME queue (cap + dedupe): a row still `pending` uses the normal key, so a
 * row the receipt already queued is never read twice; `rereadAt` (meta.by.at of a person's "Đọc lại") gives that request its own key. Never waits, never throws.
 */
export function bizcityQueueSweepItem(scope: SiteToolScope, it: ReceiptItem, who: Who, rereadAt = ""): PushOutcome {
  if (!configured()) return "off";
  try {
    return enqueue(scope, it, who, rereadAt.replace(/[^0-9A-Za-z:.-]/g, "").slice(0, 40)).outcome;
  } catch {
    return "off";
  }
}

/**
 * Read ONE saved row now and wait for it (same queue, same daily cap, same 24 h dedupe). A key already in flight (eg queued by the receipt hook) is joined;
 * one finished within 24 h answers its result again. Never throws. done ⇒ about (+ points for a text document); skipped / failed ⇒ code
 * (duplicate · daily_cap · off · mcp_not_configured · invalid_ref, or the code of the job itself). A failed site write still carries what was read.
 */
export async function extractEntryMetaNow(scope: SiteToolScope, item: { ref: string; title: string; kind?: "image" | "document" }, who: Who): Promise<EntryMetaResult> {
  const ref = String(item.ref ?? "").trim().toUpperCase();
  if (!/^TL-\d{1,12}$/.test(ref)) return { status: "skipped", ref, code: "invalid_ref" };
  if (!configured()) return { status: "skipped", ref, code: "mcp_not_configured" };
  const key = keyOf(scope, ref);
  const joined = inflight.get(key);
  if (joined) return joined;
  const seen = recent.get(key);
  if (seen && Date.now() - seen.at < RECENT_TTL_MS) return seen.r;
  try {
    const title = String(item.title ?? "").slice(0, 160);
    const e = enqueue(scope, { ref, title, kind: item.kind ?? (IMAGE_EXT.test(title) ? "image" : "document") }, who);
    if (e.done) return await e.done;
    return { status: "skipped", ref, code: e.outcome === "capped" ? "daily_cap" : e.outcome };
  } catch {
    return { status: "failed", ref, code: "entry_meta_error" };
  }
}

/**
 * [2026-10-25 10:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B17 (doc 30 §3) — what read-at-save understood of one file, from memory (24 h, no site call): the Turn Context
 * `<Facts>` of an attachment come from here. null = not read in this process (restart / older file) ⇒ no Facts, the old lookup_hint stays.
 */
export function bizcityRecentEntryMeta(keyId: number, ref: string): EntryMetaResult | null {
  const hit = recent.get(`${keyId}|${String(ref ?? "").trim().toUpperCase()}`);
  return hit && Date.now() - hit.at < RECENT_TTL_MS ? hit.r : null;
}
