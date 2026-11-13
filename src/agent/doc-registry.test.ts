// @axis twin-agent-axis@1 pack doc_index
// [2026-10-17 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A1-2 (doc 76 T0) — register block + accent-insensitive match
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { DocIndexItem } from "../brain-core/packs/store.js";
import { codesInText, docRows, matchRegistry, REGISTRY_BLOCK_MAX_CHARS, renderRegistryBlock } from "./doc-registry.js";

const here = path.dirname(fileURLToPath(import.meta.url));

const ITEMS: DocIndexItem[] = [
  { row: "meta", contract: "doc-index@2" },
  { row: "shelf", kind: "biz.contract", title: "Hợp đồng", count: 1, from: "", to: "" },
  { row: "doc", code: "TL-123", entry_id: 45, kind: "biz.contract", title: "Hợp đồng thuê nhà Cầu Giấy", doc_date: "2026-03-01", state: "verified", summary: "Thuê 12 tháng, 8 triệu/tháng.", key: { end_date: "2026-12-31", total: "96.000.000" } },
  { row: "doc", code: "TL-124", entry_id: 46, kind: "fin.invoice", title: "Hoá đơn điện tháng 9", doc_date: "2026-10-01", state: "captured" },
  { row: "doc", code: "JE-47", entry_id: 47, kind: "common.note", title: "Ghi chú họp nhà cung cấp", doc_date: "2026-10-10", state: "captured", summary: "Giao hàng thứ 5." },
];

describe("doc registry (A1-2)", () => {
  it("finds a document without accents and with shorthand", () => {
    const docs = docRows(ITEMS);
    assert.equal(matchRegistry("hd thue nha", docs)[0], "TL-123");
    assert.equal(matchRegistry("gửi lại hợp đồng thuê nhà", docs)[0], "TL-123");
    assert.equal(matchRegistry("hoa don dien", docs)[0], "TL-124");
    assert.deepEqual(matchRegistry("thời tiết hôm nay", docs), []);
    assert.equal(matchRegistry("hd", docs)[0], "TL-123", "shorthand alone: hd = hợp đồng");
    const b = renderRegistryBlock(ITEMS, "ghi chú họp nhà cung cấp");
    assert.ok(b.split("\n")[1]!.startsWith("- JE-47"), "the matching document comes first even when it is last in the pack");
  });

  it("an explicit code wins, unknown codes are ignored", () => {
    const docs = docRows(ITEMS);
    assert.deepEqual(codesInText("gửi tl 124 và TL-999"), ["TL-124", "TL-999"]);
    assert.equal(matchRegistry("gửi tl 124", docs)[0], "TL-124");
    assert.ok(!matchRegistry("TL-999", docs).includes("TL-999"));
  });

  it("block: matches first, readable dates and amounts, ladder hint, within budget", () => {
    const b = renderRegistryBlock(ITEMS, "hợp đồng thuê nhà hết hạn khi nào");
    assert.match(b, /khớp câu hỏi: TL-123/);
    const first = b.split("\n")[1];
    assert.ok(first.startsWith("- TL-123"), first);
    assert.match(first, /hết hạn 31\/12\/2026/);
    assert.match(first, /96\.000\.000/);
    assert.match(b, /notebook_search với doc_code/);
    assert.ok(b.length <= REGISTRY_BLOCK_MAX_CHARS);
    const big: DocIndexItem[] = Array.from({ length: 200 }, (_, i) => ({ row: "doc", code: `TL-${i + 1}`, entry_id: i + 1, kind: "common.document", title: "Tài liệu ".repeat(10) + i, doc_date: "2026-10-01", state: "captured", summary: "x".repeat(150) }));
    assert.ok(renderRegistryBlock(big).length <= REGISTRY_BLOCK_MAX_CHARS);
  });

  it("no documents ⇒ no block", () => {
    assert.equal(renderRegistryBlock([{ row: "meta", contract: "doc-index@2" }]), "");
  });

  it("wired: agent-loop reads the pack through readPack (role + mode + own user_hash) and the prompt places it last", () => {
    const loop = fs.readFileSync(path.join(here, "agent-loop.ts"), "utf8");
    assert.match(loop, /readPack<DocIndexItem>\(tenantId, account\.id, "doc_index", \{ role: axis\.role, modes: axis\.modes, userHash: axis\.userHash \}\)/);
    assert.match(loop, /isAgentRole\(axis\.role\)\) \{\s*const dr = /);
    const prompt = fs.readFileSync(path.join(here, "persona-prompt.ts"), "utf8");
    assert.ok(prompt.indexOf("compose?.docRegistrySection") > prompt.indexOf("compose?.catalogMapSection?.trim()) sections.push"));
  });
});

// [2026-10-18 03:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A4-1 (S121-M1) — highest rung of the answer ladder a turn used
describe("answer ladder rung (A4-1)", () => {
  it("highest rung wins; register alone = T1; no register and no document tool = null", async () => {
    const { answerRung } = await import("./doc-registry.js");
    assert.equal(answerRung([], true), "T1");
    assert.equal(answerRung([], false), null);
    assert.equal(answerRung([{ toolName: "notebook_search", input: { query: "x", doc_codes: ["TL-1"] } }], true), "T2");
    assert.equal(answerRung([{ toolName: "notebook_search", input: { query: "x", doc_codes: ["TL-1"] } }, { toolName: "read_document", input: {} }], true), "T3");
    assert.equal(answerRung([{ toolName: "notebook_search", input: { query: "x" } }], false), "T4");
    assert.equal(answerRung([{ toolName: "read_document" }, { toolName: "send_document" }], true), "T5");
    assert.equal(answerRung([{ toolName: "web_search" }], false), null);
  });

  it("wired into the turn trace as answer_ladder (names only)", () => {
    const loop = fs.readFileSync(path.join(here, "agent-loop.ts"), "utf8");
    assert.match(loop, /if \(rung\) meta\.answer_ladder = \{ rung, docs: docRegistryDocs \};/);
  });
});
