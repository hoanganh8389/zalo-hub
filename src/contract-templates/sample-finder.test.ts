import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findSamples, keywordsOf, mentionsRecentFile, type SampleDoc, type SampleTemplate } from "./sample-finder.js";

// [2026-10-18 13:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 K1
const NOW = Date.parse("2026-10-18T06:00:00Z");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const doc = (fileName: string, agoMs: number): SampleDoc => ({ relPath: `media/a/t/doc-${fileName}`, fileName, savedAt: NOW - agoMs });
const tpl = (id: string, name: string, fileName: string): SampleTemplate => ({ id, name, fileName, savedAt: "2026-10-10T00:00:00Z" });

describe("PHASE-0.120 sample-finder — keywords", () => {
  it("K1 the contract kind words are kept; command words, the customer after 'cho' and numbers are dropped", () => {
    assert.deepEqual(keywordsOf("soạn hợp đồng dịch vụ du lịch cho công ty ABC"), ["dich", "vu", "du", "lich"]);
    assert.deepEqual(keywordsOf("làm hợp đồng thuê nhà 2026"), ["thue", "nha"]);
    assert.deepEqual(keywordsOf("soạn hợp đồng cho khách Phương Nam"), []);
    // [2026-10-24 06:07 PM Johnny Chu - Chu Hoàng Anh] R-DIRECT-FIRST — the command words BEFORE "hợp đồng" ("soạn cho anh cái") cut everything before; the kind is kept now
    assert.deepEqual(keywordsOf("soạn cho anh cái hợp đồng thuê nhà"), ["thue", "nha"]);
    assert.deepEqual(keywordsOf("soạn cho anh cái hợp đồng thuê nhà cho chị Lan"), ["thue", "nha"]);
    const found = findSamples({ text: "soạn cho anh cái hợp đồng thuê nhà", now: NOW, chatDocs: [], templates: [], journal: [{ code: "TL-7180", title: "Hợp đồng thuê nhà mẫu", kind: "biz.document", state: "ready", docDate: "2026-10-01" }] });
    assert.deepEqual(found.map((s) => [s.source, s.name]), [["journal", "Hợp đồng thuê nhà mẫu"]], "a register row that is not kind biz.contract is found by its name");
  });
  it("K2 'this file' phrasing", () => {
    for (const t of ["soạn hợp đồng theo file này", "dùng mẫu này soạn cho công ty ABC", "soạn theo file vừa gửi"]) assert.equal(mentionsRecentFile(t), true, t);
    assert.equal(mentionsRecentFile("soạn hợp đồng dịch vụ du lịch"), false);
  });
});

describe("PHASE-0.120 sample-finder — ranking", () => {
  const templates = [tpl("hd-du-lich", "Hợp đồng dịch vụ du lịch Phương Nam", "HD-du-lich-PN.docx"), tpl("hd-thue-nha", "Hợp đồng thuê nhà", "thue-nha.docx")];

  it("R1 a .docx the owner just sent comes first (even without keywords)", () => {
    const r = findSamples({ text: "soạn hợp đồng cho công ty ABC", now: NOW, chatDocs: [doc("Mau-HD-moi.docx", 5 * MIN)], templates });
    assert.equal(r[0]!.source, "recent");
    assert.equal(r[0]!.fileName, "Mau-HD-moi.docx");
  });

  it("R2 'theo file này' returns ONLY the recent files; none sent ⇒ falls through to the others", () => {
    const only = findSamples({ text: "soạn hợp đồng theo file này", now: NOW, chatDocs: [doc("A.docx", 2 * MIN)], templates });
    assert.deepEqual(only.map((s) => s.source), ["recent"]);
    const none = findSamples({ text: "soạn hợp đồng theo file này", now: NOW, chatDocs: [], templates });
    assert.ok(none.length > 0 && none.every((s) => s.source === "template"));
  });

  it("R3 keywords pick the registered template; an unrelated one is not offered", () => {
    const r = findSamples({ text: "soạn hợp đồng dịch vụ du lịch cho công ty ABC", now: NOW, chatDocs: [], templates });
    assert.deepEqual(r.map((s) => (s.source === "template" ? s.templateId : "?")), ["hd-du-lich"]);
  });

  it("R4 an older .docx in the chat store is offered only when its NAME matches; a recent file outranks", () => {
    const r = findSamples({ text: "soạn hợp đồng thuê nhà", now: NOW, chatDocs: [doc("Hop-dong-thue-nha-cu.docx", 3 * DAY), doc("bang-gia.docx", 2 * DAY)], templates: [] });
    assert.deepEqual(r.map((s) => s.fileName), ["Hop-dong-thue-nha-cu.docx"]);
    assert.equal(r[0]!.source, "chat");
  });

  it("R5 'soạn hợp đồng' alone with few templates lists them all so the owner can choose; many templates and no keywords ⇒ nothing is guessed", () => {
    const few = findSamples({ text: "soạn hợp đồng cho khách Phương Nam", now: NOW, chatDocs: [], templates });
    assert.equal(few.length, 2);
    const many = Array.from({ length: 9 }, (_, i) => tpl(`t${i}`, `Mẫu ${i}`, `m${i}.docx`));
    assert.deepEqual(findSamples({ text: "soạn hợp đồng cho khách Phương Nam", now: NOW, chatDocs: [], templates: many }), []);
  });

  it("R6 a file sent twice (same stem) is listed once; at most 6; nothing at all ⇒ empty", () => {
    const dup = findSamples({ text: "soạn hợp đồng", now: NOW, chatDocs: [doc("Mau.docx", 1 * MIN), doc("mau.docx", 2 * MIN)], templates: [] });
    assert.equal(dup.length, 1);
    const lots = Array.from({ length: 10 }, (_, i) => doc(`f${i}.docx`, (i + 1) * MIN));
    assert.equal(findSamples({ text: "soạn hợp đồng", now: NOW, chatDocs: lots, templates: [] }).length, 6);
    assert.deepEqual(findSamples({ text: "soạn hợp đồng dịch vụ", now: NOW, chatDocs: [], templates: [] }), []);
  });
});

describe("PHASE-0.120 sample-finder — K2 journal", () => {
  const j = (code: string, title: string, kind = "biz.contract", state = "ready") => ({ code, title, kind, state, docDate: "2026-09-01" });
  it("J1 contract rows match by keyword; non-contracts, failed and non-TL rows are skipped", () => {
    const r = findSamples({
      text: "soạn hợp đồng dịch vụ du lịch cho ABC",
      now: NOW,
      chatDocs: [],
      templates: [],
      journal: [j("TL-1", "Hợp đồng dịch vụ du lịch PN"), j("TL-2", "Bảng giá tháng 9", "biz.note"), j("TL-3", "Hợp đồng dịch vụ du lịch hỏng", "biz.contract", "failed"), j("JE-4", "Hợp đồng dịch vụ du lịch JE")],
    });
    assert.deepEqual(r.map((x) => x.source === "journal" && x.docCode), ["TL-1"]);
  });
  it("J2 no keywords + a contract row ⇒ still offered", () => {
    const r = findSamples({ text: "soạn hợp đồng cho khách Phương Nam", now: NOW, chatDocs: [], templates: [], journal: [j("TL-9", "Hợp đồng bán hàng")] });
    assert.equal(r.length, 1);
  });
});
