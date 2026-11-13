import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { loadExecutorRegistry } from "../executors/executor-registry.js";
import { dispatchStep } from "./dispatch.js";
import { catalogLines, fillStep, questCatalog } from "./quest-catalog.js";
import { requiredOfSchema, requiredOfTools } from "./tool-required.js";

// [2026-10-24 02:39 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 DP-5 — Q1 against the tool's OWN required parameters (the 02:29 job: create_excel_file planned ⚡ with neither fileName nor sheets).

const EXCEL = z.object({ fileName: z.string().min(1), sheets: z.array(z.object({ name: z.string() })).min(1), caption: z.string().optional(), mode: z.enum(["a", "b"]).default("a") });

describe("PHASE-0.130 DP-5 — required parameters from the tool schema", () => {
  it("zod object: required = does not accept undefined; optional and defaulted are not", () => {
    assert.deepEqual(requiredOfSchema(EXCEL), ["fileName", "sheets"]);
    assert.deepEqual(requiredOfSchema({ jsonSchema: { required: ["a", 5, "b"] } }), ["a", "b"]);
    assert.deepEqual(requiredOfSchema(null), []);
    assert.deepEqual(requiredOfTools({ create_excel_file: { inputSchema: EXCEL }, get_datetime: { inputSchema: z.object({}) }, x: undefined }), { create_excel_file: ["fileName", "sheets"] });
  });

  it("Q1: a ⚡ step is direct only when EVERY required parameter has an address", () => {
    const base = { proposed: null, executor: "document.sheet.create", tool: "create_excel_file", risk: "R1" as const, allowed: true, known: { slots: new Set<string>(), files: 0, steps: new Set(["tim"]), journal: true }, agentWorker: "writer", required: ["fileName", "sheets"] };
    const partial = dispatchStep({ ...base, inputs: { fileName: "'khach.xlsx'" } });
    assert.deepEqual([partial.mode, partial.why, partial.answers.q1_input], ["agent", "q1_input", false]);
    const full = dispatchStep({ ...base, inputs: { fileName: "'khach.xlsx'", sheets: "stim.out.sheets" } });
    assert.deepEqual([full.mode, full.why], ["direct", null]);
    assert.equal(dispatchStep({ ...base, required: undefined, inputs: { fileName: "'khach.xlsx'" } }).mode, "direct", "unknown required ⇒ only the addresses are checked, as before");
  });

  it("fillStep + the planner catalog: the 02:29 job's step (inputs without sheets) becomes an agent step; the catalog line shows `cần:`", () => {
    const executors = loadExecutorRegistry().executors;
    const catalog = questCatalog(executors, new Set(executors.flatMap((e) => e.cell_tools)));
    const required = { create_excel_file: ["fileName", "sheets"] };
    const bad = fillStep({ id: "create_excel", do: "Tạo file Excel", executor: "document.sheet.create", mode: "direct", tool: "create_excel_file", inputs: { fileName: "'so-sanh.xlsx'" }, in: ["ds"], depends_on: ["tim"] }, 2, catalog, { required })!;
    assert.deepEqual([bad.mode, bad.dispatch?.why, bad.review, bad.agent.max_steps], ["agent", "q1_input", true, 6]);
    const good = fillStep({ id: "create_excel", do: "Tạo file Excel", executor: "document.sheet.create", mode: "direct", tool: "create_excel_file", inputs: { fileName: "'so-sanh.xlsx'", sheets: "stim.out.sheets" }, depends_on: ["tim"] }, 2, catalog, { required })!;
    assert.deepEqual([good.mode, good.dispatch?.why], ["direct", null]);
    assert.match(catalogLines(catalog, true, required), /document\.sheet\.create \|[^\n]*\| cần: fileName, sheets/);
    assert.doesNotMatch(catalogLines(catalog, false, required), /cần:/);
  });
});
