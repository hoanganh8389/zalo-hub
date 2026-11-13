/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B16 / B31 (doc 30 §1 steps 4–5, R-ONE-ASK, R-DATA-READY DR-2) — new file: the owner's answer to a book offer card.
// The card was sent by the delivery (not by a chat turn), so the generic open_ask of agent_turns cannot see it: the offer lives in the cell read log (book_state offered, 15 min).
// The next owner / staff message of the same number · thread:
//   "ok / 1 / 2" ⇒ the turn text becomes ONE explicit instruction (entries already drafted ⇒ book_record — the same tool and the same unbacked-claim guard as "ghi sổ hôm nay")
//   "Sửa: 1tr5" (option edit / free short answer) ⇒ the instruction carries the drafted lines + the owner's correction
//   "0 / không"  ⇒ declined by CODE (no model turn needed): the file is never offered again; a short reply line is returned
//   anything else (long, unrelated) ⇒ null: a normal message (the card stays until it expires)
// Every answer leaves one label event (ok / edit / reject): the machine's proposal vs the person's choice — structured fields only.
import { bookAnswerInstruction, bookOfferAnswer, bookRecordCalls, type BookIntent } from "../../brain-api/book-intent.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("book-offer-join");

/** a short message (≤ 40 words) is an answer candidate; longer ⇒ a new request (as open-ask.ts) */
const MAX_WORDS = 40;

/**
 * [2026-10-25 10:26 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B28 / B30 (doc 30 §2 "Hồ sơ khách", doc 50 §2) — the customer part is written by CODE (no model, no new tool):
 * crm.lead (who) + crm.deal (the quote / order / contract tied to them). Shapes = the site's journal kinds 1.7.0 (crm.lead card widened, crm.deal new). The deal key of the
 * episode is the source file (card.source_doc = TL-…); the money rows drafted from the same file carry "nguồn TL-…", so contract ⇔ debt ⇔ payments link through it. Pure.
 */
