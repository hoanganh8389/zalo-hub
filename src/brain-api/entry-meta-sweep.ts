/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 09:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — new file: the re-read sweep. Every 5 minutes (owner 2026-10-25; was 10), per site (tenant), the cell asks the
// journal for saved files whose readable part is `pending` — a person pressed "Đọc lại" (meta.by.op reread), or the read-at-save job was capped / lost in a
// restart — and puts them in the SAME read-at-save queue (cap ENTRY_META_DAILY_MAX, dedupe). Old files never read (`none`, e.g. 22 rows saved before
// 0.133) are read when ENTRY_META_BACKFILL > 0 (rows per sweep, max 20; DEFAULT 20 = on since 2026-10-25, owner: "tự động cho tài liệu cũ" — each row is one model call,
// the daily cap ENTRY_META_DAILY_MAX still bounds it; 0 in Cấu hình = off).
// The site never calls a model: it only marks rows (POST journal/{id}/reextract) and answers journal.find {meta_status}.
import type { AccountConfig } from "../config/account-store.js";
import { evaluate } from "../brain-core/entitlement/store.js";
import { PLAN_CODE_PREFIX } from "./entry-meta-plan.js";
import { khoPrincipalsOf, listKhoAccounts, type KhoAccount } from "./kho-principals.js"; // [2026-12-07 10:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q2 — a tenant with no Zalo number is swept through its web home
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import { createLogger } from "../shared/logger.js";
import { callJournal } from "./call.js";
import { bizcityQueueSweepItem, bizcityRecentEntryMeta, sha256Of, type ReceiptItem } from "./entry-meta-receipt.js";
import { ENTRY_META_CONCURRENCY, entryMetaDailyMax, type PushOutcome } from "./entry-meta-queue.js";
import { JOURNAL_TOOL, type BrainCall } from "./types.js";
import { flushGeneratedSources } from "./generated-source.js";

const log = createLogger("entry-meta-sweep");

// [2026-10-25 04:36 PM Johnny Chu - Chu Hoàng Anh] chủ chốt: 5 phút một lần (was 10)
export const SWEEP_MS = 5 * 60_000;
export const SWEEP_PENDING_LIMIT = 10;

// [2026-10-25] dashboard tuning wired in by index.ts (setEntryMetaBackfillSource ⇒ getTuning); unwired ⇒ process.env
/** owner 2026-10-25: old files are re-read automatically, 20 per sweep */
export const BACKFILL_DEFAULT = 20;
let backfillSource: () => string | undefined = () => process.env.ENTRY_META_BACKFILL;
export function setEntryMetaBackfillSource(fn: () => string | number | undefined): void {
  backfillSource = () => { const v = fn(); return v === undefined ? undefined : String(v); };
}

/** ENTRY_META_BACKFILL: old never-read files per sweep (0 = off, max 20; unset ⇒ the default 20, owner 2026-10-25). */
export function entryMetaBackfillPerSweep(raw: string | undefined = backfillSource()): number {
  if (raw === undefined || raw.trim() === "") return BACKFILL_DEFAULT;
  const n = Number(raw.trim());
  return Number.isInteger(n) && n > 0 ? Math.min(n, 20) : 0;
}

type Row = { ref_code?: unknown; title?: unknown; kind?: unknown; updated_at?: unknown; original?: { mime?: unknown; file_name?: unknown; sha256?: unknown } | null; meta?: { status?: unknown; by?: { op?: unknown; at?: unknown } | null; error?: { code?: unknown } | null } | null };
export type SweepItem = { item: ReceiptItem; rereadAt: string; /** a pending row that already waited past PENDING_RETRY_AFTER_MS: it gets a fresh key (and counts a try) */ retry?: true };
// [2026-10-25 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 (owner's own site: pending_total 16, outcomes {duplicate: 9}, oldest waiting 259 min) — a pending row whose first job ended WITHOUT changing its status (the site refused the write) kept the
// queue's 24 h key, so every sweep saw the same newest 10 rows as "duplicate" and never reached the rest. (1) the pending page is scanned wider and only NEW keys count toward the per-sweep limit; (2) a row still pending after
// PENDING_RETRY_AFTER_MS gets a fresh key per window, at most FAILED_MAX_TRIES times.
export const PENDING_RETRY_AFTER_MS = 30 * 60_000;
export const SWEEP_PENDING_SCAN = 50;

