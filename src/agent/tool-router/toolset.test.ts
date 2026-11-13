import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadExecutorRegistry } from "../../executors/executor-registry.js";
import type { Intent } from "./intent.js";
import { buildToolIndex } from "./tool-index.js";
import { bumpFreq, parseFreq, topFreq } from "./tool-frequency.js";
import { ALWAYS_TOOLS, computeToolset, RING_CAP, toolsOfGroup } from "./toolset.js";

// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 W2 — bộ tool theo vòng A/B/C trên REGISTRY THẬT
const { executors } = loadExecutorRegistry();
const tools: Record<string, { description: string }> = { get_datetime: { description: "giờ" }, save_memory: { description: "ghi nhớ" } };
for (const e of executors) for (const k of e.cell_tools) tools[k] = { description: e.label };
const index = buildToolIndex(tools, executors);
const available = [...Object.keys(tools), "site_mcp_tool_a", "site_mcp_tool_b"];
const intent = (kind: Intent["kind"], groups: Intent["tasks"][number]["group"][], confidence = 0.9): Intent => ({
  kind,
  tasks: groups.map((g) => ({ goal: g, group: g, after: null })),
  ambiguity: "none",
  confidence,
});

describe("toolset — vòng A/B/C", () => {
  it("S1 'tạo file excel' ⇒ the main model gets ≤ 16 tools (not the whole catalog), excel FIRST in ring A, its sibling csv present", () => {
    const t = computeToolset({ intent: intent("do", ["document"]), text: "ok, tạo file excel nhé", available, index, frequent: ["book_record", "notebook_remember"] })!;
    assert.equal(t.A[0], "create_excel_file");
    assert.ok(t.A.length <= RING_CAP.A && t.B.length <= RING_CAP.B && t.C.length <= RING_CAP.C);
    assert.ok(t.active.size <= RING_CAP.A + RING_CAP.B + RING_CAP.C + ALWAYS_TOOLS.length, String(t.active.size));
    assert.ok(t.active.size < available.length / 3, `${t.active.size} / ${available.length}`);
    assert.ok(t.active.has("more_tools") && t.active.has("get_datetime"));
    assert.deepEqual(t.B, ["book_record", "notebook_remember"]);
    assert.ok(t.active.has("create_csv_file"), "anh em cùng executor có mặt (vòng A hoặc C)");
    assert.equal(t.active.has("kick_member"), false);
  });

  it("S2 ca 12810: a tool that `requires` a file is never offered without one, and is with one", () => {
    const no = computeToolset({ intent: intent("do", ["notebook"]), text: "lưu vào ghi chú cho anh nhé", available, index })!;
    assert.ok(no.active.has("notebook_remember") && !no.active.has("journal_note"));
    const yes = computeToolset({ intent: intent("do", ["notebook"]), text: "gắn thẻ file vừa gửi", available, index, satisfied: new Set(["file_in_turn"]) })!;
    assert.ok(yes.active.has("journal_note"));
  });

  it("S3 'unclear' never narrows (full toolset, as before W2); no intent ⇒ null; chat ⇒ only ring B + always", () => {
    assert.equal(computeToolset({ intent: intent("unclear", []), text: "hmm", available, index }), null);
    assert.equal(computeToolset({ intent: null, text: "x", available, index }), null);
    const chat = computeToolset({ intent: intent("chat", []), text: "chào em", available, index, frequent: ["notebook_remember"] })!;
    assert.deepEqual(chat.A, []);
    assert.deepEqual([...chat.active].sort(), ["get_datetime", "more_tools", "notebook_remember"]);
  });

  it("S4 several groups (multi) are all covered, router candidates come first, ring A is capped at 8", () => {
    const t = computeToolset({
      intent: intent("multi", ["research", "document", "notebook"]),
      text: "tìm nghiên cứu gout, tạo excel thực đơn rồi lưu ghi chú",
      available,
      index,
      routerCandidates: ["search_scholar", "create_excel_file"],
    })!;
    assert.deepEqual(t.A.slice(0, 2), ["search_scholar", "create_excel_file"]);
    assert.equal(t.A.length, RING_CAP.A);
    assert.deepEqual([...t.groups].sort(), ["document", "notebook", "research"]);
  });

  it("S5 tools outside any executor group (site MCP tools) are reachable only via ring B or more_tools('other'); more_tools lists a group within permissions", () => {
    const t = computeToolset({ intent: intent("do", ["document"]), text: "tạo file excel", available, index })!;
    assert.equal(t.active.has("site_mcp_tool_a"), false);
    assert.deepEqual(toolsOfGroup("other", available, index).filter((k) => k.startsWith("site_mcp")), ["site_mcp_tool_a", "site_mcp_tool_b"]);
    const noFile = toolsOfGroup("notebook", available, index);
    assert.ok(noFile.includes("notebook_remember") && !noFile.includes("journal_note"));
    assert.ok(toolsOfGroup("notebook", ["notebook_remember"], index).every((k) => k === "notebook_remember"), "chỉ tool đã qua quyền");
    assert.ok(toolsOfGroup("website", available, index).length <= 12);
  });
});

