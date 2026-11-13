// @axis twin-agent-axis@1 pack doc_index
// [2026-10-22 01:07 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.126 S126-M3 (doc 05 §4, doc 20 §3) — doc-index@3 reaches the prompt: spine columns, label shelves, the next-tier hint, the route.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanPackItems } from "../brain-core/packs/pack-items.js";
import type { DocIndexItem } from "../brain-core/packs/store.js";
import { docRows, nextTier, nextTierHint, REGISTRY_BLOCK_MAX_CHARS, renderRegistryBlock, ROUTE_TAIL, shelfBlock, shelfRows } from "./doc-registry.js";

/** as the site exporter writes them (BizCity_Journal_Doc_Index_Pack_Exporter::build) */
const wire = [
  { row: "meta", contract: "doc-index@3", principal: "owner", as_of: "2026-10-21T08:00:00Z", rev: "a1b2c3d4" },
  { row: "skill", ref: "KN-9", name: "ledger.reconcile", ver: 3, status: "approved", updated_at: "u" },
  { row: "skill", ref: "KN-x", name: "bad", ver: 1 },
  { row: "sheet", sheet_key: "fin.cash", label: "Thu chi", origin: "builtin", rows: 40, last_date: "2026-10-20" },
  { row: "sheet", sheet_key: "data.s12", label: "Sổ học tiếng Anh", origin: "custom", rows: 0, last_date: "" },
  { row: "sheet", sheet_key: "BAD KEY", label: "x" },
  { row: "notebook", ref: "NB-12", entry_id: 12, nb: 5, title: "Hợp đồng thuê kho", scope: "personal", updated_at: "u" },
  { row: "notebook", ref: "TL-1", title: "not a notebook code" },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê kho Cty A", doc_date: "2026-09-01", state: "captured", summary: "Thuê kho 12 tháng", key: { party: "Cty A", total: "96.000.000" }, level: "L2", nb: 5, layer: "document", tier: "L3", aud: "customer", belongs: { nb: 5, grp: "123456789", contact: 7 }, ver: 2, job_ref: "JB-31" },
  { row: "doc", code: "TL-124", entry_id: 46, kind: "common.document", title: "Biên bản họp", doc_date: "2026-09-02", state: "captured", layer: "document", tier: "L1", aud: "owner", belongs: { nb: 0, grp: "", contact: 0 }, ver: 1 },
  { row: "doc", code: "TL-125", entry_id: 47, kind: "common.document", title: "Báo giá", doc_date: "2026-09-03", state: "captured", tier: "L9", aud: "everyone", ver: -3, job_ref: "https://x" },
];