/** The rows of one find page to queue (TL- codes only, ≤ 20): image or document, and the reread stamp of a person's "Đọc lại". Pure. */
export function sweepPlan(rows: readonly Row[], mode: "pending" | "none" | "failed", now = Date.now(), triesOf: (ref: string) => number = () => 0, pendingRetry = false): SweepItem[] {
  const out: SweepItem[] = [];
  for (const r of rows.slice(0, SWEEP_PENDING_SCAN)) {
    const ref = String(r.ref_code ?? "").trim().toUpperCase();
    if (!/^TL-\d{1,12}$/.test(ref)) continue;
    if (mode === "pending" && String(r.meta?.status ?? "") !== "pending") continue;
    // PHASE-0.137 B5: a failed read is tried again only an hour after it failed, at most FAILED_MAX_TRIES times (a scan with no text never becomes readable)
    if (mode === "failed") {
      // the cell stamps by.at on every failed write (errorMeta ⇒ byOf); a row without it falls back to updated_at (the failed write moved it) — web-76 review
      const failedAt = String(r.meta?.by?.at ?? r.updated_at ?? "");
      const at = Date.parse(failedAt);
      // [2026-12-07 10:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q3 — a row the PLAN refused (plan_*: expired, budget, daily limit) is retried every hour without using up its tries: the plan reopens (new day, renewal)
      const planRefused = String(r.meta?.error?.code ?? "").startsWith(PLAN_CODE_PREFIX);
      if (String(r.meta?.status ?? "") !== "failed" || !Number.isFinite(at) || now - at < FAILED_RETRY_AFTER_MS || (!planRefused && triesOf(ref) >= FAILED_MAX_TRIES)) continue;
    }
    const kind = String(r.kind ?? "");
    const mime = String(r.original?.mime ?? "");
    const image = kind === "common.photo" || kind === "media.image.output" || mime.startsWith("image/");
    // the queue dedupes a key for 24 h: a person's reread and a failed retry carry their own stamp, so they are a new key (the same failure is never queued twice)
    let reread = mode === "pending" && String(r.meta?.by?.op ?? "") === "reread" ? String(r.meta?.by?.at ?? "r") : mode === "failed" ? `rt-${String(r.meta?.by?.at ?? r.updated_at ?? "")}` : "";
    let retry = false;
    if (pendingRetry && mode === "pending") {
      const since = Date.parse(String(r.meta?.by?.at ?? r.updated_at ?? ""));
      if (Number.isFinite(since) && now - since >= PENDING_RETRY_AFTER_MS && triesOf(ref) < FAILED_MAX_TRIES) {
        reread = `${reread || "p"}-p${Math.floor(now / PENDING_RETRY_AFTER_MS)}`; // a fresh key per 30-min window
        retry = true;
      }
    }
    // [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — the row's original sha256 (when stored) becomes the queue's dedupe key
    const sha256 = sha256Of(r.original?.sha256);
    out.push({ item: { ref, title: String(r.title ?? r.original?.file_name ?? "").slice(0, 160), kind: image ? "image" : "document", ...(sha256 ? { sha256 } : {}) }, rereadAt: reread, ...(retry ? { retry: true as const } : {}) });
  }
  return out;
}

// [2026-10-25 04:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 old-file re-read (owner: "100% tài liệu cũ không có phương án tự học lại … UI giám sát"): what the sweep SEES and DID, per tenant, in memory
// (no table, R-LEAN-4; a restart forgets it). Read-only status for the dashboard: how many saved files wait (pending) or were never read (none = old files), how many this sweep queued,
// and whether the backfill is on. The site still never calls a model; each queued old file is one model call, so the owner sets the rate (ENTRY_META_BACKFILL, ≤ 20 per sweep).
export type SweepTenantStat = { tenant_id: number; at: string; pending_total: number | null; none_total: number | null; failed_total: number | null; queued: number; outcomes: Record<string, number>; backfill_per_sweep: number; /** old files still allowed today (cap − reserve − used) */ backfill_left_today: number; /** PHASE-0.153: how the Kho is reached (a Zalo number, or the web home of a site without one) */ via?: "number" | "web_home"; /** PHASE-0.153: the plan refused retries / old files this beat (evaluate reason) */ plan_closed?: string; /** [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 — last time the site said "a file entered the Kho" (the sweep ran right after, not 5 min later) */ nudged_at?: string };
const lastStats = new Map<number, SweepTenantStat>();
/**
 * [2026-10-25 04:38 PM Johnny Chu - Chu Hoàng Anh] old files share the read-at-save queue and its daily cap (ENTRY_META_DAILY_MAX per number and kind) with the files people send
 * TODAY. Second brain first (R-JN-28 / owner): the backfill may use the cap MINUS this many, so a new upload is never left unread because old files were being re-read.
 */
export const BACKFILL_RESERVE = 50;
/** PHASE-0.137 B5 — a failed read is retried after this long, at most this many times per file (in memory: a restart gives a file its tries back) */
export const FAILED_RETRY_AFTER_MS = 60 * 60_000;
export const FAILED_MAX_TRIES = 3;
export const SWEEP_FAILED_LIMIT = 10;
const failedTries = new Map<string, number>();
/** old files the backfill may still queue today for one tenant: (daily cap − reserve) − already queued today, never below 0. Pure. */
export function backfillLeft(dailyMax: number, usedToday: number): number {
  return Math.max(0, Math.max(0, dailyMax - BACKFILL_RESERVE) - usedToday);
}
const backfillToday = new Map<string, number>();
/**
 * [2026-10-25 04:40 PM Johnny Chu - Chu Hoàng Anh] the backfill page per tenant: an old file that cannot be read here (voice / video, a missing file, a read still running) stays `none`
 * and would come back first on every page ⇒ the backfill would stall on the same 20 rows. A page that queued NOTHING moves the next sweep one page on; past the end ⇒ back to 0. Pure.
 */
