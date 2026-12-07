import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { catalogDir } from "../../../contracts/checksum.js";
import { bootWpTest, json, type WpTestContext } from "../wp-test-harness.js";

/**
 * PHASE-0.89 S89-C1/C2 (doc 10 §2, §3, §6 C1) - `GET /wp/tools/catalog` against the shared contract fixture
 * contracts/fixtures/catalog/cell-tool-catalog.json.
 */
let ctx: WpTestContext;
const auth = { authorization: "Bearer test-cell-secret" };
type Tool = Record<string, unknown> & { key: string; capability: string; limits: Record<string, number>; provider_ready: boolean };
type Catalog = { contract: string; cell_id: string; catalog_rev: string; generated_at: string; groups: Array<{ key: string; label: string }>; tools: Tool[] };

const fixture = JSON.parse(fs.readFileSync(path.join(catalogDir(), "cell-tool-catalog.json"), "utf8")) as {
  response: Record<string, unknown>;
  capability_vocabulary: string[];
  capability_prefixes: string[];
  tool_keys: string[];
  forbidden_anywhere: string[];
};

before(async () => {
  ctx = await bootWpTest();
});
after(async () => {
  await ctx.close();
});

const get = async (): Promise<Catalog> => json<Catalog>(await ctx.app.request("/wp/tools/catalog", { headers: auth }));

function* deepKeysAndStrings(v: unknown): Generator<{ key?: string; str?: string }> {
  if (Array.isArray(v)) for (const x of v) yield* deepKeysAndStrings(x);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      yield { key: k };
      yield* deepKeysAndStrings(x);
    }
  } else if (typeof v === "string") yield { str: v };
}

describe("GET /wp/tools/catalog (cell-tool-catalog@1)", () => {
  it("needs the service secret, but NO tenant header", async () => {
    assert.equal((await ctx.app.request("/wp/tools/catalog")).status, 401);
    assert.equal((await ctx.app.request("/wp/tools/catalog", { headers: { authorization: "Bearer wrong" } })).status, 401);
    const ok = await ctx.app.request("/wp/tools/catalog", { headers: auth });
    assert.equal(ok.status, 200);
  });

  it("response keys equal the fixture's; contract + cell_id + shaped catalog_rev + offset timestamp", async () => {
    const c = await get();
    assert.deepEqual(Object.keys(c).sort(), Object.keys(fixture.response).sort());
    assert.equal(c.contract, "cell-tool-catalog@1");
    assert.equal(c.cell_id, "zh-test-1");
    assert.match(c.catalog_rev, /^sha256:[0-9a-f]{64}$/);
    assert.match(c.generated_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    const groupKeys = (fixture.response.groups as Array<{ key: string }>).map((g) => g.key);
    assert.deepEqual(c.groups.map((g) => g.key), groupKeys);
  });

  // [2026-12-07 11:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q6 — + one kho_read_document row (read-at-save of a saved document, not a model tool)
  it("lists EVERY tool of TOOL_DEFINITIONS once + exactly one mcp_site row + one kho_read_document row, each with exactly the fixture tool keys", async () => {
    const { TOOL_DEFINITIONS } = await import("../../agent/tools/tool-catalog.js");
    const c = await get();
    const keys = c.tools.map((t) => t.key);
    assert.equal(new Set(keys).size, keys.length, "no duplicate row");
    for (const def of TOOL_DEFINITIONS) assert.ok(keys.includes(def.key), def.key);
    assert.equal(c.tools.length, TOOL_DEFINITIONS.length + 2);
    assert.equal(c.tools.filter((t) => t.capability === "kho_read_document").length, 1);
    assert.equal(c.tools.filter((t) => t.capability === "mcp_site").length, 1);
    assert.equal(c.tools.find((t) => t.key === "mcp_site")?.source, "site_mcp");
    for (const t of c.tools) assert.deepEqual(Object.keys(t).sort(), [...fixture.tool_keys].sort(), t.key);
    const groups = new Set(c.groups.map((g) => g.key));
    for (const t of c.tools) assert.ok(groups.has(String(t.group)), `${t.key} group ${String(t.group)}`);
  });

  it("every capability is in the fixture vocabulary or has a fixture prefix", async () => {
    const c = await get();
    for (const t of c.tools) {
      assert.ok(fixture.capability_vocabulary.includes(t.capability) || fixture.capability_prefixes.some((p) => t.capability.startsWith(p)), `${t.key} -> ${t.capability}`);
    }
  });

  it("platform from the tier helpers, roles/modes from the definition", async () => {
    const t = (await get()).tools;
    const by = (k: string) => t.find((x) => x.key === k)!;
    assert.equal(by("kick_member").platform, "zalo");
    assert.deepEqual(by("kick_member").roles, ["owner"]);
    assert.equal(by("get_datetime").platform, null);
    assert.deepEqual(by("biz_sales").modes, ["sales"]);
    assert.equal(by("biz_sales").capability, "owner_agent.sales");
    assert.deepEqual(by("biz_sales").roles, ["owner", "staff"]);
    assert.equal(by("create_image").metered, true);
    assert.equal(by("create_image").unit, "image");
    assert.equal(by("create_word_document").metered, false);
    assert.equal(by("create_word_document").capability, "create_file");
  });

  it("carries nothing of a tenant, a plan or a price anywhere (forbidden_anywhere)", async () => {
    const c = await get();
    for (const hit of deepKeysAndStrings(c)) {
      for (const bad of fixture.forbidden_anywhere) {
        if (hit.key !== undefined) assert.ok(!hit.key.toLowerCase().includes(bad), `key ${hit.key} contains ${bad}`);
        if (hit.str !== undefined) assert.ok(!new RegExp(`\\b${bad}\\b`, "i").test(hit.str), `value "${hit.str}" contains ${bad}`);
      }
    }
  });

  it("limits of create_word_document equal the live /tuning values, and follow a change", async () => {
    const tuning = await import("../../config/runtime-tuning-settings.js");
    const word = (await get()).tools.find((t) => t.key === "create_word_document")!;
    assert.deepEqual(word.limits, {
      files_per_hour: tuning.getTuning("DOCUMENT_MAX_PER_HOUR"),
      max_chars: tuning.getTuning("DOCUMENT_MAX_CHARS"),
      max_rows_per_table: tuning.getTuning("DOCUMENT_MAX_ROWS"),
      max_blocks: tuning.getTuning("DOCUMENT_MAX_BLOCKS"),
    });
    const before = (await get()).catalog_rev;
    await tuning.setTuning("DOCUMENT_MAX_CHARS", 12_345);
    try {
      const after = await get();
      assert.equal(after.tools.find((t) => t.key === "create_word_document")!.limits.max_chars, 12_345);
      assert.notEqual(after.catalog_rev, before);
    } finally {
      await tuning.setTuning("DOCUMENT_MAX_CHARS", null);
    }
    assert.equal((await get()).catalog_rev, before, "back to the old value => back to the old rev");
  });

  it("catalog_rev is stable between two calls and changes with a provider-readiness change", async () => {
    const a = await get();
    const b = await get();
    assert.equal(a.catalog_rev, b.catalog_rev);
    const platform = await import("../../config/runtime-platform-media-settings.js");
    assert.equal(a.tools.find((t) => t.key === "create_voice")!.provider_ready, false);
    await platform.updatePlatformTtsSettings({ provider: "openai-compatible", baseUrl: "https://tts.test", model: "tts-1", apiKey: "sk-tts" });
    const c = await get();
    assert.equal(c.tools.find((t) => t.key === "create_voice")!.provider_ready, true);
    assert.notEqual(c.catalog_rev, a.catalog_rev);
  });
});
