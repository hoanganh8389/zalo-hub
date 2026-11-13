// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-C1 (D141-4) — writes `domain` (16 lĩnh vực của tool-scope@1) into every contracts/executors/*.json, right after `group`.
// Rule: the domain of the executor's FIRST cell tool in tool-scope.data.ts (one source with the scope gate), else GROUP_TO_DOMAIN[group]. Idempotent; `--check` fails on drift.
// Run: node --import tsx --import ./scripts/test-preload.mjs scripts/migrate-executor-domain.ts [--check]
import fs from "node:fs";
import { TOOL_SCOPE } from "../src/agent/tools/tool-scope.data.js";
import { GROUP_TO_DOMAIN } from "../src/agent/tools/tool-scope-rules.js";

const DIR = "contracts/executors";
const check = process.argv.includes("--check");
let changed = 0;
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith(".json")).sort()) {
  const p = `${DIR}/${f}`;
  const raw = fs.readFileSync(p, "utf8");
  const j = JSON.parse(raw) as Record<string, unknown> & { group: string; cell_tools?: string[] };
  const fromTool = (j.cell_tools ?? []).map((t) => TOOL_SCOPE[t]?.domain).find(Boolean);
  const domain = fromTool ?? GROUP_TO_DOMAIN[j.group];
  if (!domain) throw new Error(`${f}: no domain for group ${j.group}`);
  if (j.domain === domain) continue;
  changed += 1;
  if (check) {
    console.log(`DRIFT ${f}: domain ${String(j.domain)} ≠ ${domain}`);
    continue;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(j)) {
    if (k === "domain") continue;
    out[k] = v;
    if (k === "group") out.domain = domain;
  }
  fs.writeFileSync(p, JSON.stringify(out, null, 2) + (raw.endsWith("\n") ? "\n" : ""));
}
console.log(check ? (changed ? `FAIL ${changed} executor(s) drift` : "PASS executor domain in sync") : `ok ${changed} written`);
if (check && changed) process.exit(1);
