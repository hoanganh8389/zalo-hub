// [2026-10-25 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 — the reader of a saved document no longer shares the chat-summary generator (it returned an empty answer on reasoning models ⇒ `summary_empty`).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { attemptsOf, DOC_READ_MAX_TOKENS, withLowEffort } from "./entry-meta-generate.js";

describe("entry-meta-generate", () => {
  it("attempts: json, fast, summary — only the purposes the tenant set a model for; none ⇒ summary (the owner's screen: summary has a hard 1 024 cap, json / fast none)", () => {
    assert.deepEqual(attemptsOf(["summary", "fast", "json", "chat"]).map((x) => x.purpose), ["json", "fast", "summary"]);
    assert.deepEqual(attemptsOf(["fast", "router"]).map((x) => x.purpose), ["fast"]);
    assert.deepEqual(attemptsOf(["summary"]).map((x) => x.purpose), ["summary"]);
    assert.deepEqual(attemptsOf([]).map((x) => x.purpose), ["summary"]);
  });

  it("evidence 2026-10-25: 1 024 tokens all spent on reasoning ⇒ ask for the lowest effort explicitly AND leave room (off only omits the parameter)", () => {
    assert.ok(DOC_READ_MAX_TOKENS >= 4096);
    assert.deepEqual(withLowEffort(undefined, "llmRouter"), { llmRouter: { reasoningEffort: "low" } });
    assert.deepEqual(withLowEffort({ llmRouter: { provider: { sort: "price" } }, other: { x: 1 } }, "llmRouter"), { llmRouter: { provider: { sort: "price" }, reasoningEffort: "low" }, other: { x: 1 } }, "the tenant's provider prefs are kept");
    const g = readFileSync(new URL("./entry-meta-generate.ts", import.meta.url), "utf8");
    assert.ok(g.includes("withLowEffort(resolveReasoningOptions(override), ROUTER_PROVIDER_OPTIONS_KEY)"));
    assert.ok(g.includes("trần token của mục đích quá thấp"));
    assert.ok(g.includes("Đọc tài liệu: model trả về rỗng"), "an empty answer is logged with its reason");
  });

  it("entry-meta-extract uses it by default (an injected `generate` still wins, for tests)", () => {
    const x = readFileSync(new URL("./entry-meta-extract.ts", import.meta.url), "utf8");
    assert.ok(x.includes('d.generate ?? (await import("./entry-meta-generate.js")).generateDocumentReading'));
    assert.ok(!x.includes("defaultSummaryGenerator"));
  });
});
