import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DELIVERY_KIND, deliveryEntry, deliveryJobId, recipientRefs } from "./journal-delivery.js";

// [2026-10-21 10:37 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 W3/W4 (BS-5/BS-7a, doc 90 R120-01/02/05/06) — a sent file = one job + one product row with its recipients
const draft = { id: "od_0123456789abcdef", code: "AB12", tenantId: 7, accountId: "100001", attachment: { relPath: "doc-1--hop-dong.docx", fileName: "hop-dong.docx" } };
const at = "21/10/2026, 10:37";
const results = [
  { threadId: "8888", name: "Chị Trang", status: "sent" as const, at },
  { threadId: "9999", name: "Anh Nam", status: "blocked" as const, reason: "cold_recipient", at },
];

describe("journal delivery (outreach)", () => {
  it("one row under a one-shot job; only the people who really got it are recipients; never a uid", () => {
    const e = deliveryEntry(draft, results, at, ["Bên B: Công ty A", "Tổng: 50.000.000 ₫"])!;
    assert.equal(e.kind, DELIVERY_KIND);
    assert.equal(e.idempotency_key, "job:od-0123456789abcdef", "the same draft never writes twice");
    assert.deepEqual(e.job, { job_id: "job_od0123456789abcdef", role: "output", status: "done", goal: "Gửi hop-dong.docx cho Chị Trang" });
    assert.equal(e.delivered_to.length, 1);
    assert.match(e.delivered_to[0]!, /^h:[0-9a-f]{16}$/);
    assert.ok(!JSON.stringify(e).includes("8888"), "the Zalo uid never leaves the cell");
    assert.match(e.summary, /Chị Trang.*Bên B: Công ty A/);
    assert.ok(!e.summary.includes("Anh Nam"), "a blocked recipient is not 'delivered'");
  });
  it("the same hashing as a Zalo turn of that person (R-CONTACT-ID)", () => {
    assert.deepEqual(recipientRefs(7, "100001", results), recipientRefs(7, "100001", [results[0]!]));
    assert.notDeepEqual(recipientRefs(7, "100001", results), recipientRefs(8, "100001", results), "another tenant ⇒ another ref");
  });
  it("no file, nobody reached, or a malformed draft id ⇒ no row (never half a row)", () => {
    assert.equal(deliveryEntry({ ...draft, attachment: null }, results, at), null);
    assert.equal(deliveryEntry(draft, [results[1]!], at), null);
    assert.equal(deliveryEntry({ ...draft, id: "x1" }, results, at), null);
    assert.equal(deliveryJobId("od_0123456789abcdef"), "job_od0123456789abcdef");
    assert.match(deliveryJobId("od_0123456789abcdef"), /^job_[0-9A-Za-z]{10,40}$/);
  });
});