describe("PHASE-0.126 M2/M3 doc-index@3 in the cell", () => {
  it("the cleaner keeps the spine columns of a doc row and drops anything off-vocabulary", () => {
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    const [a, b, c] = docRows(items);
    assert.deepEqual([a!.layer, a!.tier, a!.aud, a!.ver, a!.grp, a!.contact, a!.job_ref], ["document", "L3", "customer", 2, "123456789", 7, "JB-31"]);
    assert.deepEqual([b!.tier, b!.aud, b!.ver, b!.grp], ["L1", "owner", undefined, undefined], "ver 1 and empty belongs are not carried");
    assert.deepEqual([c!.tier, c!.aud, c!.ver, c!.job_ref], [undefined, undefined, undefined, undefined], "unknown tier / audience / URL never pass");
  });

  it("meta carries rev and principal only in their vocabulary; shelves keep valid rows only", () => {
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    assert.deepEqual(items[0], { row: "meta", contract: "doc-index@3", rev: "a1b2c3d4", principal: "owner" });
    const bad = cleanPackItems("doc_index", [{ row: "meta", contract: "doc-index@3", rev: "ZZZ", principal: "root" }]) as DocIndexItem[];
    assert.deepEqual(bad[0], { row: "meta", contract: "doc-index@3" });
    const s = shelfRows(items);
    assert.deepEqual(s.skills.map((k) => [k.ref, k.name, k.ver]), [["KN-9", "ledger.reconcile", 3]], "KN-x is dropped");
    assert.deepEqual(s.sheets.map((x) => x.sheet_key), ["fin.cash", "data.s12"], "a malformed sheet key is dropped");
    assert.deepEqual(s.notebooks.map((n) => n.ref), ["NB-12"], "TL-1 is not a notebook code");
  });

  it("a v2 pack (no spine columns, no shelves) still renders exactly as before", () => {
    const v2 = cleanPackItems("doc_index", [{ row: "meta", contract: "doc-index@2" }, { row: "doc", code: "TL-1", entry_id: 1, kind: "biz.contract", title: "Hợp đồng", doc_date: "2026-09-01", state: "captured" }]) as DocIndexItem[];
    const b = renderRegistryBlock(v2, "");
    assert.match(b, /^Sổ tài liệu của Boss \(1 mục\)/);
    assert.doesNotMatch(b, /Bộ não có:|Gợi ý tầng kế/);
  });

  it("label shelves: books, notebooks, skills by name + count, never a body; the one named in the question first", () => {
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    const b = shelfBlock(items, "");
    assert.match(b, /^Bộ não có:\n- Sổ: Thu chi \(fin\.cash, 40 dòng\); Sổ học tiếng Anh \(data\.s12\)\n- Notebook: NB-12 Hợp đồng thuê kho\n- Kỹ năng: ledger\.reconcile v3$/);
    assert.match(shelfBlock(items, "sổ học tiếng anh hôm nay")!.split("\n")[1]!, /^- Sổ: Sổ học tiếng Anh \(data\.s12\); Thu chi/, "accent-insensitive match puts the named book first");
    assert.equal(shelfBlock([{ row: "meta", contract: "doc-index@3" }], ""), "");
  });

  it("next tier: only a document that is already embedded (L2) or graphed (L3) offers something deeper; only named documents get the hint", () => {
    const [l3, l1] = docRows(cleanPackItems("doc_index", wire) as DocIndexItem[]);
    assert.equal(nextTier(l3!), "graph");
    assert.equal(nextTier(l1!), null);
    assert.equal(nextTierHint([l1!]), "");
    assert.match(nextTierHint([l3!, l1!]), /^Gợi ý tầng kế: TL-123 đã học nội dung ⇒ .*MỘT câu "Boss muốn em xem chi tiết trong tài liệu không\?"\.$/);
    const items = cleanPackItems("doc_index", wire) as DocIndexItem[];
    assert.match(renderRegistryBlock(items, "hợp đồng thuê kho Cty A"), /Gợi ý tầng kế: TL-123/, "the question names TL-123 ⇒ the hint is there");
    assert.doesNotMatch(renderRegistryBlock(items, "biên bản họp"), /Gợi ý tầng kế/, "an L1 document has nothing deeper");
    assert.doesNotMatch(renderRegistryBlock(items, ""), /Gợi ý tầng kế/, "no question naming a document ⇒ no hint");
  });

  it("the route is in the block and the whole block stays inside the budget with shelves + jobs + documents", () => {
    const items = cleanPackItems("doc_index", [...wire, { row: "job", ref: "JB-31", entry_id: 31, goal: "Hợp đồng thuê kho", status: "running", steps: [1, 3], output_refs: ["TL-123"] }]) as DocIndexItem[];
    const b = renderRegistryBlock(items, "hợp đồng thuê kho Cty A");
    assert.ok(b.length <= REGISTRY_BLOCK_MAX_CHARS, `${b.length}`);
    assert.match(b, /Số tiền, tổng, hạn lấy từ thẻ \/ sổ, không từ đồ thị tri thức/);
    assert.ok(b.indexOf("Sổ tài liệu") < b.indexOf("Bộ não có:") && b.indexOf("Bộ não có:") < b.indexOf("Việc đang mở"), "documents, then shelves, then jobs");
    assert.match(ROUTE_TAIL, /KHÔNG lấy từ đồ thị tri thức/);
  });

  it("shelves alone (no documents) still render, closed by the route", () => {
    const items = cleanPackItems("doc_index", wire.filter((r) => r.row !== "doc")) as DocIndexItem[];
    const b = renderRegistryBlock(items, "");
    assert.match(b, /^Bộ não có:/);
    assert.ok(b.endsWith(ROUTE_TAIL));
  });

  it("a customer never reads the book: the pack store refuses the role (the site filters, the cell adds no audience of its own)", async () => {
    const src = await import("node:fs").then((fs) => fs.readFileSync(new URL("./agent-loop.ts", import.meta.url), "utf8"));
    assert.match(src, /isAgentRole\(axis\.role\)\)\s*\{\s*\n\s*const dr = await readPack<DocIndexItem>\(tenantId, account\.id, "doc_index"/, "the register is read only for agent roles");
  });
});
