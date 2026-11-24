// [2026-10-22 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-B3 — the skill path honours the one-tool rule (ghi-so-thu-chi = one book_record call, not a quest).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { skillSingleTool } from "./job-request.js";

const groupOf = (k: string): string | undefined => ({ book_record: "ledger", search_scholar: "research", create_word_document: "document" })[k];

describe("skillSingleTool", () => {
  it("6 written steps but only ledger tools ⇒ one tool call", () => {
    const steps = [{ tool: "" }, { tool: "book_record" }, { tool: "" }, { tool: "book_record" }, { tool: "" }, { tool: "" }];
    assert.equal(skillSingleTool(steps, groupOf), true);
  });
  it("a research + document skill stays a quest", () => {
    assert.equal(skillSingleTool([{ tool: "search_scholar" }, { tool: "create_word_document" }], groupOf), false);
  });
  it("no tool step, or an unknown tool ⇒ not single-tool (quest path unchanged)", () => {
    assert.equal(skillSingleTool([{ tool: "" }, { tool: "" }], groupOf), false);
    assert.equal(skillSingleTool([{ tool: "book_record" }, { tool: "mystery" }], groupOf), false);
  });
});

// [2026-10-23 07:49 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-OR8 (owner test 19:38) — the SENTENCE decides, on the REAL executor registry: one ledger entry never opens a background job,
// even through a multi-step skill whose own tools are the OLD template's Google-Sheet drafting (connected_apps_draft…).
describe("ledgerOnlySentence — the sentence of the 2026-10-23 19:38 test", () => {
  it("'ghi khoản thu 2 triệu của khách Nguyễn Xuân B hôm nay' is ledger-only; research / document / a bare chat sentence are not", async () => {
    const { loadExecutorRegistry } = await import("../../executors/executor-registry.js");
    const { buildToolIndex } = await import("../tool-router/tool-index.js");
    const { ledgerOnlySentence } = await import("./job-request.js");
    const { executors } = loadExecutorRegistry();
    const tools: Record<string, { description: string }> = { get_datetime: { description: "giờ" } };
    for (const e of executors) for (const k of e.cell_tools) tools[k] = { description: e.label };
    const index = buildToolIndex(tools, executors);
    for (const t of ["ghi khoản thu 2 triệu của khách Nguyễn Xuân B hôm nay", "chi 850k mua văn phòng phẩm", "thu 5 triệu tiền hàng"]) assert.equal(ledgerOnlySentence(t, index), true, t);
    for (const t of ["tìm 5 nghiên cứu mới về dinh dưỡng cho người bệnh gan rồi làm file Word tổng hợp gửi anh", "làm file Word báo cáo", "hôm nay trời đẹp quá", "ok"]) assert.equal(ledgerOnlySentence(t, index), false, t);
    // the old template's tools are NOT one-tool ledger tools ⇒ the skill alone would have opened a quest; the sentence guard is what stops it
    const { skillSingleTool } = await import("./job-request.js");
    const groupOf = (k: string): string | undefined => index.find((e) => e.key === k)?.group as string | undefined;
    assert.equal(skillSingleTool([{ tool: "connected_apps_draft" }, { tool: "connected_apps_read" }, { tool: "get_datetime" }], groupOf), false);
  });
});
