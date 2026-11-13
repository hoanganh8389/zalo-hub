// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U1 — group by domain, flow filter, chips.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterByFlow, flowCapNote, groupByDomain, normalizeFlow, skillChips, surfaceNote, type ScopeFrame } from "./tools-scope-model";

const frame: ScopeFrame = {
  domains: [{ id: "brain", label: "Sổ" }, { id: "commerce", label: "Thương mại" }],
  flows: [{ id: "care", cap: 12, domains: "*" }],
  roles: [],
};
const sc = (domain: string, flows: string[], surfaces: string[] = ["zalo_personal"]) => ({ domain, domainLabel: domain, flows, surfaces, skills: [] });
const tools = [
  { key: "a", scope: sc("commerce", ["care"]) },
  { key: "b", scope: sc("brain", ["owner_chat"]) },
  { key: "c", scope: null },
  { key: "d", scope: sc("zzz", ["care"]) },
];

describe("PHASE-0.141 S141-U1 tools scope model", () => {
  it("groups in frame order, unknown/null scope last as Khác", () => {
    const g = groupByDomain(tools, frame);
    assert.deepEqual(g.map((x) => x.label), ["Sổ", "Thương mại", "Khác"]);
    assert.deepEqual(g[2].items.map((t) => t.key), ["c", "d"]);
  });
  it("flow filter keeps only tools in that flow; empty flow keeps all", () => {
    assert.deepEqual(filterByFlow(tools, "care").map((t) => t.key), ["a", "d"]);
    assert.equal(filterByFlow(tools, "").length, 4);
  });
  it("normalizeFlow rejects junk", () => {
    assert.equal(normalizeFlow("care"), "care");
    assert.equal(normalizeFlow("x"), "");
    assert.equal(normalizeFlow(null), "");
  });
  it("skill chips cap at 3 with remainder", () => {
    assert.deepEqual(skillChips(["a", "b", "c", "d", "e"]), { shown: ["a", "b", "c"], more: 2 });
    assert.deepEqual(skillChips(undefined), { shown: [], more: 0 });
  });
  it("surface note only when not all four", () => {
    assert.equal(surfaceNote(["zalo_personal", "twinchat", "gpt", "channel"]), null);
    assert.equal(surfaceNote(["zalo_personal"]), "Chỉ Zalo");
    assert.equal(surfaceNote(["channel"]), "Chỉ kênh chăm sóc");
  });
  it("flow cap note", () => {
    assert.equal(flowCapNote(frame, "care"), "Luồng khách: tối đa 12 công cụ mỗi lượt");
    assert.equal(flowCapNote(frame, ""), null);
  });
});