// [2026-10-25 04:47 PM Johnny Chu - Chu Hoàng Anh] web-76 review: the site's offset counts positions in its SQL page, so the next page starts at offset + the LIMIT asked
// (never + the rows kept, which drops non-TL rows); an empty page ⇒ back to the start
export function nextBackfillOffset(offset: number, step: number, pageRows: number, queuedFromPage: number, total: number | null): number {
  if (queuedFromPage > 0 || pageRows === 0) return 0;
  const next = offset + step;
  return total !== null && next >= total ? 0 : next;
}
const backfillOffset = new Map<number, number>();
const queuedToday = new Map<string, number>();
const dayKey = (t: number): string => new Date(t).toISOString().slice(0, 10);
/** sweep status for the dashboard: per tenant, plus the backfill rate and the rows queued today (UTC day). Pure read. */
export function entryMetaSweepStatus(now = Date.now(), perSweep = entryMetaBackfillPerSweep()): { backfill_per_sweep: number; sweep_every_min: number; queued_today: number; tenants: SweepTenantStat[] } {
  return { backfill_per_sweep: perSweep, sweep_every_min: SWEEP_MS / 60_000, queued_today: queuedToday.get(dayKey(now)) ?? 0, tenants: [...lastStats.values()].sort((a, b) => a.tenant_id - b.tenant_id) };
}
// [2026-10-26 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 HOTFIX-SWEEP-LOAD (owner "ok xử lý", site log 26/10: 689 journal.find in ~2 h = 70% of all MCP calls, avg 3.5 s,
// 13% cut at 6 s, ~60 per tenant even for idle tenants) — the sweep was 3 sequential LIKE-scans per tenant every 5 min and kept one PHP worker busy all the time, so a person's
// own turn timed out. Now: (1) `pending` (a person pressed "Đọc lại") stays every 5 min; `failed` + `none` (old files) every 30 min; (2) a beat whose total was 0 waits twice as long;
// (3) a site that did not answer in time is left alone for the next 2 beats. In memory (a restart sweeps everything once).
export const SWEEP_SLOW_MS = 30 * 60_000;
/** a beat may fire a little early (timer drift): a mode is due this much before its exact time */
const SWEEP_SLACK_MS = 30_000;
const modeNextAt = new Map<string, number>();
const tenantPauseUntil = new Map<number, number>();
/** when a mode is due again: its beat (pending 5 min, failed/none 30 min), doubled when the last total was 0. Pure. */
export function sweepNextAt(now: number, slow: boolean, total: number | null): number {
  const beat = slow ? SWEEP_SLOW_MS : SWEEP_MS;
  return now + (total === 0 ? 2 * beat : beat) - SWEEP_SLACK_MS;
}

/** test seam */
export function resetEntryMetaSweepStatus(): void {
  lastStats.clear();
  queuedToday.clear();
  backfillToday.clear();
  backfillOffset.clear();
  failedTries.clear();
  modeNextAt.clear();
  tenantPauseUntil.clear();
  lastNudge.clear();
  slowKickAt.clear();
}

export type SweepDeps = {
  accounts?: () => Promise<readonly (Pick<AccountConfig, "id" | "tenantId" | "ownerUserId" | "ownerAgent"> & { enabled?: boolean })[]>;
  /** [2026-12-07 10:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q3 — is the key's plan open (evaluate)? '' = open, else the reason. Closed ⇒ no failed retries / old files this beat (a person's pending rows still go: the job writes why). An injected `call` (tests) ⇒ open unless given. */
  planClosed?: (tenantId: number) => Promise<string>;
  call?: BrainCall;
  queue?: (scope: SiteToolScope, it: ReceiptItem, who: { accountId: string; threadId: string }, rereadAt: string) => PushOutcome;
  backfill?: () => number;
  dailyMax?: () => number;
  /** test seam: the clock */
  now?: () => number;
};

