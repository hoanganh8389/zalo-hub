/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B15 / B16 / L3 / B31 (doc 30 §1 "Đường B", D140-7) — new file: after the second-brain receipt, the files that were READ
// and are book-related get ONE offer. A text document: the question rides at the end of its 📝 summary (no two messages in a row); an image (a photo of a bill / receipt /
// business card): its own message "📄 … · Ghi vào sổ không Boss?". The offer is remembered in the cell read log (book_state offered + the book-intent@1 card, 15 min) so the
// owner's next "ok / 1 / 2 / 0" is joined to it (agent-loop), and the site row says "Chờ ghi sổ" (meta.doc.book). Never throws into the delivery.
import type { SiteToolScope } from "../brain-core/mcp/site-tools.js";
import type { EntryMetaResult } from "../brain-api/entry-meta-extract.js";
import { bizcityBookIntent, bookOfferText, mergeIntents, offerOptions, type BookIntent } from "../brain-api/book-intent.js";
import { DOC_TYPE_INFO } from "../brain-api/doc-meta.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("book-offer");

export type OfferCtx = { scope: SiteToolScope; accountId: string; threadId: string; senderRole: "owner" | "staff" | "customer" | "other"; ownerName?: string; today?: string };
export type OfferDeps = {
  intent?: typeof bizcityBookIntent;
  generate?: (prompt: string) => Promise<string>;
  findDuplicate?: (q: { amount: number; from: string; to: string; ref: string }) => Promise<string | null>;
  /** remember the offer (cell read log) — default documents/doc-read-log.ts */
  remember?: (i: BookIntent, ctx: OfferCtx) => Promise<void>;
  /** the site row shows "Chờ ghi sổ" — default journal.meta.set { doc.book } */
  markSite?: (i: BookIntent, ctx: OfferCtx, state: "offered") => Promise<void>;
};

/** the question part only (for the end of a summary message). Pure. */
export function bizcityOfferSuffix(i: BookIntent): string {
  const full = bookOfferText(i, { title: "" });
  const at = full.indexOf("\n\n");
  return at >= 0 ? full.slice(at + 2) : full;
}

const defaultFind = (scope: SiteToolScope) => async (q: { amount: number; from: string; to: string; ref: string }): Promise<string | null> => {
  const { brainApi } = await import("../brain-api/index.js");
  const r = await brainApi.find(scope, { kind_prefix: "fin.", from: q.from, to: q.to, limit: 50 });
  if (!r.ok) return null;
  for (const row of r.items) {
    const card = (row.card && typeof row.card === "object" ? row.card : {}) as Record<string, unknown>;
    const amount = Number(card.amount ?? row.amount ?? NaN);
    const note = `${String(card.description ?? "")} ${String(card.note ?? "")} ${String(row.summary ?? "")}`;
    if ((Number.isFinite(amount) && Math.abs(amount) === q.amount) || note.includes(q.ref)) return String(row.ref_code ?? "") || null;
  }
  return null;
};
const defaultGenerate = (ctx: OfferCtx) => async (prompt: string): Promise<string> => {
  const { generateDocumentReading } = await import("../brain-api/entry-meta-generate.js");
  return generateDocumentReading(prompt, { accountId: ctx.accountId, threadId: ctx.threadId });
};
const defaultRemember = async (i: BookIntent, ctx: OfferCtx): Promise<void> => {
  const { bizcityLatestDocRead, bizcityUpdateDocRead, bizcityLogDocRead } = await import("../documents/doc-read-log.js");
  const refs = [...new Set([i.ref, ...i.lines.map((l) => l.src).filter((x): x is string => !!x)])];
  const offeredAt = new Date().toISOString();
  const row = await bizcityLatestDocRead(ctx.scope.keyId, i.ref);
  const patch = { bookState: "offered" as const, bookFamily: i.family ?? (i.customer ? "customer" : null), bookIntent: i as unknown as Record<string, unknown>, offeredAt, threadId: ctx.threadId, accountId: ctx.accountId };
  if (row) await bizcityUpdateDocRead(row.id, patch);
  else await bizcityLogDocRead({ tenantId: ctx.scope.keyId, subjectRef: i.ref, journalRef: i.ref, media: "text", ...patch });
  // the other files of a merged card: offered too (no card of their own; the first file holds it)
  for (const ref of refs.filter((r) => r !== i.ref)) {
    const other = await bizcityLatestDocRead(ctx.scope.keyId, ref);
    if (other) await bizcityUpdateDocRead(other.id, { bookState: "offered", offeredAt, bookReason: `merged:${i.ref}` });
  }
};
const defaultMarkSite = async (i: BookIntent, ctx: OfferCtx, state: "offered"): Promise<void> => {
  const { metaSet } = await import("../brain-api/meta.js");
  const family = i.family ?? (i.customer ? "customer" : undefined);
  for (const ref of [...new Set([i.ref, ...i.lines.map((l) => l.src).filter((x): x is string => !!x)])]) {
    // doc.book alone: the site merges it into the stored doc (S140-L3); a 1.0 site refuses ⇒ only a log line
    const r = await metaSet(ctx.scope, { ref, meta: { doc: { book: { state, ...(family ? { family } : {}) } } }, source: "cell_auto" });
    if (!r.ok) log.info({ ref, code: r.code }, "Site chưa nhận trạng thái sổ của tệp (entry-meta@1.0?) - bỏ qua");
  }
};

