/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B16 / B31 — the owner's answer to a book offer card: joined, declined by code, labelled.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupTestEnv } from "../../shared/test-env-setup.js";

setupTestEnv();
const { bizcityBookOfferJoin, labelDiff, sourceRefsOf } = await import("./book-offer-join.js");
type BookIntent = import("../../brain-api/book-intent.js").BookIntent;

const INTENT: BookIntent = { contract: "book-intent@1", ref: "TL-123", offer: true, family: "cashbook", lines: [{ date: "2026-10-20", amount: 1_320_000, direction: "out", text: "Tiền điện T10", party: "Cty Điện lực" }], customer: null, deal: null, confidence: 0.86, why: "", uncertain: [], dedupe: null, gate: null };
function rig(intent: BookIntent | null = INTENT) {
  const states: string[] = [];
  const labels: { outcome: string; diff: Record<string, unknown> }[] = [];
  const deps = {
    pending: async () => (intent ? { id: 1, tenantId: 7, subjectRef: intent.ref, bookIntent: intent as unknown as Record<string, unknown> } : null),
    setState: async (_t: number, ref: string, st: string) => void states.push(`${ref}:${st}`),
    label: async (e: { outcome: string; diff: Record<string, unknown> }) => void labels.push(e),
  };
  return { states, labels, deps };
}
const WHO = { accountId: "100001", threadId: "u1", role: "owner" };

test("ok ⇒ one explicit book_record instruction; labelled ok", async () => {
  const r = rig();
  const out = await bizcityBookOfferJoin({ ...WHO, text: "ok" }, r.deps);
  assert.equal(out?.kind, "instruction");
  assert.match((out as { text: string }).text, /book_record với book="cashbook" và entries=\[\{"type":"expense","amount":1320000/);
  assert.match((out as { text: string }).text, /nguồn TL-123/);
  assert.equal(r.labels[0]!.outcome, "ok");
  assert.deepEqual(r.states, []);
});

test("0 / không ⇒ declined by code (no model turn), the file is never offered again; labelled reject", async () => {
  const r = rig();
  const out = await bizcityBookOfferJoin({ ...WHO, text: "không" }, r.deps);
  assert.equal(out?.kind, "declined");
  assert.match((out as { reply: string }).reply, /không ghi TL-123/);
  assert.deepEqual(r.states, ["TL-123:declined"]);
  assert.equal(r.labels[0]!.outcome, "reject");
});

test("'sửa 1tr5' ⇒ edit instruction with the drafted line + the owner's words; labelled edit with the text", async () => {
  const r = rig();
  const out = await bizcityBookOfferJoin({ ...WHO, text: "sửa thành 1tr5" }, r.deps);
  assert.equal(out?.kind, "instruction");
  assert.match((out as { text: string }).text, /muốn SỬA/);
  assert.equal(r.labels[0]!.outcome, "edit");
  assert.deepEqual((r.labels[0]!.diff as Record<string, { after: unknown }>).owner_edit!.after, "sửa thành 1tr5");
});

test("no card / a long or unrelated message / a customer ⇒ null (a normal turn)", async () => {
  assert.equal(await bizcityBookOfferJoin({ ...WHO, text: "ok" }, rig(null).deps), null);
  assert.equal(await bizcityBookOfferJoin({ ...WHO, text: "hôm nay trời đẹp quá em nhỉ" }, rig().deps), null);
  assert.equal(await bizcityBookOfferJoin({ ...WHO, role: "customer", text: "ok" }, rig().deps), null);
  assert.equal(await bizcityBookOfferJoin({ ...WHO, text: "x ".repeat(50) }, rig().deps), null);
});

test("labelDiff: flip / none; sourceRefsOf reads our drafted descriptions", () => {
  assert.deepEqual(labelDiff(INTENT, "book_flip", "2").direction, { before: "out", after: "in" });
  assert.deepEqual(labelDiff(INTENT, "none", "0").amount, { before: 1_320_000, after: null });
  assert.deepEqual(sourceRefsOf([{ description: "Tiền điện · nguồn TL-123" }, { note: "x · nguồn TL-9" }, { description: "không" }]), ["TL-123", "TL-9"]);
});

test("business card ⇒ 'ok' writes crm.lead by CODE (no model tool), the instruction only asks for the receipt line", async () => {
  const card: BookIntent = { ...INTENT, ref: "TL-50", family: null, lines: [], customer: { full_name: "Trần Thị Demo", company: "Cty XYZ", phone: "0912345678" }, deal: null };
  const r = rig(card);
  let written: Record<string, unknown>[] = [];
  const out = await bizcityBookOfferJoin({ ...WHO, text: "1" }, { ...r.deps, today: "2026-10-25", recordCustomer: async (e) => ((written = e), { ok: true as const, codes: ["KH-3"] }) });
  assert.equal(written.length, 1);
  assert.equal(written[0]!.kind, "crm.lead");
  assert.deepEqual(written[0]!.card, { full_name: "Trần Thị Demo", company: "Cty XYZ", phone: "0912345678", source_doc: "TL-50" });
  assert.match((out as { text: string }).text, /ĐÃ được lưu \(mã KH-3\)/);
  assert.doesNotMatch((out as { text: string }).text, /book_record/);
  assert.deepEqual(r.states, ["TL-50:recorded"]);
});

test("contract ⇒ crm.lead + crm.deal by code, then the debt line as the book_record instruction", async () => {
  const c: BookIntent = { ...INTENT, ref: "TL-88", family: "debts", lines: [{ date: "2026-10-20", amount: 114_000_000, direction: "in", text: "HĐ bán hàng", party: "Cty ABC" }], customer: { full_name: "Cty ABC" }, deal: { stage: "contract", amount: 114_000_000 } };
  const r = rig(c);
  let written: Record<string, unknown>[] = [];
  const out = await bizcityBookOfferJoin({ ...WHO, text: "ok" }, { ...r.deps, recordCustomer: async (e) => ((written = e), { ok: true as const, codes: ["KH-4", "KH-5"] }) });
  assert.deepEqual(written.map((e) => e.kind), ["crm.lead", "crm.deal"]);
  assert.deepEqual((written[1]!.card as Record<string, unknown>).source_doc, "TL-88");
  assert.match((out as { text: string }).text, /ĐÃ được lưu[\s\S]*book_record với book="debts"/);
});

test("'ghi sổ TL-123' / 'không ghi TL-123' (Sổ cái buttons) ⇒ the card of THAT file, any age; a booked file ⇒ null", async () => {
  const r = rig();
  const byRef = async (_t: number, ref: string) => (ref === "TL-123" ? { id: 1, tenantId: 7, subjectRef: ref, bookState: "expired", bookIntent: INTENT as unknown as Record<string, unknown> } : null);
  const yes = await bizcityBookOfferJoin({ ...WHO, tenantId: 7, text: "ghi sổ TL-123" }, { ...r.deps, byRef, pending: async () => assert.fail("named ⇒ by ref") });
  assert.equal(yes?.kind, "instruction");
  const no = await bizcityBookOfferJoin({ ...WHO, tenantId: 7, text: "không ghi tl-123" }, { ...r.deps, byRef });
  assert.equal(no?.kind, "declined");
  const booked = await bizcityBookOfferJoin({ ...WHO, tenantId: 7, text: "ghi sổ TL-123" }, { ...r.deps, byRef: async () => ({ id: 1, tenantId: 7, subjectRef: "TL-123", bookState: "recorded", bookIntent: null }) });
  assert.equal(booked, null);
});