/** One sweep over every site this cell serves (one owner-agent number per tenant). Returns how many rows were queued. Never throws. */
export async function sweepEntryMeta(deps: SweepDeps = {}): Promise<number> {
  const accounts = (await (deps.accounts ?? listKhoAccounts)().catch(() => [])) as readonly KhoAccount[];
  const queue = deps.queue ?? bizcityQueueSweepItem;
  const planClosed = deps.planClosed ?? (deps.call ? async () => "" : async (t: number) => { const q = await evaluate(t).catch(() => null); return !q || q.ok ? "" : q.reason; });
  const perSweep = (deps.backfill ?? entryMetaBackfillPerSweep)();
  const seenTenant = new Set<number>();
  const clock = deps.now ?? Date.now;
  let queued = 0;
  // PHASE-0.153 S153-Q2 — numbers as before (one per tenant); a tenant with no ready number goes through its web home (site owner's Kho only)
  for (const p of khoPrincipalsOf(accounts)) {
    const acc = { id: p.accountId, tenantId: p.tenantId };
    const hash = p.principalHash;
    if (seenTenant.has(acc.tenantId)) continue;
    seenTenant.add(acc.tenantId);
    const t0 = clock();
    if ((tenantPauseUntil.get(acc.tenantId) ?? 0) > t0) continue; // HOTFIX-SWEEP-LOAD (3): the site was too slow a moment ago
    const pendingDue = t0 >= (modeNextAt.get(`${acc.tenantId}|pending`) ?? 0);
    const slowDue = t0 >= (modeNextAt.get(`${acc.tenantId}|slow`) ?? 0);
    if (!pendingDue && !slowDue) continue;
    const scope: SiteToolScope = { keyId: acc.tenantId, accountId: acc.id, principalHash: hash, turnId: `ems-${acc.tenantId}-${Date.now()}` };
    const who = { accountId: acc.id, threadId: "vault-sweep" };
    const bfKey = `${acc.tenantId}|${dayKey(Date.now())}`;
    const left = backfillLeft((deps.dailyMax ?? entryMetaDailyMax)(), backfillToday.get(bfKey) ?? 0);
    // PHASE-0.153 (doc 23 §10) — the web home never back-reads OLD never-read files on its own (a site that only tried the plugin would pay for it): pending + failed only
    const budget = Math.min(perSweep, left);
    // PHASE-0.153 S153-Q3 — a closed plan (expired key, budget used up) ⇒ no retries / old files this beat (each would only write the same refusal again)
    const closed = slowDue ? await planClosed(acc.tenantId).catch(() => "") : "";
    const failedLimit = closed ? 0 : Math.min(SWEEP_FAILED_LIMIT, budget);
    const bfLimit = closed || p.via === "web_home" ? 0 : budget;
    // a mode that is not due keeps the total it showed last time (the dashboard still reads the backlog)
    const prev = lastStats.get(acc.tenantId);
    const nudged = lastNudge.get(acc.tenantId);
    const stat: SweepTenantStat = { tenant_id: acc.tenantId, at: new Date(t0).toISOString(), pending_total: pendingDue ? null : (prev?.pending_total ?? null), none_total: slowDue ? null : (prev?.none_total ?? null), failed_total: slowDue ? null : (prev?.failed_total ?? null), queued: 0, outcomes: {}, backfill_per_sweep: perSweep, backfill_left_today: left, via: p.via, ...(closed ? { plan_closed: closed } : !slowDue && prev?.plan_closed ? { plan_closed: prev.plan_closed } : {}), ...(nudged ? { nudged_at: new Date(nudged).toISOString() } : {}) };
    lastStats.set(acc.tenantId, stat);
    // order = priority: a person waiting (pending) ⇒ failed retries ⇒ old never-read files; failed + old share the backfill budget (the reserve stays for today's uploads)
    const modes: { mode: "pending" | "none" | "failed"; limit: number }[] = [
      ...(pendingDue ? [{ mode: "pending" as const, limit: SWEEP_PENDING_LIMIT }] : []),
      ...(slowDue && failedLimit > 0 ? [{ mode: "failed" as const, limit: failedLimit }] : []),
      ...(slowDue && bfLimit > 0 ? [{ mode: "none" as const, limit: bfLimit }] : []),
    ];
    let siteSlow = false;
    const slowSeen: (number | null)[] = [];
    // the backlog of old files is counted even while the backfill is off (limit 1: only the total is read), so the dashboard can show what is waiting
    if (slowDue && bfLimit === 0) {
      const c = await callJournal(scope, "find", JOURNAL_TOOL.find, { meta_status: "none", has_file: true, limit: 1 }, { readOnly: true, ...(deps.call ? { call: deps.call } : {}) }).catch(() => null);
      if (c?.ok && typeof c.data.total === "number") stat.none_total = c.data.total;
      if (c && !c.ok && c.code === "journal_unreachable") siteSlow = true;
      slowSeen.push(c?.ok && typeof c.data.total === "number" ? c.data.total : null);
    }
    for (const m of siteSlow ? [] : modes) {
      try {
        // the budget left after the failed retries of this same sweep
        const used = backfillToday.get(bfKey) ?? 0;
        const lim = m.mode === "pending" ? SWEEP_PENDING_SCAN : Math.min(m.limit, backfillLeft((deps.dailyMax ?? entryMetaDailyMax)(), used));
        if (lim <= 0) continue;
        const off = m.mode === "none" ? (backfillOffset.get(acc.tenantId) ?? 0) : 0;
        const r = await callJournal(scope, "find", JOURNAL_TOOL.find, { meta_status: m.mode, has_file: true, limit: lim, ...(off ? { offset: off } : {}) }, { readOnly: true, ...(deps.call ? { call: deps.call } : {}) });
        if (!r.ok) {
          if (r.code === "journal_unreachable") { siteSlow = true; break; } // no more calls to a site that is already late
          continue;
        }
        const tot = typeof r.data.total === "number" ? r.data.total : null;
        if (m.mode === "pending") {
          stat.pending_total = tot;
          modeNextAt.set(`${acc.tenantId}|pending`, sweepNextAt(t0, false, tot));
        } else {
          if (m.mode === "failed") stat.failed_total = tot;
          else stat.none_total = tot;
          slowSeen.push(tot);
        }
        const plan = sweepPlan((Array.isArray(r.data.items) ? r.data.items : []) as Row[], m.mode, Date.now(), (ref) => failedTries.get(`${acc.tenantId}|${ref}`) ?? 0, true);
        const res: Record<string, PushOutcome> = {};
        let modeQueued = 0;
        for (const p of plan) {
          if (m.mode === "pending" && modeQueued >= SWEEP_PENDING_LIMIT) break; // the limit counts NEW work only; duplicates never use it up
          res[p.item.ref] = queue(scope, p.item, who, p.rereadAt);
          stat.outcomes[res[p.item.ref]!] = (stat.outcomes[res[p.item.ref]!] ?? 0) + 1;
          if (res[p.item.ref] === "queued") {
            modeQueued++;
            queued++;
            stat.queued++;
            if (m.mode !== "pending") backfillToday.set(bfKey, (backfillToday.get(bfKey) ?? 0) + 1);
            if (m.mode === "failed" || p.retry) failedTries.set(`${acc.tenantId}|${p.item.ref}`, (failedTries.get(`${acc.tenantId}|${p.item.ref}`) ?? 0) + 1);
            queuedToday.set(dayKey(Date.now()), (queuedToday.get(dayKey(Date.now())) ?? 0) + 1);
          }
        }
        if (m.mode === "none") {
          const fromPage = Object.values(res).filter((o) => o === "queued").length;
          const pageRows = Array.isArray(r.data.items) ? r.data.items.length : 0;
          backfillOffset.set(acc.tenantId, nextBackfillOffset(off, lim, pageRows, fromPage, tot));
        }
        if (plan.length) log.info({ tenantId: acc.tenantId, mode: m.mode, items: res }, "Quét đọc lại: xếp hàng");
      } catch (err) {
        log.warn({ tenantId: acc.tenantId, mode: m.mode, err: err instanceof Error ? err.message : String(err) }, "Quét đọc lại lỗi - bỏ qua");
      }
    }
    if (siteSlow) {
      tenantPauseUntil.set(acc.tenantId, t0 + 2 * SWEEP_MS + SWEEP_SLACK_MS);
      log.info({ tenantId: acc.tenantId }, "Quét đọc lại: website trả lời chậm - nghỉ 2 nhịp");
      continue;
    }
    // the slow beat is spent once it ran (whatever the backfill budget); both totals 0 ⇒ twice as long
    if (slowDue) modeNextAt.set(`${acc.tenantId}|slow`, sweepNextAt(t0, true, slowSeen.length > 0 && slowSeen.every((n) => n === 0) ? 0 : null));
  }
  return queued;
}

