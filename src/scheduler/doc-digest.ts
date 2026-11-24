/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B21 (doc 35 §5, Q140-8 = 1) — new file: the end-of-day note to the owner, 20:00 VN, ONLY when book offers are still
// unanswered today. One message: what was read today by type + the waiting cards merged into ONE new card (R-ONE-ASK) — "ok" books them all through the same join as any card
// (agent/intake/book-offer-join.ts). The cell is the only reminder clock (scheduler decision). Idempotent per number per day (outbound claim key). Never throws.
import { DateTime } from "luxon";
import { getDb } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { mergeIntents, offerOptions, type BookIntent } from "../brain-api/book-intent.js";
import { DOC_TYPE_INFO, isDocType } from "../brain-api/doc-meta.js";

const log = createLogger("doc-digest");

export const DOC_DIGEST_HOUR = 20;
export const DOC_DIGEST_TZ = "Asia/Ho_Chi_Minh";
const TICK_MS = 10 * 60_000;

export type DigestRow = { id: number; tenantId: number; accountId: string; threadId: string; subjectRef: string; docType: string | null; bookIntent: Record<string, unknown> | null };

const asIntent = (v: Record<string, unknown> | null): BookIntent | null => (v && v.contract === "book-intent@1" && Array.isArray(v.lines) && typeof v.ref === "string" ? (v as unknown as BookIntent) : null);

/** "14 tệp: 5 hoá đơn · 2 hợp đồng · …" from the counts by type. Pure. */
export function readCountLine(byType: Record<string, number>): string {
  const total = Object.values(byType).reduce((s, n) => s + n, 0);
  const parts = Object.entries(byType)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([t, n]) => `${n} ${(isDocType(t) ? DOC_TYPE_INFO[t].label : "tệp khác").toLowerCase()}`);
  return `📄 Hôm nay em đọc ${total} tệp${parts.length ? `: ${parts.join(" · ")}` : ""}.`;
}

