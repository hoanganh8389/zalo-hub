/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-28 01:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 — the vision modal saves ONE model into purpose `vision` and leaves every other purpose untouched.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyVisionModel } from "./vision-purpose-model.js";

const rows = [
  { id: "chat", primary: "openai/gpt-6-luna", fallback: ["openai/gpt-6-luna"], no_fallback: false, reasoning: "low", max_tokens: null },
  { id: "vision", primary: "google/gemini-2.0-flash-001", fallback: ["anthropic/claude-3.5-sonnet"], no_fallback: true, reasoning: "off", max_tokens: 2000 },
];

describe("applyVisionModel", () => {
  it("changes only vision (primary + fallback), keeps its other fields and every other purpose", () => {
    const o = applyVisionModel(rows, " google/gemini-3.5-flash-lite ", "a/b, , c/d");
    assert.equal(o.vision!.primary, "google/gemini-3.5-flash-lite");
    assert.deepEqual(o.vision!.fallback, ["a/b", "c/d"]);
    assert.equal(o.vision!.no_fallback, true);
    assert.equal(o.vision!.max_tokens, 2000);
    assert.deepEqual(o.chat, { primary: "openai/gpt-6-luna", fallback: ["openai/gpt-6-luna"], no_fallback: false, reasoning: "low", max_tokens: null });
    assert.equal(Object.keys(o).length, 2);
  });
  it("creates vision when it was never set; an empty model clears it (the server drops a blank purpose)", () => {
    const o = applyVisionModel([rows[0]!], "x/y", "");
    assert.deepEqual(o.vision, { primary: "x/y", fallback: [], no_fallback: false, reasoning: "off", max_tokens: null });
    assert.equal(applyVisionModel(rows, "", "").vision!.primary, "");
  });
  it("does not mutate the rows it was given", () => {
    applyVisionModel(rows, "z/z", "q/q");
    assert.equal(rows[1]!.primary, "google/gemini-2.0-flash-001");
    assert.deepEqual(rows[1]!.fallback, ["anthropic/claude-3.5-sonnet"]);
  });
});