// ── PHASE-0.145 S145-B7: batch drain ─────────────────────────────────────────
// [2026-10-27 09:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 (doc 90 §2) — a delivered receipt that carries `batch_ref` registers ITS rows here: every 60 s one pending scan
// per tenant (the site's journal.find has NO batch_ref filter yet ⇒ the scan is intersected with the TL- refs the receipt listed), the batch's pending rows go into the SAME read
// queue (cap + dedupe) up to its concurrency, and it stops when none of them is pending, the daily quota is hit, or after DRAIN_MAX_MS. Then ONE "đọc xong lô" message, once per batch.
// In memory (R-LEAN-4): a restart forgets a drain, the 5-min sweep still reads the rows (only the end message is lost).
export const DRAIN_MS = 60_000;
export const DRAIN_MAX_MS = 30 * 60_000;
const DRAIN_ENDED_TTL_MS = 24 * 60 * 60_000;
export type DrainEnd = "done" | "quota" | "timeout";
type DrainWho = { accountId: string; threadId: string };
type BatchDrain = { batchRef: string; scope: SiteToolScope; who: DrainWho; refs: Map<string, ReceiptItem>; total: number; startedAt: number; nextAt: number; notify: (text: string) => Promise<boolean> };
const drains = new Map<string, BatchDrain>();
const drainsEnded = new Map<string, number>();
let drainTimer: ReturnType<typeof setInterval> | null = null;

