/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — new file: the background queue of read-at-save (doc 81 §8, LANE-BC V3):
// ≤ 3 jobs at once, one job per dedupe key for 24 h, a daily cap per number and per kind
// [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — (the old line said "sha256 when known" but the caller always passed tenant + ref.) Now true: the caller
// (entry-meta-receipt.ts keyOf) passes `tenant|sha:<sha256 of the original>` when the row carries it, else `tenant|ref`, and the ref key as an ALIAS — two TL rows with the same
// bytes are read once, and a ref already queued by its plain key is never queued again under its sha key (or the reverse).
// (ENTRY_META_DAILY_MAX, default 200 images + 200 documents). In memory on purpose (no new table, R-LEAN-4): a restart forgets the keys, and the
// extractor then skips a row whose meta is already `done` (one site read), so a restart costs a read, never a second model call.
import { createLogger } from "../shared/logger.js";

const log = createLogger("entry-meta-queue");

export const ENTRY_META_CONCURRENCY = 3;
export const ENTRY_META_DAILY_DEFAULT = 200;
const DEDUPE_TTL_MS = 24 * 60 * 60_000;
const MAX_KEYS = 20_000;

// [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-Mb — the dashboard tuning is wired in by index.ts (setEntryMetaDailyMaxSource ⇒ getTuning); this module never imports
// config, so the tests that import it (receipt, job-result-delivery …) need no env. Unwired ⇒ process.env as before.
let dailyMaxSource: () => string | undefined = () => process.env.ENTRY_META_DAILY_MAX;
export function setEntryMetaDailyMaxSource(fn: () => string | number | undefined): void {
  dailyMaxSource = () => { const v = fn(); return v === undefined ? undefined : String(v); };
}

/** ENTRY_META_DAILY_MAX (0 = read-at-save off); unset / bad ⇒ 200. Read at each push (dashboard tuning once wired), so a change needs no restart. */
export function entryMetaDailyMax(raw: string | undefined = dailyMaxSource()): number {
  if (raw === undefined || raw.trim() === "") return ENTRY_META_DAILY_DEFAULT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 5000) : ENTRY_META_DAILY_DEFAULT;
}

export type PushOutcome = "queued" | "duplicate" | "capped" | "off";
export type EntryMetaQueue<T> = {
  /** `capKey` = number + kind (eg "zalo:1711…|image"); the day is the local date of `now()`. `aliases` (PHASE-0.145 S145-B7): other keys of the SAME job — any of them seen ⇒ duplicate; all are held 24 h. */
  push(key: string, capKey: string, job: T, aliases?: readonly string[]): PushOutcome;
  /** resolves when nothing runs and nothing waits (tests, graceful stop) */
  idle(): Promise<void>;
  stats(): { running: number; waiting: number; keys: number };
  /** [2026-10-26 12:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — a job that FAILED may be asked again after `ms` (instead of staying "duplicate" for 24 h): the key forgets its 24 h hold and expires in `ms` */
  retryAfter(key: string, ms: number): void;
};

export type QueueOpts = { concurrency?: number; dailyMax?: () => number; now?: () => Date };

export function createEntryMetaQueue<T>(run: (job: T) => Promise<void>, o: QueueOpts = {}): EntryMetaQueue<T> {
  const concurrency = Math.max(1, Math.min(o.concurrency ?? ENTRY_META_CONCURRENCY, 8));
  const dailyMax = o.dailyMax ?? (() => entryMetaDailyMax());
  const now = o.now ?? (() => new Date());
  const seen = new Map<string, number>();
  const counts = new Map<string, number>();
  const waiting: T[] = [];
  let running = 0;
  let waiters: (() => void)[] = [];

  const dayOf = (d: Date): string => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const settle = (): void => {
    if (running === 0 && waiting.length === 0) {
      const w = waiters;
      waiters = [];
      for (const f of w) f();
    }
  };
  const pump = (): void => {
    while (running < concurrency && waiting.length > 0) {
      const job = waiting.shift() as T;
      running++;
      void run(job)
        .catch((err: unknown) => log.warn({ err: err instanceof Error ? err.message : String(err) }, "Đọc lúc lưu lỗi - bỏ qua"))
        .finally(() => {
          running--;
          pump();
          settle();
        });
    }
  };
  const gc = (t: number): void => {
    if (seen.size < MAX_KEYS) return;
    for (const [k, at] of seen) if (t - at > DEDUPE_TTL_MS) seen.delete(k);
    if (seen.size >= MAX_KEYS) seen.clear(); // never unbounded: worst case one extra site read per key
    const today = dayOf(now());
    for (const k of counts.keys()) if (!k.endsWith(`|${today}`)) counts.delete(k);
  };

  return {
    push(key, capKey, job, aliases = []) {
      const max = dailyMax();
      if (max <= 0) return "off";
      const t = now().getTime();
      const keys = [key, ...aliases.filter((a) => a && a !== key)];
      for (const k of keys) {
        const at = seen.get(k);
        if (at !== undefined && t - at < DEDUPE_TTL_MS) return "duplicate";
      }
      const ck = `${capKey}|${dayOf(now())}`;
      const used = counts.get(ck) ?? 0;
      if (used >= max) return "capped";
      gc(t);
      for (const k of keys) seen.set(k, t);
      counts.set(ck, used + 1);
      waiting.push(job);
      pump();
      return "queued";
    },
    idle() {
      if (running === 0 && waiting.length === 0) return Promise.resolve();
      return new Promise<void>((r) => waiters.push(r));
    },
    retryAfter(key, ms) {
      if (seen.has(key)) seen.set(key, now().getTime() - DEDUPE_TTL_MS + Math.max(0, ms));
    },
    stats: () => ({ running, waiting: waiting.length, keys: seen.size }),
  };
}
