// @axis twin-agent-axis@1 pack doc_index
// [2026-10-21 12:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 ACI (doc 96 P-9) — doc-index@3 job rows reach the T0 block.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanPackItems } from "../brain-core/packs/pack-items.js";
import type { DocIndexItem } from "../brain-core/packs/store.js";
import { jobBlock, jobRows, REGISTRY_BLOCK_MAX_CHARS, renderRegistryBlock } from "./doc-registry.js";

/** as the site exporter writes them (BizCity_Journal_Doc_Index_Pack_Exporter::job_item) */
const wire = [
  { row: "meta", contract: "doc-index@3" },
  { row: "job", ref: "JB-31", entry_id: 31, goal: "Hợp đồng «Thuê kho» cho Cty A", status: "reviewing", skill: "", steps: [2, 3], output_refs: ["TL-41", "je-9", "https://x"], updated_at: "2026-10-21T05:00:00Z" },
  { row: "job", ref: "JB-32", entry_id: 32, goal: "Cài hồ sơ «Spa»", status: "done", steps: [1, 1], output_refs: [] },
  { row: "job", ref: "JB-x", status: "running" },
  { row: "job", ref: "JB-33", status: "sleeping" },
  { row: "job", ref: "JB-34", entry_id: 34, goal: "Gọi 0912345678 hỏi giá", status: "running", steps: [0, 0], output_refs: [] },
  { row: "doc", code: "TL-41", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A", doc_date: "2026-10-20", state: "captured" },
];

describe("PHASE-0.126 P-9 job rows in the register block", () => {
  it("the pack cleaner keeps valid job rows, drops malformed ones, keeps only codes as products and masks phones", () => {
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    const jobs = jobRows(items);
    assert.deepEqual(jobs.map((j) => j.ref), ["JB-31", "JB-32", "JB-34"], "bad ref / unknown status are dropped");
    assert.deepEqual(jobs[0]!.output_refs, ["TL-41", "JE-9"], "a URL is never a product code");
    assert.deepEqual(jobs[0]!.steps, [2, 3]);
    assert.doesNotMatch(jobs[2]!.goal, /0912345678/, "phones are masked like document text");
  });

  it("open jobs only, the one named in the question first; a done job is not listed", () => {
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    const b = jobBlock(items, "việc jb 34 sao rồi");
    assert.match(b, /^Việc đang mở \(2\):\n- JB-34 · /);
    assert.match(b, /- JB-31 · Hợp đồng «Thuê kho» cho Cty A · chờ Boss duyệt · 2\/3 bước · sản phẩm TL-41, JE-9/);
    assert.doesNotMatch(b, /JB-32/);
  });

  it("the whole block: documents, then jobs, inside the same character budget; jobs alone still render", () => {
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    const all = renderRegistryBlock(items, "");
    assert.ok(all.length <= REGISTRY_BLOCK_MAX_CHARS, `${all.length}`);
    assert.ok(all.indexOf("Sổ tài liệu") < all.indexOf("Việc đang mở"));
    const onlyJobs = renderRegistryBlock(items.filter((r) => r.row !== "doc"), "");
    assert.match(onlyJobs, /^Việc đang mở/);
    assert.match(onlyJobs, /journal_find với job="JB-…"/);
    assert.equal(renderRegistryBlock(items.filter((r) => r.row === "meta"), ""), "");
  });
});