export type DrainDeps = {
  call?: BrainCall;
  queue?: (scope: SiteToolScope, it: ReceiptItem, who: DrainWho, rereadAt: string) => PushOutcome;
  /** what read-at-save answered for a ref in this process (failed / skipped are counted in the end message); default: the receipt's 24 h memory */
  resultOf?: (keyId: number, ref: string) => { status: string; about?: string; title?: string; keywords?: string[] } | null;
  now?: () => number;
};
let drainDeps: DrainDeps = {};

/** The one "đọc xong lô" sentence (`rows` = the batch rows the receipt listed). Never "đã học" — it says what was READ, honestly. Pure. */
/**
 * [2026-10-28 01:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ 28/10: "thông báo nội dung các ảnh là gì, từ khoá, tên em đặt") — one line per read file: the name the assistant chose (or
 * the file name), a short description and the keywords. ≤ 10 lines, each description ≤ 140 chars; nothing is invented (a file without a reading has no line). Pure.
 */
export function batchDetailLines(items: readonly { ref: string; kind?: "image" | "document"; title?: string; about?: string; keywords?: readonly string[] }[]): string[] {
  const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  return items
    .filter((i) => (i.about ?? "").trim() !== "" || (i.keywords?.length ?? 0) > 0)
    .slice(0, 10)
    .map((i) => {
      const name = (i.title ?? "").trim();
      const kw = (i.keywords ?? []).slice(0, 10).join(", ");
      // [2026-10-28 02:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 (chủ 28/10: "1. Em đặt tên bức ảnh là · 2. Tóm tắt em hiểu · 3. Từ khoá gợi ý để Boss nhớ, nhờ em gửi lại ảnh") — a PHOTO gets
      // the three numbered parts; a document keeps one short line (its own file name is its name)
      if (i.kind === "image") {
        const about = clip((i.about ?? "").replace(/\s+/g, " ").trim(), 300);
        return [
          `🖼 ${i.ref}`,
          `1. Em đặt tên bức ảnh là: ${name ? `“${clip(name, 60)}”` : "(chưa đặt được tên)"}`,
          `2. Em hiểu ảnh có: ${about || "(chưa tóm tắt được)"}`,
          `3. Từ khoá để Boss nhớ và nhờ em gửi lại ảnh: ${kw || "(chưa có)"}`,
        ].join("\n");
      }
      const about = clip((i.about ?? "").replace(/\s+/g, " ").trim(), 140);
      return `• ${i.ref}${name ? ` “${clip(name, 60)}”` : ""}${about ? `: ${about}` : ""}${kw ? ` — từ khoá: ${kw}` : ""}`;
    });
}

export function batchDrainEndText(end: DrainEnd, batchRef: string, read: number, rows: number, notRead = 0, details: readonly string[] = []): string {
  const n = Math.max(rows, read);
  const failed = notRead > 0 ? ` Còn ${notRead} tệp em chưa đọc được, Boss bấm "Đọc lại" trên Bảng nhanh nếu cần.` : "";
  const more = details.length > 0 ? `\n\n${details.join("\n\n")}` : ""; // PHASE-0.145 — name · description · keywords per file
  if (end === "done") return `📚 Em đã đọc xong lô ${batchRef}: ${read}/${n} tài liệu — giờ Boss hỏi theo nội dung hay từ khoá là em tìm ra.${more}${failed}`;
  if (end === "quota") return `📚 Lô ${batchRef}: em đã đọc ${read}/${n} tài liệu. Hôm nay đã hết lượt đọc, phần còn lại em đọc tiếp vào ngày mai (tệp vẫn lưu an toàn).${more}${failed}`;
  return `📚 Lô ${batchRef}: em đã đọc ${read}/${n} tài liệu; phần còn lại vẫn đang chờ đọc, Boss xem tiến độ trên Bảng nhanh nhé.${more}${failed}`;
}

/**
 * Register (or widen) the drain of one batch. One end message per batch: a batch that already ended within 24 h is not registered again (a re-delivered receipt).
 * `items` = the TL- rows the receipt listed (entryMetaItemsOf). Returns false when nothing was registered.
 */
export function registerBatchDrain(
  input: { batchRef: string; scope: SiteToolScope; who: DrainWho; items: readonly ReceiptItem[]; total?: number; notify: (text: string) => Promise<boolean> },
  deps: DrainDeps | null = null,
): boolean {
  if (deps) drainDeps = deps;
  const now = (drainDeps.now ?? Date.now)();
  const key = `${input.scope.keyId}|${input.batchRef}`;
  const ended = drainsEnded.get(key);
  if (!/^CB-[0-9a-f]{6}$/.test(input.batchRef) || !input.items.length || (ended !== undefined && now - ended < DRAIN_ENDED_TTL_MS)) return false;
  const cur = drains.get(key);
  if (cur) {
    for (const it of input.items) cur.refs.set(it.ref, it);
    cur.total = Math.max(cur.total, input.total ?? 0, cur.refs.size);
    return true;
  }
  drains.set(key, { batchRef: input.batchRef, scope: input.scope, who: input.who, refs: new Map(input.items.map((it) => [it.ref, it])), total: Math.max(input.total ?? 0, input.items.length), startedAt: now, nextAt: now + DRAIN_MS - SWEEP_SLACK_MS, notify: input.notify });
  if (!drainTimer && !deps) {
    drainTimer = setInterval(() => void drainBatches().catch(() => 0), DRAIN_MS);
    drainTimer.unref?.();
  }
  return true;
}