export function customerEntries(i: BookIntent, today: string): Record<string, unknown>[] {
  if (!i.customer) return [];
  const c = i.customer;
  const out: Record<string, unknown>[] = [
    {
      kind: "crm.lead",
      idempotency_key: `crm:${i.ref}:lead`,
      title: `Khách — ${c.full_name}`.slice(0, 200),
      doc_date: today,
      card: { full_name: c.full_name, ...(c.company ? { company: c.company } : {}), ...(c.phone ? { phone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), ...(c.note ? { note: c.note } : {}), source_doc: i.ref },
    },
  ];
  if (i.deal) {
    const stage = { quote: "Báo giá", order: "Đơn hàng", contract: "Hợp đồng" }[i.deal.stage];
    out.push({ kind: "crm.deal", idempotency_key: `crm:${i.ref}:deal`, title: `${stage} — ${c.company ?? c.full_name}`.slice(0, 200), doc_date: today, card: { stage: i.deal.stage, amount: i.deal.amount, currency: "VND", party: c.company ?? c.full_name, source_doc: i.ref } });
  }
  return out;
}

export type JoinDeps = {
  /** "ghi sổ TL-123": the latest read-log row of that file (any age) */
  byRef?: (tenantId: number, ref: string) => Promise<{ id: number; tenantId: number; subjectRef: string; bookState: string; bookIntent: Record<string, unknown> | null } | null>;
  /** write crm.lead / crm.deal rows (agent-loop builds it from the turn's site scope: brainApi.record); absent ⇒ the customer part is left to the model instruction */
  recordCustomer?: (entries: Record<string, unknown>[]) => Promise<{ ok: true; codes: string[] } | { ok: false; message: string }>;
  today?: string;
  pending?: (accountId: string, threadId: string) => Promise<{ id: number; tenantId: number; subjectRef: string; bookIntent: Record<string, unknown> | null } | null>;
  setState?: (tenantId: number, subjectRef: string, state: "declined" | "recorded" | "offered", extra?: { family?: string; refs?: string[]; reason?: string }) => Promise<void>;
  label?: (e: { tenantId: number; accountId: string; subjectRef: string; contract: string; outcome: "ok" | "edit" | "reject" | "expire"; diff: Record<string, { before: unknown; after: unknown }>; actorRole: "owner" | "staff"; model: string; promptVersion: string }) => Promise<void>;
};

export type JoinResult =
  | { kind: "instruction"; text: string; ref: string; option: number }
  | { kind: "declined"; reply: string; ref: string }
  | null;

const asIntent = (v: Record<string, unknown> | null): BookIntent | null =>
  v && v.contract === "book-intent@1" && typeof v.ref === "string" && Array.isArray(v.lines) ? (v as unknown as BookIntent) : null;

/** what the machine proposed vs what the person chose, field by field (DR-2: no free text beyond 300 chars). Pure. */
export function labelDiff(i: BookIntent, act: string, ownerText: string): Record<string, { before: unknown; after: unknown }> {
  const first = i.lines[0];
  const diff: Record<string, { before: unknown; after: unknown }> = { choice: { before: "1", after: act } };
  if (first) {
    const chosenDir = act === "book_flip" ? (first.direction === "in" ? "out" : "in") : first.direction === "unknown" ? "out" : first.direction;
    diff.direction = { before: first.direction, after: act === "none" ? null : chosenDir };
    diff.amount = { before: i.lines.reduce((s, l) => s + l.amount, 0), after: act === "none" ? null : act === "edit" ? null : i.lines.reduce((s, l) => s + l.amount, 0) };
    diff.family = { before: i.family, after: act === "none" ? null : i.family };
  }
  if (act === "edit") diff.owner_edit = { before: null, after: ownerText.slice(0, 300) };
  return diff;
}

/**
 * The join. `role` = the speaker of THIS message (owner / staff only — a customer's "ok" never books the owner's money).
 * Never throws (any store error ⇒ null = a normal message).
 */
export async function bizcityBookOfferJoin(a: { accountId: string; threadId: string; text: string; role: string; tenantId?: number }, d: JoinDeps = {}): Promise<JoinResult> {
  if (a.role !== "owner" && a.role !== "staff") return null;
  const text = String(a.text ?? "").trim();
  if (!text || text.split(/\s+/).length > MAX_WORDS) return null;
  try {
    // [2026-10-25 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-U2 — "ghi sổ TL-123" / "không ghi TL-123" (the Sổ cái buttons prefill them in TwinChat; the owner can type them in Zalo):
    // the card of THAT file, even after its 15 minutes (the person typed the code — like book_void). Plain "ok / 0" still answers the newest open card only.
    const named = /^(ghi sổ|ghi so|ghi|không ghi|khong ghi)\s+(TL-\d{1,12})\s*$/i.exec(text);
    let row: Awaited<ReturnType<NonNullable<JoinDeps["pending"]>>> = null;
    if (named && a.tenantId) {
      const byRef = d.byRef ?? (async (t: number, ref: string) => (await import("../../documents/doc-read-log.js")).bizcityLatestDocRead(t, ref));
      const r = await byRef(a.tenantId, named[2]!.toUpperCase());
      row = r && (r.bookState === "offered" || r.bookState === "expired") ? r : null;
    } else {
      const pending = d.pending ?? (async (acc: string, th: string) => (await import("../../documents/doc-read-log.js")).bizcityPendingBookOffer(acc, th));
      row = await pending(a.accountId, a.threadId);
    }
    const intent = asIntent(row?.bookIntent ?? null);
    if (!row || !intent) return null;
    const opt = named ? (/^(không|khong)/i.test(named[1]!) ? bookOfferAnswer("0", intent) : bookOfferAnswer("1", intent)) : bookOfferAnswer(text, intent);
    // a short message that is not an option: only "sửa …"-like corrections are taken as edits; anything else is a new message
    const edit = !opt && /^(sửa|sua|đổi|doi|không phải|khong phai|nhầm|nham)\b/i.test(text) ? { n: -1, label: "Sửa", act: "edit" as const } : null;
    const chosen = opt ?? edit;
    if (!chosen) return null;
    const setState = d.setState ?? (async (t: number, s: string, st: "declined" | "recorded" | "offered", ex?: { family?: string; refs?: string[]; reason?: string }) => (await import("../../documents/doc-read-log.js")).bizcitySetBookState(t, s, st, ex));
    const label = d.label ?? (async (e: Parameters<NonNullable<JoinDeps["label"]>>[0]) => (await import("../../documents/label-events.js")).bizcityRecordLabelEvent(e));
    const promptVersion = typeof (row.bookIntent as Record<string, unknown>)?.prompt_version === "string" ? String((row.bookIntent as Record<string, unknown>).prompt_version) : "";
    await label({ tenantId: row.tenantId, accountId: a.accountId, subjectRef: intent.ref, contract: "book-intent@1", outcome: chosen.act === "none" ? "reject" : chosen.act === "edit" ? "edit" : "ok", diff: labelDiff(intent, chosen.act, text), actorRole: a.role, model: "", promptVersion }).catch(() => undefined);
    if (chosen.act === "none") {
      await setState(row.tenantId, intent.ref, "declined", { reason: "owner_declined" }).catch(() => undefined);
      log.info({ ref: intent.ref }, "Chủ chọn không ghi sổ - không hỏi lại tệp này");
      return { kind: "declined", ref: intent.ref, reply: `Dạ, em không ghi ${intent.ref} vào sổ. Khi nào cần, Boss nhắn "ghi sổ ${intent.ref}" là em ghi.` };
    }
    // the customer part by code (crm.lead / crm.deal); the money part stays one book_record instruction
    let customerNote = "";
    let forModel: BookIntent = intent;
    if ((chosen.act === "both" || chosen.act === "customer") && intent.customer && d.recordCustomer) {
      const w = await d.recordCustomer(customerEntries(intent, d.today ?? new Date().toISOString().slice(0, 10))).catch((err: unknown) => ({ ok: false as const, message: err instanceof Error ? err.message : String(err) }));
      customerNote = w.ok ? `Hồ sơ khách ${intent.customer.full_name} ĐÃ được lưu (mã ${w.codes.join(", ") || "đã có"}).` : `Lưu hồ sơ khách ${intent.customer.full_name} CHƯA được (${w.message.slice(0, 120)}) — nói thật với Boss.`;
      forModel = { ...intent, customer: null };
      if (chosen.act === "customer") {
        await setState(row.tenantId, intent.ref, w.ok ? "recorded" : "offered", w.ok ? { family: "customer", refs: w.ok ? w.codes : [] } : undefined).catch(() => undefined);
        return { kind: "instruction", text: `${customerNote} Báo Boss MỘT câu biên nhận kèm nguyên văn mã; không gọi thêm công cụ nào.`, ref: intent.ref, option: chosen.n };
      }
    }
    const instruction = bookAnswerInstruction(forModel, { ...chosen, act: chosen.act === "both" && customerNote ? "book" : chosen.act }, text);
    if (!instruction) return customerNote ? { kind: "instruction", text: customerNote, ref: intent.ref, option: chosen.n } : null;
    if (customerNote) return { kind: "instruction", text: `${customerNote} ${instruction}`, ref: intent.ref, option: chosen.n };
    log.info({ ref: intent.ref, option: chosen.n, act: chosen.act, calls: bookRecordCalls(intent, chosen.act).length }, "Chủ trả lời thẻ mời ghi sổ - ghép thành một lệnh");
    return { kind: "instruction", text: instruction, ref: intent.ref, option: chosen.n };
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không ghép được câu trả lời thẻ mời ghi sổ - coi như tin mới");
    return null;
  }
}

/** the source files named in book_record entries we drafted ("… · nguồn TL-123"). Pure. */
export function sourceRefsOf(entries: readonly Record<string, unknown>[]): string[] {
  const out = new Set<string>();
  for (const e of entries) for (const k of ["description", "note"]) for (const m of String(e[k] ?? "").matchAll(/nguồn (TL-\d{1,12})/g)) out.add(m[1]!);
  return [...out];
}
