/**
 * PHASE-0.91 SS-E2 / SP-E1 - short-lived cache for the dashboard tree pages (Sessions, Lịch hẹn). Bench 2026-10-04 at
 * 1000 clients / 200k threads / 50k jobs: the cross-client totals (summary, client list) cost a few hundred ms per call
 * on SQLite. An ops page does not need them to the second; a few seconds of staleness keeps every reload instant.
 * Lists of ONE client / channel are never cached (cheap, and they must reflect an action at once).
 *
 * In-process only (one cell = one process), bounded, never shared between namespaces. `clearTreeCache(ns)` after a
 * dashboard mutation so the person who acted sees the change on the next load.
 */

type Entry = { at: number; value: Promise<unknown> };

const MAX_ENTRIES = 200;
const stores = new Map<string, Map<string, Entry>>();

export async function treeCached<T>(ns: string, key: string, ttlMs: number, load: () => Promise<T>, nowMs = Date.now()): Promise<T> {
  let store = stores.get(ns);
  if (!store) {
    store = new Map();
    stores.set(ns, store);
  }
  const hit = store.get(key);
  if (hit && nowMs - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = load();
  store.set(key, { at: nowMs, value });
  // a failed load is not kept: the next call retries
  value.catch(() => {
    if (store!.get(key)?.value === value) store!.delete(key);
  });
  if (store.size > MAX_ENTRIES) {
    const oldest = [...store.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, store.size - MAX_ENTRIES);
    for (const [k] of oldest) store.delete(k);
  }
  return value;
}

export function clearTreeCache(ns?: string): void {
  if (ns) stores.delete(ns);
  else stores.clear();
}
