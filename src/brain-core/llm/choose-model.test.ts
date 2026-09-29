import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allowedFallbacks, chooseModel } from "./choose-model.js";
import { isAllowed } from "./model-allowed.js";
import { outputCap } from "./output-cap.js";

const deny = { mode: "deny_prefixes" as const, prefixes: ["openai/gpt-5", "anthropic/claude-3-opus"] };
const purpose = { primary: "openai/gpt-4o-mini", fallback: ["openai/gpt-5.1", "deepseek/deepseek-chat"], no_fallback: false, reasoning: "low" as const, max_tokens: 1500 };

describe("isAllowed (C-1 model_policy)", () => {
  it("deny_prefixes chặn openai/gpt-5*, không phân biệt hoa thường; allow_list; all; rỗng", () => {
    assert.equal(isAllowed("openai/gpt-5.6-luna", deny), false);
    assert.equal(isAllowed("OpenAI/GPT-5", deny), false);
    assert.equal(isAllowed("openai/gpt-4o-mini", deny), true);
    assert.equal(isAllowed("a/b", { mode: "allow_list", models: ["A/B"] }), true);
    assert.equal(isAllowed("a/c", { mode: "allow_list", models: ["a/b"] }), false);
    assert.equal(isAllowed("x/y", { mode: "all" }), true);
    assert.equal(isAllowed("", { mode: "all" }), false);
    assert.equal(isAllowed("x/y", null), true);
  });
});

describe("chooseModel (C-2 thứ tự)", () => {
  it("1. model agent được phép", () =>
    assert.deepEqual(chooseModel({ agentModel: "deepseek/deepseek-chat", purpose, policy: deny, cellDefault: "c/d" }), { ok: true, model: "deepseek/deepseek-chat", source: "agent" }));
  it("2. agent bị chặn ⇒ primary", () =>
    assert.deepEqual(chooseModel({ agentModel: "openai/gpt-5.6-luna", purpose, policy: deny, cellDefault: "c/d" }), { ok: true, model: "openai/gpt-4o-mini", source: "purpose_primary" }));
  it("3. primary bị chặn ⇒ fallback đầu tiên ĐƯỢC PHÉP (bỏ gpt-5.1)", () =>
    assert.deepEqual(chooseModel({ purpose: { ...purpose, primary: "openai/gpt-5-mini" }, policy: deny, cellDefault: "c/d" }), { ok: true, model: "deepseek/deepseek-chat", source: "purpose_fallback" }));
  it("no_fallback ⇒ bỏ bước 3, rơi về model cell", () =>
    assert.deepEqual(chooseModel({ purpose: { ...purpose, primary: "openai/gpt-5-mini", no_fallback: true }, policy: deny, cellDefault: "c/d" }), { ok: true, model: "c/d", source: "cell_default" }));
  it("4. không có platform config ⇒ model cell", () =>
    assert.deepEqual(chooseModel({ purpose: null, policy: deny, cellDefault: "google/gemini-2.0-flash-001" }), { ok: true, model: "google/gemini-2.0-flash-001", source: "cell_default" }));
  it("5. không gì được phép ⇒ model_not_allowed + danh sách đã thử", () => {
    const r = chooseModel({ agentModel: "openai/gpt-5", purpose: { ...purpose, primary: "openai/gpt-5-mini", fallback: ["openai/gpt-5.1"] }, policy: deny, cellDefault: "openai/gpt-5-nano" });
    assert.equal(r.ok, false);
    assert.deepEqual(!r.ok && r.tried, ["openai/gpt-5", "openai/gpt-5-mini", "openai/gpt-5.1", "openai/gpt-5-nano"]);
  });
  it("allowedFallbacks: bỏ model đã chọn và model bị chặn; no_fallback ⇒ []", () => {
    assert.deepEqual(allowedFallbacks("openai/gpt-4o-mini", purpose, deny), ["deepseek/deepseek-chat"]);
    assert.deepEqual(allowedFallbacks("deepseek/deepseek-chat", purpose, deny), []);
    assert.deepEqual(allowedFallbacks("x", { ...purpose, no_fallback: true }, deny), []);
  });
});

describe("outputCap (A1.4)", () => {
  it("min của các nguồn có giá trị; null/undefined/0 bỏ qua; không nguồn nào ⇒ undefined", () => {
    assert.equal(outputCap(2048, 1500, 8192), 1500);
    assert.equal(outputCap(2048, null, 1024), 1024);
    assert.equal(outputCap(undefined, null, null), undefined);
    assert.equal(outputCap(4096, undefined, 0), 4096);
    assert.equal(outputCap(Number.NaN, 700), 700);
  });
});
