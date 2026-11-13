import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FORCED_LOOKUP_TOOL, forcedFirstTool } from "./forced-first-tool.js";

// [2026-10-17 10:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — the owner messages of the live turns 21:36 … 22:23 that ended with toolCalls: []
const OFFERED = ["find_recipient", "send_to_contact", "approve_outbound", "save_memory"];
const force = (text: string, extra: Partial<{ offeredToolKeys: string[]; stepNumber: number }> = {}) =>
  forcedFirstTool({ text, offeredToolKeys: OFFERED, stepNumber: 0, ...extra });

describe("PHASE-0.120 forced first tool", () => {
  it("F1 the real owner messages force find_recipient", () => {
    for (const t of [
      "tìm trong danh bạ những người tên Trang Hana",
      "tìm Hana thôi",
      "em tìm Hana thôi",
      "Tìm Trang Hana",
      "tìm 097387",
      "nhắn riêng cho số Trang Hana 0973878338 nhắc mai họp lúc 20h",
      "nhắn anh Nam là mai họp",
      "nhắn cho chị Lan nộp báo cáo",
      "gửi vào nhóm Kinh doanh file này",
      "nhắn 0973878338 mai họp nhé",
    ]) assert.equal(force(t), FORCED_LOOKUP_TOOL, t);
  });

  it("F2 ordinary owner talk does NOT force (including 'gửi cho anh …' = the owner himself)", () => {
    for (const t of [
      "gửi cho anh file báo giá",
      "nhắn anh nhé khi xong",
      "ok, em nhắn cho chị ý nhé",
      "gửi đi",
      "hôm nay doanh số thế nào",
      "tìm giúp anh công thức nấu phở",
      "tìm công thức nấu phở bò",
      "báo cáo tuần này",
      "",
    ]) assert.equal(force(t), undefined, t);
  });

  it("F3 only step 0, only when the tool is really offered", () => {
    assert.equal(force("tìm Hana thôi", { stepNumber: 1 }), undefined);
    assert.equal(force("tìm Hana thôi", { offeredToolKeys: ["save_memory"] }), undefined);
    assert.equal(force("tìm Hana thôi", { offeredToolKeys: [] }), undefined);
  });

  it("F4 a very long message is never forced", () => {
    assert.equal(force("tìm trong danh bạ " + "x".repeat(700)), undefined);
  });
});

import { lookupQueryOf } from "./forced-first-tool.js";
describe("PHASE-0.120 lookupQueryOf", () => {
  it("Q1 takes the proper names and the phone digits, drops the filler", () => {
    assert.equal(lookupQueryOf("tìm trong danh bạ của em những chị tên Trang"), "Trang");
    assert.equal(lookupQueryOf("tìm trong danh bạ những người tên Trang Hana"), "Trang Hana");
    assert.equal(lookupQueryOf("tìm Hana thôi"), "Hana");
    assert.equal(lookupQueryOf("Tìm Trang Hana"), "Trang Hana");
    assert.equal(lookupQueryOf("tìm 097387"), "097387");
    assert.equal(lookupQueryOf("nhắn riêng cho số Trang Hana 0973878338 nhắc mai họp lúc 20h"), "Trang Hana 0973878338");
    assert.equal(lookupQueryOf("nhắn anh Nam là mai họp"), "Nam");
  });
  it("Q2 no capital: falls back to the words left after the filler; nothing left ⇒ undefined", () => {
    assert.equal(lookupQueryOf("tìm trong danh bạ chị lan"), "lan");
    assert.equal(lookupQueryOf("tìm trong danh bạ"), undefined);
  });
});
