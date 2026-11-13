// @axis twin-agent-axis@1 seam notebook-graph
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import { captureGraphEvidence, citedPassagesOf, dropRedundantTools, evidenceBlock, followUpsOf, gateCitations, graphQueryOf, highlightOf, parseGraphEvidence, timelineLabel } from "./notebook-graph.js";
import type { TurnAxis } from "./turn-axis.js";

/**
 * PHASE-0.143 S143-B1…B4 — layer 2 of a notebook answer. The fixtures are the SAME files the site's phpunit reads
 * (contracts/fixtures/notebook-graph-ask/{graph,vector_fallback,empty}.json), so site and cell cannot drift apart.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(here, "../../contracts/fixtures/notebook-graph-ask", `${name}.json`), "utf8"));
const graph = () => parseGraphEvidence(fixture("graph"))!;

let dataDir: string;
let web: typeof import("./web-turn.js");
let prompt: typeof import("./owner-agent-prompt.js");
let ownerBlock: import("../config/owner-agent-block.js").OwnerAgentBlock;
const fx = (name: string): Record<string, any> => JSON.parse(fs.readFileSync(path.join(taaDir(), `${name}.json`), "utf8"));

before(async () => {
  dataDir = setupTestEnv();
  web = await import("./web-turn.js");
  prompt = await import("./owner-agent-prompt.js");
  const oab = await import("../config/owner-agent-block.js");
  ownerBlock = oab.ownerAgentFromBundle(oab.ownerAgentBundleSchema.parse(fx("bundle.owner_agent").account.owner_agent)).block!;
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("notebook graph evidence (PHASE-0.143 B2/B3)", () => {
  it("parses the three shared fixtures; a row whose token disagrees with its ids is dropped", () => {
    const g = graph();
    assert.equal(g.mode, "graph");
    assert.equal(g.source_map.length, 2);
    assert.deepEqual(g.source_map[0]!.entity_ids, [12, 40]);
    assert.equal(parseGraphEvidence(fixture("vector_fallback"))!.mode, "vector_fallback");
    const empty = parseGraphEvidence(fixture("empty"))!;
    assert.equal(empty.mode, "empty");
    assert.equal(empty.source_map.length, 0);
    const forged = { summary: "x", data: { mode: "graph", source_map: [{ token: "[nb:3/p999]", notebook_id: 3, passage_id: 94, source_id: 1, content: "x" }] } };
    assert.equal(parseGraphEvidence(forged)!.source_map.length, 0, "token must equal [nb:<notebook>/p<passage>]");
    assert.equal(parseGraphEvidence({ data: { mode: "nonsense" } }), null);
    assert.equal(parseGraphEvidence(null), null);
  });

  it("accepts the bare data object as well as the {summary,data} envelope", () => {
    const env = fixture("graph") as { data: unknown };
    assert.equal(parseGraphEvidence(env.data)!.source_map.length, 2);
  });

  it("the prompt block lists only the evidence tokens, in tags, with the citation rule", () => {
    const block = evidenceBlock(graph(), 3);
    assert.match(block, /<bang_chung>[\s\S]*\[nb:3\/p94\][\s\S]*<\/bang_chung>/);
    assert.match(block, /<quan_he>[\s\S]*GetProductBySku —nhận tham số→ sku/);
    assert.match(block, /Chỉ dùng mã có trong danh sách/);
  });

  it("empty evidence tells the model to admit it and use no token", () => {
    const block = evidenceBlock(parseGraphEvidence(fixture("empty"))!, 3);
    assert.match(block, /chưa có thông tin này/);
    assert.doesNotMatch(block, /\[nb:/);
  });

  it("a degraded index is said (T143-3), never read as 'no data'", () => {
    const ev = parseGraphEvidence(fixture("vector_fallback"))!;
    const kw = { ...ev, mode: "keyword_fallback" as const, stats: { ...ev.stats, bin: "missing" } };
    assert.match(evidenceBlock(kw, 3), /chưa có chỉ mục vector/);
  });

  it("the code gate removes a token the graph did not return and keeps the real ones in order", () => {
    const ev = graph();
    const text = "SKU là mã định danh [nb:3/p95]. Hàm nhận tham số sku [nb:3/p94] [nb:3/p94] và còn [nb:9/p1] nữa.";
    const g = gateCitations(text, ev);
    assert.deepEqual(g.stripped, ["[nb:9/p1]"]);
    assert.deepEqual(g.used.map((p) => p.token), ["[nb:3/p95]", "[nb:3/p94]"]);
    assert.doesNotMatch(g.text, /nb:9/);
    assert.equal(gateCitations("Không có mã nào.", ev).text, "Không có mã nào.");
    assert.equal(gateCitations("Không có mã nào.", ev).used.length, 0);
  });

  it("T143-1: the nodes to light are the entities of the tokens the answer used — none when it used none", () => {
    const ev = graph();
    const used = gateCitations("Nhận sku [nb:3/p94].", ev).used;
    const hl = highlightOf(used, ev);
    assert.deepEqual(hl.entity_ids, [12, 40]);
    assert.deepEqual(hl.entity_labels, ["GetProductBySku", "sku"]);
    assert.deepEqual(highlightOf([], ev), { entity_ids: [], entity_labels: [] });
  });

  it("source chips carry the ids the FE needs; follow-ups drop the question itself and stop at 4", () => {
    const ev = graph();
    const chips = citedPassagesOf(gateCitations("a [nb:3/p94]", ev).used);
    assert.equal(chips.length, 1);
    assert.equal(chips[0]!.notebook_id, 3);
    assert.equal(chips[0]!.passage_id, 94);
    assert.equal(chips[0]!.source_title, "Functions API");
    const many = { ...ev, question_seeds: ["Câu hỏi gốc?", "a?", "b?", "c?", "d?", "e?"] };
    assert.deepEqual(followUpsOf(many, "câu hỏi gốc?"), ["a?", "b?", "c?", "d?"]);
  });

  it("the timeline says what was pulled out of the graph", () => {
    assert.equal(timelineLabel(graph()), "Bóc đồ thị notebook · 2 đoạn · 1 quan hệ · 2 thực thể");
    assert.match(timelineLabel(parseGraphEvidence(fixture("empty"))!), /chưa thấy đoạn nào/);
  });
});

describe("live T143-1 fixes (2026-10-27)", () => {
  it("a follow-up question carries the previous one into the graph query; a full question stays alone", () => {
    const h = [{ role: "user", content: "phân khúc đạm sinh học tiêu hóa nhanh ở đây là gì" }, { role: "assistant", content: "..." }];
    assert.equal(graphQueryOf("phân khúc đạm này có gì khác", h), "phân khúc đạm sinh học tiêu hóa nhanh ở đây là gì — phân khúc đạm này có gì khác");
    assert.equal(graphQueryOf("chưa có à", h), "phân khúc đạm sinh học tiêu hóa nhanh ở đây là gì — chưa có à");
    const full = "Liều vitamin B12 khuyến nghị cho người lớn tuổi bị thiếu máu ác tính là bao nhiêu mỗi ngày";
    assert.equal(graphQueryOf(full, h), full);
    assert.equal(graphQueryOf("SKU khác gì", []), "SKU khác gì");
  });

  it("the model's own notebook_graph_ask result is captured once, only for the focused notebook", () => {
    const axis: TurnAxis = { focusNotebookId: 3 } as TurnAxis;
    captureGraphEvidence(axis, "knowledge.search", (fixture("graph") as { data: unknown }).data);
    assert.equal(axis.graphEvidence === undefined, true, "another tool is ignored");
    captureGraphEvidence(axis, "brain.graph_ask", fixture("graph"));
    assert.equal((axis as TurnAxis).graphEvidence?.source_map.length, 2);
    const other = { focusNotebookId: 9 } as TurnAxis;
    captureGraphEvidence(other, "brain.graph_ask", fixture("graph"));
    assert.equal(other.graphEvidence === undefined, true, "evidence of another notebook never lands on this turn");
  });

  it("with passages from the graph the search tools are not offered again; without, they stay", () => {
    const tools = { notebook_search: 1, notebook_graph_ask: 1, knowledge_get_passage: 1, send_text: 1 };
    assert.deepEqual(Object.keys(dropRedundantTools(tools, { graphEvidence: graph() })), ["send_text"]);
    assert.deepEqual(Object.keys(dropRedundantTools(tools, { graphEvidence: parseGraphEvidence(fixture("empty"))! })), Object.keys(tools));
    assert.deepEqual(Object.keys(dropRedundantTools(tools, undefined)), Object.keys(tools));
  });

  it("the prompt asks for the graph-shaped answer (direct answer, concepts + relations, compare, gaps)", () => {
    assert.match(evidenceBlock(graph(), 3), /khái niệm và quan hệ trong <quan_he>/);
  });
});

describe("twin-agent-turn@1.7 focus (PHASE-0.143 B1)", () => {
  const base = () => ({ ...fx("turn.twinchat").request.body, focus: { notebook_id: 77, source_ids: [5, 9], use_kg: false, target_guru: { character_id: 41 } } });

  it("the envelope accepts source_ids / use_kg / target_guru and the axis keeps them for a notebook-mode owner", () => {
    const env = web.webTurnEnvelopeSchema.parse(base());
    const ax = web.webAxisOf(env, 7, ownerBlock);
    assert.equal(ax.focusNotebookId, 77);
    assert.deepEqual(ax.focusSourceIds, [5, 9]);
    assert.equal(ax.useKg, false);
    assert.equal(ax.targetGuruId, 41);
  });

  it("an envelope without the new keys behaves exactly as before (use_kg stays unset = on)", () => {
    const env = web.webTurnEnvelopeSchema.parse({ ...fx("turn.twinchat").request.body, focus: { notebook_id: 77 } });
    const ax = web.webAxisOf(env, 7, ownerBlock);
    assert.equal(ax.focusNotebookId, 77);
    assert.equal(ax.useKg, undefined);
    assert.equal(ax.focusSourceIds, undefined);
  });

  it("without a focused notebook the switches mean nothing (a customer never gets them)", () => {
    const env = web.webTurnEnvelopeSchema.parse(base());
    const ax = web.webAxisOf(env, 7); // no owner block ⇒ customer
    assert.equal(ax.focusNotebookId, undefined);
    assert.equal(ax.focusSourceIds, undefined);
    assert.equal(ax.targetGuruId, undefined);
  });

  it("the evidence block reaches the prompt right after the focus line, only for a focused notebook", () => {
    const env = web.webTurnEnvelopeSchema.parse({ ...fx("turn.twinchat").request.body, focus: { notebook_id: 77 } });
    const ax = web.webAxisOf(env, 7, ownerBlock);
    ax.evidenceNote = evidenceBlock(graph(), 77);
    const sections = prompt.axisPersonaSections(ax);
    const at = sections.indexOf(prompt.focusNoteLine(77));
    assert.ok(at >= 0);
    assert.equal(sections[at + 1], ax.evidenceNote);
    const noFocus = prompt.axisPersonaSections({ ...ax, focusNotebookId: undefined });
    assert.ok(!noFocus.includes(ax.evidenceNote!));
  });
});