describe("tool-frequency — vòng B", () => {
  it("F1 counts add up, only tools used ≥ 2 times are 'frequent', the table halves past 400 so recent use weighs more, junk keys are ignored", () => {
    let f = parseFreq(undefined);
    f = bumpFreq(f, ["create_excel_file", "create_excel_file", "web_search", "create_excel_file", "notebook_remember", "notebook_remember"]);
    assert.deepEqual(topFreq(f), ["create_excel_file", "notebook_remember"]);
    const big = bumpFreq({ a_tool: 399, b_tool: 1 }, ["a_tool", "a_tool"]);
    assert.equal(big["a_tool"], 200);
    assert.equal(big["b_tool"], undefined);
    assert.deepEqual(parseFreq('{"ok_tool":3,"Bad Key":5,"neg_tool":-1,"str_tool":"9"}'), { ok_tool: 3 });
    assert.deepEqual(parseFreq("{not json"), {});
  });
});

// [2026-10-19 05:11 PM Johnny Chu - Chu Hoàng Anh] ý định dựng bằng xếp hạng khi chưa có model router (ca 13012)
describe("heuristicIntent — không cần model", () => {
  it("H1 ca 13012: 'research tìm kiếm rồi làm file word gửi anh nhé' ⇒ nhóm research + document, và bộ tool gọn (≪ danh mục) có cả web_fetch lẫn create_word_document", async () => {
    const { heuristicIntent } = await import("./intent.js");
    const it = heuristicIntent("research tìm kiếm rồi làm file word gửi anh nhé", index);
    assert.ok(it, "phải dựng được ý định");
    const groups = it!.tasks.map((t) => t.group);
    assert.ok(groups.includes("research") && groups.includes("document"), groups.join(","));
    const t = computeToolset({ intent: it, text: "research tìm kiếm rồi làm file word gửi anh nhé", available, index })!;
    assert.ok(t.active.has("web_search") && t.active.has("create_word_document"), [...t.active].join(","));
    assert.ok(t.active.size <= 16 && t.active.size < available.length / 3, `${t.active.size}/${available.length}`);
  });

  it("H2 vague / small talk / below the clarity bar ⇒ null (the full toolset, as before); a tool that needs a file is not a basis without one", async () => {
    const { heuristicIntent } = await import("./intent.js");
    for (const t of ["em làm được gì", "ok", "cảm ơn em nhé", "hôm nay trời đẹp quá", "cái đó thì sao nhỉ anh"]) assert.equal(heuristicIntent(t, index), null, t);
    assert.equal(heuristicIntent("gắn thẻ file vừa gửi là hợp đồng", index)?.tasks.some((x) => x.group === "notebook") ?? false, false, "journal_note cần tệp");
  });
});
