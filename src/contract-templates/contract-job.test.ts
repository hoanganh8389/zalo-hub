// [2026-10-21 11:32 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 R120-06 — the contract flow (compose → fix → send) is ONE job.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CONTRACT_KIND, contractDraftEntry, contractGoal, contractJobId } from "./contract-job.js";
import { deliveryEntry } from "../outreach/journal-delivery.js";
import type { GeneratedMeta } from "./generated-meta.js";

const meta: GeneratedMeta = { template: "HĐ dịch vụ", fileName: "hd-cong-ty-a.docx", at: "2026-10-21T04:32:00Z", party: "Công ty TNHH A", changes: [{ label: "Số HĐ", to: "01-20261021" }, { label: "Tổng", to: "50.000.000" }] };
const shaA = "a".repeat(64);
const shaB = "b".repeat(64);

describe("PHASE-0.126 R120-06 contract job", () => {
  it("same account + template + party ⇒ same job, whatever the file bytes (the owner's fixes stay in one job)", () => {
    const j1 = contractJobId("acc1", meta, shaA);
    assert.match(j1, /^job_ct[0-9a-f]{16}$/);
    assert.equal(contractJobId("acc1", meta, shaB), j1, "a re-compose (new bytes) is the same job");
    assert.equal(contractJobId("acc1", { ...meta, party: "cong ty tnhh  A" }, shaB), j1, "accents / case / spaces do not split the job");
    assert.notEqual(contractJobId("acc1", { ...meta, party: "Công ty B" }, shaA), j1, "another customer = another job");
    assert.notEqual(contractJobId("acc2", meta, shaA), j1, "another Zalo number = another job");
    assert.notEqual(contractJobId("acc1", { ...meta, party: "" }, shaA), contractJobId("acc1", { ...meta, party: "" }, shaB), "no party ⇒ one job per file");
  });

  it("the draft row: biz.contract, one row per file, job reviewing", () => {
    const e = contractDraftEntry("acc1", shaA, meta)!;
    assert.equal(e.kind, CONTRACT_KIND);
    assert.equal(e.idempotency_key, `ct:${shaA.slice(0, 16)}`);
    assert.deepEqual(e.job, { job_id: contractJobId("acc1", meta, shaA), role: "output", status: "reviewing", goal: contractGoal(meta) });
    assert.match(e.summary, /Bên B: Công ty TNHH A/);
    assert.equal(e.card.stage, "draft");
    assert.equal(contractDraftEntry("acc1", "nothex", meta), null);
  });

  it("the send of that contract joins the same job and closes it", () => {
    const draft = { id: "od_0123456789abcdef", code: "GT-7", tenantId: 4560, accountId: "acc1", attachment: { relPath: "x", fileName: "hd-cong-ty-a.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 } };
    const results = [{ name: "Anh Nam", threadId: "123", status: "sent" }] as never;
    const job = { job_id: contractJobId("acc1", meta, shaB), goal: contractGoal(meta) };
    const sent = deliveryEntry(draft as never, results, "21/10/2026 11:32", [], job)!;
    assert.deepEqual(sent.job, { job_id: job.job_id, role: "output", status: "done", goal: job.goal });
    const plain = deliveryEntry(draft as never, results, "21/10/2026 11:32")!;
    assert.equal(plain.job.job_id, "job_od0123456789abcdef", "a plain file keeps its own send job");
    assert.equal(deliveryEntry(draft as never, results, "x", [], { job_id: "job_evil", goal: "x" })!.job.job_id, "job_od0123456789abcdef", "only a contract job id is accepted");
  });
});
