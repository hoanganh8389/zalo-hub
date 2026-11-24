import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { executorState, recipeState } from "./registry-state.js";
import { builtinSkillRows, buildRegistryView, modeHintOf, registryViewProblems, registryViewSchema } from "./ops-registry.js";
import { loadExecutorRegistry } from "../executors/executor-registry.js";

// [2026-10-23 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W2-3 — row states from real sources (AC-19), built-in skill rows, the site's 1.0.0 view unchanged.

const EX = loadExecutorRegistry().executors;
const ex = (id: string) => EX.find((e) => e.id === id)!;
const SRC = { disabled: new Set<string>(), connected: new Set(["gmail", "facebook"]), composioOn: true, modes: new Set(["notebook", "sales", "content"]) };

describe("PHASE-0.130 W2-3 — registry row states", () => {
  it("available · not_connected (toolkit with no ACTIVE connection) · composio off · disabled (every cell tool off) · degraded · no_permission (mode)", () => {
    assert.equal(executorState(ex("document.write.create"), SRC).state, "available");
    assert.equal(executorState(ex("gmail.send"), SRC).state, "available");
    assert.deepEqual(executorState(ex("drive.find"), SRC), { state: "not_connected", reason: "connector:googledrive", fix: "panel:connect" });
    assert.deepEqual(executorState(ex("gmail.list"), { ...SRC, composioOn: false }).reason, "composio:off");
    const off = { ...SRC, disabled: new Set(["create_word_document", "create_markdown_file", "create_html_file", "create_text_file"]) };
    assert.deepEqual(executorState(ex("document.write.create"), off), { state: "disabled", reason: "cell_tool:create_word_document", fix: "cell:/tools#create_word_document" });
    assert.equal(executorState(ex("document.write.create"), { ...SRC, disabled: new Set(["create_word_document"]) }).state, "available", "one sibling tool still on ⇒ available");
    assert.equal(executorState({ ...ex("web.search.run"), status: "degraded" }, SRC).state, "degraded");
    const moded = EX.find((e) => e.mode && !SRC.modes.has(e.mode));
    if (moded) assert.equal(executorState(moded, SRC).state, "no_permission");
  });

  it("a recipe is available only when every step is; else its first failing step names the reason", () => {
    const st = (id: string) => executorState(ex(id), SRC);
    assert.deepEqual(recipeState([{ n: 1, executor: "web.search.run" }, { n: 2, executor: "document.write.create" }], st), { state: "available", reason: null, fix: null });
    assert.deepEqual(recipeState([{ n: 1, executor: "drive.find" }, { n: 2, executor: "notebook.remember" }], st), { state: "not_connected", reason: "step:1:connector:googledrive", fix: "panel:connect" });
    assert.equal(recipeState([{ n: 1, executor: "no.such.thing" }], () => undefined).reason, "step:1:executor_missing");
  });

  it("mode hint: research / extraction / making ⇒ agent; one-call executors ⇒ direct", () => {
    assert.equal(modeHintOf(ex("web.search.run")), "agent");
    assert.equal(modeHintOf(ex("journal.entry.record")), "direct");
    assert.equal(modeHintOf(ex("zalo.poll.create")), "direct");
  });

  it("built-in skill rows: 68, source builtin_skill, workflow kind, scenario + stage + steps; with states each has one", () => {
    const rows = builtinSkillRows((id) => (EX.find((e) => e.id === id) ? executorState(ex(id), SRC) : undefined));
    assert.equal(rows.length, 68);
    assert.ok(rows.every((r) => r.source === "builtin_skill" && r.work_kind === "workflow" && r.scenario && r.stage && (r.steps?.length ?? 0) >= 2 && r.state));
    assert.equal(rows.find((r) => r.id === "builtin:drive.find_and_note")?.state, "not_connected");
  });

  it("the cell-only view without options is the 1.0.0 one (no new keys); with builtinSkills it still parses and keeps its rules", async () => {
    const plain = await buildRegistryView(null);
    assert.equal(plain.contract, "registry-view@1.0.0");
    assert.ok(plain.rows.every((r) => !("state" in r) && !("mode_hint" in r) && r.source !== "builtin_skill"));
    assert.equal("builtin_skill" in plain.sources, false);
    assert.equal("account_id" in plain, false);
    const rich = await buildRegistryView(null, { builtinSkills: true, states: true });
    assert.equal(registryViewSchema.safeParse(rich).success, true);
    assert.deepEqual(registryViewProblems(rich), []);
    assert.equal(rich.sources.builtin_skill, 68);
  });
});