/** the digest text + the ONE merged card, or null when nothing waits. Pure. */
export function bizcityDigestOf(byType: Record<string, number>, waiting: readonly DigestRow[]): { text: string; card: BookIntent } | null {
  const intents = waiting.map((r) => asIntent(r.bookIntent)).filter((x): x is BookIntent => !!x && x.offer);
  if (!intents.length) return null;
  const merged = mergeIntents(intents);
  const card = merged[0]!;
  const rest = merged.length - 1;
  const lines = card.lines.map((l, k) => `   ${k + 1}) ${l.direction === "in" ? "THU" : l.direction === "out" ? "CHI" : "Ghi"} ${String(l.amount).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} đ — ${l.text}${l.src && l.src !== card.ref ? ` (${l.src})` : ""}`);
  const opts = offerOptions(card).map((o) => `${o.n}. ${o.label}`);
  const text = [
    readCountLine(byType),
    `Còn ${intents.length} thẻ chưa ghi sổ:`,
    ...(card.lines.length ? lines : [`   ${card.customer?.full_name ?? card.ref} — hồ sơ khách`]),
    ...opts,
    rest > 0 ? `(Còn ${rest} thẻ khác — Boss xem ở Sổ cái, bộ lọc "Chờ ghi sổ".)` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { text, card };
}

export type DigestDeps = {
  now?: () => Date;
  send?: (tenantId: number, accountId: string, text: string, key: string) => Promise<"sent" | string>;
  waitingAccounts?: (day: string) => Promise<{ tenantId: number; accountId: string }[]>;
  rowsOf?: (accountId: string, sinceIso: string) => Promise<DigestRow[]>;
  byTypeOf?: (accountId: string, day: string) => Promise<Record<string, number>>;
  /** re-arm the merged card on the owner's 1-1 thread (so "ok" joins it) */
  rearm?: (row: DigestRow, card: BookIntent, ownerThread: string, others: readonly DigestRow[]) => Promise<void>;
  ownerThreadOf?: (accountId: string) => Promise<string | null>;
};

const defaultWaitingAccounts = async (day: string): Promise<{ tenantId: number; accountId: string }[]> =>
  (await getDb().all<{ tenant_id: number; account_id: string }>("SELECT DISTINCT tenant_id, account_id FROM cell_doc_reads WHERE day = ? AND book_state IN ('offered', 'expired') AND account_id <> ''", [day])).map((r) => ({ tenantId: Number(r.tenant_id), accountId: String(r.account_id) }));
const defaultRows = async (accountId: string, sinceIso: string): Promise<DigestRow[]> => {
  const { bizcityOffersWaiting } = await import("../documents/doc-read-log.js");
  return (await bizcityOffersWaiting(accountId, sinceIso)).map((r) => ({ id: r.id, tenantId: r.tenantId, accountId: r.accountId, threadId: r.threadId, subjectRef: r.subjectRef, docType: r.docType, bookIntent: r.bookIntent }));
};
const defaultByType = async (accountId: string, day: string): Promise<Record<string, number>> => {
  const rows = await getDb().all<{ doc_type: string | null; n: number }>("SELECT doc_type, COUNT(*) AS n FROM cell_doc_reads WHERE account_id = ? AND day = ? GROUP BY doc_type", [accountId, day]);
  return Object.fromEntries(rows.map((r) => [r.doc_type ?? "other", Number(r.n)]));
};
const defaultOwnerThread = async (accountId: string): Promise<string | null> => {
  const { getAccount } = await import("../config/account-store.js");
  const acc = await getAccount(accountId);
  return (acc?.ownerUserId ?? "").trim() || null;
};
const defaultSend = async (tenantId: number, accountId: string, text: string, key: string): Promise<"sent" | string> => {
  const { sendToOwner } = await import("../composio/composio-report.js");
  return sendToOwner(tenantId, text, key, (a) => a.id === accountId, "doc_digest");
};
const defaultRearm = async (row: DigestRow, card: BookIntent, ownerThread: string, others: readonly DigestRow[]): Promise<void> => {
  const { bizcityUpdateDocRead } = await import("../documents/doc-read-log.js");
  await bizcityUpdateDocRead(row.id, { bookState: "offered", bookIntent: card as unknown as Record<string, unknown>, offeredAt: new Date().toISOString(), threadId: ownerThread });
  for (const o of others) if (o.id !== row.id) await bizcityUpdateDocRead(o.id, { bookReason: `digest:${card.ref}` });
};

/** one pass: at/after 20:00 VN, every number with waiting cards today gets ONE note (claim key per number per day). Returns the numbers that got it. */
export async function bizcityRunDocDigest(d: DigestDeps = {}): Promise<string[]> {
  const now = DateTime.fromJSDate((d.now ?? (() => new Date()))(), { zone: DOC_DIGEST_TZ });
  if (now.hour < DOC_DIGEST_HOUR) return [];
  const day = now.toFormat("yyyy-LL-dd");
  const since = now.startOf("day").toUTC().toISO() ?? "";
  const done: string[] = [];
  try {
    for (const a of await (d.waitingAccounts ?? defaultWaitingAccounts)(day)) {
      try {
        const rows = await (d.rowsOf ?? defaultRows)(a.accountId, since);
        const dg = bizcityDigestOf(await (d.byTypeOf ?? defaultByType)(a.accountId, day), rows);
        if (!dg) continue;
        const r = await (d.send ?? defaultSend)(a.tenantId, a.accountId, dg.text, `doc-digest:${a.accountId}:${day}`);
        if (r !== "sent") {
          log.info({ accountId: a.accountId, reason: r }, "Tin cuối ngày (đọc tài liệu) chưa gửi được");
          continue;
        }
        const owner = await (d.ownerThreadOf ?? defaultOwnerThread)(a.accountId);
        const first = rows.find((x) => asIntent(x.bookIntent)?.ref === dg.card.ref) ?? rows[0]!;
        if (owner) await (d.rearm ?? defaultRearm)(first, dg.card, owner, rows);
        done.push(a.accountId);
      } catch (err) {
        log.warn({ accountId: a.accountId, err: err instanceof Error ? err.message : String(err) }, "Tin cuối ngày lỗi - bỏ qua số này");
      }
    }
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Tin cuối ngày (đọc tài liệu) lỗi");
  }
  return done;
}

let timer: NodeJS.Timeout | null = null;
/** every 10 min; the claim key makes a second pass of the same day a no-op */
export function startDocDigest(d: DigestDeps = {}): void {
  if (timer) return;
  timer = setInterval(() => void bizcityRunDocDigest(d), TICK_MS);
  timer.unref?.();
}
