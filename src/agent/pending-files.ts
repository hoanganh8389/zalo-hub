/**
 * Files still being built for a chat (PHASE-0.130 W6-23 follow-up, case 14114/14115): the answer-first turn sends its answer, then builds the file
 * from it (a model call, tens of seconds). A message that arrives meanwhile ("ok em") opens a new turn that did not know a file was coming and
 * offered to redo it as chat text. The after-answer job marks the file here; the Turn Context reads it (<PendingFiles>) so the next turn says
 * "file X đang được dựng, sẽ gửi ngay".
 *
 * In memory, keyed by account + thread (a Zalo group uses its thread id like a 1-1 chat). An entry expires by itself after 10 minutes, so a crash
 * between mark and clear never leaves a ghost. Pure apart from the module map; `nowMs` is injectable for tests.
 *
 * [2026-10-24 09:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-23 — new file, asked for by session bizcity-twin-ai-03 (its messages were signed "From bizcity-twin-ai-74"), which then wired it into turn-context.
 */

export type PendingFile = { format: string; startedAt: number; label?: string };
export type PendingFileView = { format: string; since_s: number; label?: string };

export const PENDING_FILE_TTL_MS = 10 * 60 * 1000;
const MAX_PER_THREAD = 5;
const pending = new Map<string, PendingFile[]>();

const keyOf = (accountId: string, threadId: string): string => `${accountId}:${threadId}`;
const cleanFormat = (f: string): string => f.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "file";
const alive = (list: PendingFile[], now: number): PendingFile[] => list.filter((p) => now - p.startedAt < PENDING_FILE_TTL_MS);

/** A file of this chat is being built (one entry per format; a second mark of the same format restarts its clock). */
export function markFilePending(accountId: string, threadId: string, file: PendingFile, nowMs: number = Date.now()): void {
  if (!accountId || !threadId) return;
  const k = keyOf(accountId, threadId);
  const fmt = cleanFormat(file.format);
  const list = alive(pending.get(k) ?? [], nowMs).filter((p) => p.format !== fmt);
  list.push({ format: fmt, startedAt: file.startedAt, ...(file.label ? { label: file.label.slice(0, 80) } : {}) });
  pending.set(k, list.slice(-MAX_PER_THREAD));
}

/** The build finished (sent) OR failed: forget it. No format ⇒ every pending file of the chat. */
export function clearFilePending(accountId: string, threadId: string, format?: string): void {
  const k = keyOf(accountId, threadId);
  if (!pending.has(k)) return;
  if (!format) {
    pending.delete(k);
    return;
  }
  const fmt = cleanFormat(format);
  const list = (pending.get(k) ?? []).filter((p) => p.format !== fmt);
  if (list.length) pending.set(k, list);
  else pending.delete(k);
}

/** Files of this chat still being built, oldest first, with seconds since they started (expired ones are dropped). */
export function pendingFilesOf(accountId: string, threadId: string, nowMs: number = Date.now()): PendingFileView[] {
  const k = keyOf(accountId, threadId);
  const list = alive(pending.get(k) ?? [], nowMs);
  if (list.length) pending.set(k, list);
  else pending.delete(k);
  return list.map((p) => ({ format: p.format, since_s: Math.max(0, Math.round((nowMs - p.startedAt) / 1000)), ...(p.label ? { label: p.label } : {}) }));
}

/** Test seam. */
export function resetPendingFiles(): void {
  pending.clear();
}