/** one intent per read file (done + doc); merged (R-ONE-ASK). Never throws. */
export async function bizcityIntentsOf(results: readonly EntryMetaResult[], ctx: OfferCtx, d: OfferDeps = {}): Promise<BookIntent[]> {
  const list: BookIntent[] = [];
  for (const r of results) {
    if (r.status !== "done" || !r.doc) continue;
    if (!DOC_TYPE_INFO[r.doc.type]?.targets.length) continue;
    try {
      const i = await (d.intent ?? bizcityBookIntent)({
        ref: r.ref,
        doc: r.doc,
        senderRole: ctx.senderRole,
        generate: d.generate ?? defaultGenerate(ctx),
        findDuplicate: d.findDuplicate ?? defaultFind(ctx.scope),
        ...(ctx.ownerName ? { ownerName: ctx.ownerName } : {}),
        ...(ctx.today ? { today: ctx.today } : {}),
      });
      log.info({ ref: r.ref, offer: i.offer, gate: i.gate, family: i.family, lines: i.lines.length, customer: !!i.customer, dedupe: i.dedupe }, "Quyết định ghi sổ sau khi đọc");
      list.push(i);
    } catch (err) {
      log.warn({ ref: r.ref, err: err instanceof Error ? err.message : String(err) }, "Không quyết định được ghi sổ - bỏ qua");
    }
  }
  return mergeIntents(list);
}

/** after the offer went out: remember it (cell) + "Chờ ghi sổ" on the site row. Never throws. */
export async function bizcityRememberOffer(i: BookIntent, ctx: OfferCtx, d: OfferDeps = {}): Promise<void> {
  await (d.remember ?? defaultRemember)(i, ctx).catch((err: unknown) => log.warn({ ref: i.ref, err: err instanceof Error ? err.message : String(err) }, "Không lưu được thẻ mời ghi sổ"));
  await (d.markSite ?? defaultMarkSite)(i, ctx, "offered").catch(() => undefined);
}

/**
 * Images of the receipt (no 📝 summary message): one "📄 … Ghi vào sổ không Boss?" per (merged) offer. Returns how many cards went out.
 * `results` = what read-at-save answered for each image (extractEntryMetaNow, the same queue — no second model call).
 */
export async function bizcityOfferAfterRead(
  results: readonly EntryMetaResult[],
  ctx: OfferCtx,
  send: (text: string) => Promise<boolean>,
  remember: (text: string) => Promise<void>,
  d: OfferDeps = {},
): Promise<number> {
  let sent = 0;
  for (const i of await bizcityIntentsOf(results, ctx, d)) {
    if (!i.offer || !offerOptions(i).length) continue;
    const r = results.find((x) => x.ref === i.ref);
    const title = r?.doc?.title ?? DOC_TYPE_INFO[r?.doc?.type ?? "other"].label;
    const summary = r?.about ? `• ${r.about.replace(/\s+/g, " ").slice(0, 300)}` : "";
    const folder = r?.doc ? DOC_TYPE_INFO[r.doc.type].folder : "";
    const text = bookOfferText(i, { title: `${title}${r?.doc?.date ? ` · ${r.doc.date.slice(8, 10)}/${r.doc.date.slice(5, 7)}/${r.doc.date.slice(0, 4)}` : ""}`, summary, ...(folder ? { folder } : {}) });
    try {
      if (await send(text)) {
        sent++;
        await remember(text).catch(() => undefined);
        await bizcityRememberOffer(i, ctx, d);
      }
    } catch (err) {
      log.warn({ ref: i.ref, err: err instanceof Error ? err.message : String(err) }, "Gửi thẻ mời ghi sổ lỗi - bỏ qua");
    }
  }
  return sent;
}
