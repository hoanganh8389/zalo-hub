// [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 — products the cell offered to ONE channel customer in the last hours (consult picks), so "đặt 2 hộp" later can name the product
// without asking the (slow) website to search again. Memory only: a restart forgets, the customer is simply asked once more. Key = channelRef + customer uid (4-part identity, never shared).
export type OfferedProduct = { ref: string; title: string };

const TTL_MS = 6 * 3600_000;
const MAX_KEYS = 2000;
const store = new Map<string, { at: number; items: OfferedProduct[] }>();

export const offeredKey = (a: { channelRef?: string; channelCustomerUid?: string } | undefined): string =>
  a?.channelRef && a.channelCustomerUid ? `${a.channelRef}|${a.channelCustomerUid}` : "";

export function bizcityRememberOffered(key: string, items: readonly OfferedProduct[], now = Date.now()): void {
  if (!key || items.length === 0) return;
  if (store.size > MAX_KEYS) for (const [k, v] of store) if (now - v.at > TTL_MS) store.delete(k);
  const prev = (store.get(key)?.items ?? []).filter((p) => !items.some((n) => n.ref === p.ref));
  store.set(key, { at: now, items: [...items, ...prev].slice(0, 10) });
}

export function bizcityOfferedOf(key: string, now = Date.now()): OfferedProduct[] {
  const e = store.get(key);
  return e && now - e.at <= TTL_MS ? e.items : [];
}

/** tests only */
export const bizcityResetOffered = (): void => store.clear();

const plain = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The remembered product a customer's words point to: the only one offered, else the one whose title contains / is contained in the name. null = cannot tell (ask) */
export function bizcityResolveOffered(offered: readonly OfferedProduct[], name: string): OfferedProduct | null {
  if (offered.length === 0) return null;
  const n = plain(name);
  if (n === "") return offered.length === 1 ? offered[0]! : null;
  const hits = offered.filter((p) => {
    const t = plain(p.title);
    return t.includes(n) || n.includes(t) || n.split(" ").filter((w) => w.length > 2).every((w) => t.includes(w));
  });
  return hits.length === 1 ? hits[0]! : offered.length === 1 ? offered[0]! : null;
}
