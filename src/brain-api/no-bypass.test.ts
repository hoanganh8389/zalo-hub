/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 12:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B2 (doc 20 §1, DoD 4) — no cell code outside src/brain-api/ may spell a journal tool name as a
// string: every `journal.*` call goes through brainApi. Data / allowlist files that only NAME the tools are listed below with the reason.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it } from "node:test";

const SRC = join(import.meta.dirname, "..");
/** files that only name the tools in DATA (never a tools/call) — each with why */
const ALLOW: Record<string, string> = {
  "brain-core/mcp/site-tools.ts": "CELL_SYSTEM_MCP_TOOLS: names the model never sees (data)",
  "jobs/plan-v2.ts": "RECONCILE: the reconcile tool of an output schema (data)",
  "skills/builtin-skills.data.ts": "built-in skill data: capability / executor names",
};
// [2026-10-24 06:13 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 — + the two 0.133 journal doors (meta.set · evidence.record) and the vault doors
const RE = /["'](journal\.(find|get|record|void|file|derive|mirror|summarize|deliver|purge|meta\.set|evidence\.record)|vault\.(get|materialize|revision))\b/;

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "brain-api" && dir === SRC) continue;
      yield* walk(p);
    } else if (p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith(".d.ts")) yield p;
  }
}

describe("brain-api — no bypass (S131-B2)", () => {
  it("no string `journal.<tool>` outside src/brain-api/ except the allowlisted data files", () => {
    const hits: string[] = [];
    for (const f of walk(SRC)) {
      const rel = relative(SRC, f).split(sep).join("/");
      if (ALLOW[rel]) continue;
      const lines = readFileSync(f, "utf8").split(/\r?\n/);
      lines.forEach((l, i) => {
        if (RE.test(l)) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
    assert.deepEqual(hits, [], `journal.* called outside brain-api:\n${hits.join("\n")}`);
  });

  it("the allowlist names only files that exist and that still carry the string (no stale exceptions)", () => {
    for (const rel of Object.keys(ALLOW)) {
      const text = readFileSync(join(SRC, rel), "utf8");
      assert.ok(RE.test(text), `${rel} no longer names a journal tool — drop it from ALLOW`);
    }
  });
});
