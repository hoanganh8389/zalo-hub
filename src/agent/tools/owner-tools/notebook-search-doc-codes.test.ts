// [2026-10-18 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-3 (S121-A3, I-2) — notebook_search inside 1-3 documents of the register
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { DocIndexItem } from "../../../brain-core/packs/store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const { DOC_CODES_MAX, docScopeOf, normalizeRegistryCode } = await import("./notebook-search-tool.js");

const ITEMS: DocIndexItem[] = [
  { row: "meta", contract: "doc-index@2" },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê nhà", doc_date: "2026-03-01", state: "verified", nb: 7 },
  { row: "doc", code: "JE-47", entry_id: 47, kind: "common.note", title: "Ghi chú", doc_date: "2026-10-10", state: "captured" },
];

describe("notebook_search doc_codes (A1-3)", () => {
  it("normalizes the ways an owner writes a code", () => {
    assert.equal(normalizeRegistryCode("tl 123"), "TL-123");
    assert.equal(normalizeRegistryCode("TL123"), "TL-123");
    assert.equal(normalizeRegistryCode(" je-47 "), "JE-47");
    assert.equal(normalizeRegistryCode("hợp đồng"), "");
    assert.equal(normalizeRegistryCode("TL-1; DROP"), "");
  });

  it("resolves only codes in the person's register — entry ids + notebooks for the site, unknown codes never sent", () => {
    const s = docScopeOf(["tl 123", "JE-47", "TL-999", "TL-123"], ITEMS);
    assert.deepEqual(s.codes, ["TL-123", "JE-47"]);
    assert.deepEqual(s.entryIds, [45, 47]);
    assert.deepEqual(s.notebookIds, [7]);
    assert.deepEqual(s.unknown, ["TL-999"]);
    assert.deepEqual(docScopeOf(["TL-999"], ITEMS).entryIds, []);
    assert.equal(docScopeOf(["TL-123", "JE-47", "TL-123", "TL-1"], ITEMS).codes.length <= DOC_CODES_MAX, true);
  });

  it("wired: own register via readPack, knowledge.search args carry entry_ids, a customer turn is refused, shop scope untouched", () => {
    const src = fs.readFileSync(path.join(here, "notebook-search-tool.ts"), "utf8");
    const fn = src.slice(src.indexOf("async function searchDocuments"), src.indexOf("export function createNotebookSearchTool"));
    assert.match(fn, /readPack<DocIndexItem>\(axis\.tenantId, axis\.accountId, "doc_index", \{ role: axis\.role, modes: axis\.modes, userHash: axis\.userHash \}\)/);
    assert.match(fn, /args: \{ query, scope: "mine", entry_ids: scope\.entryIds/);
    assert.match(fn, /if \(!axis \|\| !isAgentRole\(axis\.role\)\) return ketQuaLoi/);
    assert.match(fn, /if \(scope\.codes\.length === 0\) \{\s*return ketQuaLoi/);
    const exec = src.slice(src.indexOf("execute: async ({ query, queries, scope, day, notebook_ids, pick, doc_codes })"));
    assert.ok(exec.indexOf('if (which === "shop") return await searchShop') < exec.indexOf("if (doc_codes?.length) return await searchDocuments"), "shop scope never takes the document path");
  });
});