/** One drain beat over every registered batch that is due. Returns how many rows were queued. Never throws. */
export async function drainBatches(deps: DrainDeps = drainDeps): Promise<number> {
  const clock = deps.now ?? Date.now;
  const queue = deps.queue ?? bizcityQueueSweepItem;
  const resultOf = deps.resultOf ?? bizcityRecentEntryMeta;
  const now = clock();
  let queued = 0;
  const byTenant = new Map<number, [string, BatchDrain][]>();
  for (const [k, d] of drains) if (d.nextAt <= now) byTenant.set(d.scope.keyId, [...(byTenant.get(d.scope.keyId) ?? []), [k, d]]);
  for (const list of byTenant.values()) {
    const scope = { ...list[0]![1].scope, turnId: `emd-${list[0]![1].scope.keyId}-${now}` };
    let r: Awaited<ReturnType<typeof callJournal>> | null = null;
    try {
      r = await callJournal(scope, "find", JOURNAL_TOOL.find, { meta_status: "pending", has_file: true, limit: SWEEP_PENDING_SCAN }, { readOnly: true, ...(deps.call ? { call: deps.call } : {}) });
    } catch {
      r = null;
    }
    const rows = r?.ok && Array.isArray(r.data.items) ? (r.data.items as Row[]) : null;
    // [2026-10-27 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 integration — a scan that came back FULL (≥ SWEEP_PENDING_SCAN rows) does not prove a batch row is no
    // longer pending (it may sit past the cap): never conclude "done" from absence then (K7 — no false "đọc xong"); the drain keeps going and ends as "timeout" at worst.
    const scanFull = rows !== null && rows.length >= SWEEP_PENDING_SCAN;
    for (const [key, d] of list) {
      let end: DrainEnd | null = null;
      let pendingLeft = d.refs.size;
      if (rows) {
        const plan = sweepPlan(rows, "pending", now).filter((p) => d.refs.has(p.item.ref));
        pendingLeft = plan.length;
        let fresh = 0;
        for (const p of plan) {
          if (fresh >= ENTRY_META_CONCURRENCY) break; // up to the queue's capacity; duplicates (already queued by the receipt) never use it up
          const o = queue(d.scope, { ...p.item, title: d.refs.get(p.item.ref)?.title || p.item.title }, d.who, p.rereadAt);
          if (o === "capped" || o === "off") {
            end = "quota";
            break;
          }
          if (o === "queued") {
            fresh++;
            queued++;
          }
        }
        if (scanFull) {
          // unknown ⇒ still waiting; failed / skipped are counted once, in notRead below
          pendingLeft = [...d.refs.keys()].filter((ref) => !["done", "failed", "skipped"].includes(resultOf(d.scope.keyId, ref)?.status ?? "")).length;
        }
        if (!end && pendingLeft === 0) end = "done";
      }
      if (!end && now - d.startedAt >= DRAIN_MAX_MS) end = "timeout";
      if (!end) {
        d.nextAt = now + DRAIN_MS - SWEEP_SLACK_MS;
        continue;
      }
      drains.delete(key);
      drainsEnded.set(key, now);
      const notRead = [...d.refs.keys()].filter((ref) => {
        const s = resultOf(d.scope.keyId, ref)?.status;
        return s === "failed" || s === "skipped";
      }).length;
      const read = Math.max(0, d.refs.size - pendingLeft - notRead);
      // [2026-10-28 01:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — the files read OK carry their name · description · keywords into the message
      const details = batchDetailLines([...d.refs.keys()].map((ref) => {
        const kind = d.refs.get(ref)?.kind;
        const r = resultOf(d.scope.keyId, ref);
        return r?.status === "done" ? { ref, ...(kind ? { kind } : {}), title: r.title ?? "", about: r.about ?? "", keywords: r.keywords ?? [] } : { ref };
      }));
      const text = batchDrainEndText(end, d.batchRef, read, d.refs.size, notRead, details);
      const sent = await d.notify(text).catch(() => false);
      log.info({ tenantId: d.scope.keyId, batchRef: d.batchRef, end, rows: d.refs.size, pendingLeft, notRead, sent }, "Xả lô đọc: kết thúc");
    }
  }
  for (const [k, at] of drainsEnded) if (now - at >= DRAIN_ENDED_TTL_MS) drainsEnded.delete(k);
  if (drains.size === 0 && drainTimer) {
    clearInterval(drainTimer);
    drainTimer = null;
  }
  return queued;
}

/** dashboard / tests: the batches being drained */
export function batchDrainStatus(): { batch_ref: string; tenant_id: number; rows: number; total: number; started_at: string }[] {
  return [...drains.values()].map((d) => ({ batch_ref: d.batchRef, tenant_id: d.scope.keyId, rows: d.refs.size, total: d.total, started_at: new Date(d.startedAt).toISOString() }));
}

/** test seam */
export function resetBatchDrainsForTest(): void {
  drains.clear();
  drainsEnded.clear();
  drainDeps = {};
  if (drainTimer) clearInterval(drainTimer);
  drainTimer = null;
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startEntryMetaSweep(deps: SweepDeps = {}): void {
  if (timer) return;
  // [2026-10-25] PHASE-0.134 D134-14 — the same beat (5 min since 2026-10-25) retries the readable copies of assistant-made files whose row was not TL- yet
  // [2026-11-22 03:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-L2 — the same beat picks the link notes a person put in from the Kho dialog (journal.find kind common.link, pending)
  sweepDeps = deps;
  timer = setInterval(() => { void runSweepOnce(); void flushGeneratedSources(deps.call ? { call: deps.call } : {}).catch(() => 0); void import("../link-learn/link-learn-sweep.js").then((m) => m.sweepLinkLearn(deps.call ? { call: deps.call } : {})).catch(() => 0); void import("../link-learn/site-crawl-sweep.js").then((m) => m.sweepSiteCrawl(deps.call ? { call: deps.call } : {})).catch(() => 0); }, SWEEP_MS); // [2026-11-22 07:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — + website jobs (they start their own 60-second beat)
  timer.unref?.();
  // [2026-11-22 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-C2 — a website job waiting when the cell restarts is picked up ~30 s after boot, not 5 minutes later
  const first = setTimeout(() => { void import("../link-learn/site-crawl-sweep.js").then((m) => m.sweepSiteCrawl(deps.call ? { call: deps.call } : {})).catch(() => 0); }, 30_000);
  first.unref?.();
}

export function stopEntryMetaSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (kickTimer) clearTimeout(kickTimer);
  kickTimer = null;
}

// ── PHASE-0.153 S153-Q7: a file entered the Kho ⇒ sweep that tenant now ─────
// [2026-12-07 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q7 (owner 07/12: "nếu đẩy được về zalo-hub thì phải hiện luôn, sao lại chờ 5 phút?") — the site says "a file entered the Kho"
// (PUT /wp/web-home {kho_nudge}): the tenant's pending scan is due at once and ONE sweep runs ~3 s later (several uploads in a row share it). The 5-minute beat stays as the safety net.
// Never two sweeps at a time (the beat and a nudge share one guard). The slow modes (failed retries, plan check) are re-armed at most once a minute per tenant, so a site that
// uploads many files does not make the cell scan its journal over and over. In memory (R-LEAN-4).
export const KICK_DELAY_MS = 3_000;
const SLOW_KICK_MIN_MS = 60_000;
let sweepDeps: SweepDeps = {};
let kickTimer: ReturnType<typeof setTimeout> | null = null;
let sweeping = false;
let sweepAgain = false;
const lastNudge = new Map<number, number>();
const slowKickAt = new Map<number, number>();

async function runSweepOnce(): Promise<void> {
  if (sweeping) {
    sweepAgain = true;
    return;
  }
  sweeping = true;
  try {
    await sweepEntryMeta(sweepDeps);
  } catch {
    // never throws by contract; a bug here must not stop the beat
  } finally {
    sweeping = false;
  }
  if (sweepAgain) {
    sweepAgain = false;
    void runSweepOnce();
  }
}

/** Make the tenant's Kho due now and run one sweep shortly. "not_running" = this process has no sweep (tests / a cell started without it): the nudge is remembered only. */
export function kickEntryMetaTenant(tenantId: number, now = Date.now()): "scheduled" | "not_running" {
  lastNudge.set(tenantId, now);
  modeNextAt.delete(`${tenantId}|pending`);
  tenantPauseUntil.delete(tenantId);
  if (now - (slowKickAt.get(tenantId) ?? 0) >= SLOW_KICK_MIN_MS) {
    slowKickAt.set(tenantId, now);
    modeNextAt.delete(`${tenantId}|slow`);
  }
  if (!timer) return "not_running";
  if (!kickTimer) {
    kickTimer = setTimeout(() => {
      kickTimer = null;
      void runSweepOnce();
    }, KICK_DELAY_MS);
    kickTimer.unref?.();
  }
  return "scheduled";
}

/** What the last sweep saw for one tenant (null = not swept since the cell started). */
export function entryMetaTenantStat(tenantId: number): SweepTenantStat | null {
  return lastStats.get(tenantId) ?? null;
}

/** test seam: is a nudged sweep waiting? */
export function entryMetaKickPending(): boolean {
  return kickTimer !== null;
}
