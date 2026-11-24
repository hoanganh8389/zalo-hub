import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { Hono } from "hono";
import { bootWpTest, json, type WpTestContext } from "../wp-surface/wp-test-harness.js";
import type { WpEnv } from "../wp-surface/middleware.js";

/**
 * Owner decision 2026-10-05: the cell self-checks its live tool catalog against the contract fixture
 * (src/contracts/catalog-selfcheck.ts). Mutations run on in-memory copies / a temp dir - no real file is touched.
 */
let ctx: WpTestContext;
const auth = { authorization: "Bearer test-cell-secret" };
type Mod = typeof import("./catalog-selfcheck.js");
type Catalog = import("../agent/tools/tool-catalog-export.js").ToolCatalog;
let M: Mod;
let live: Catalog;
let fixture: Record<string, any>;
let fixtureDir: string;

before(async () => {
  ctx = await bootWpTest();
  M = await import("./catalog-selfcheck.js");
  const { buildToolCatalog } = await import("../agent/tools/tool-catalog-export.js");
  const { catalogDir } = await import("../../contracts/checksum.js");
  fixtureDir = catalogDir();
  live = buildToolCatalog("zh-test-1");
  fixture = JSON.parse(fs.readFileSync(path.join(fixtureDir, "cell-tool-catalog.json"), "utf8"));
});
after(async () => {
  await ctx.close();
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const failedIds = (r: { checks: Array<{ id: string; ok: boolean }> }): string[] => r.checks.filter((c) => !c.ok).map((c) => c.id);

describe("runCatalogSelfCheck", () => {
  it("is ok on the live catalog + shipped fixture", () => {
    const r = M.runCatalogSelfCheck();
    assert.deepEqual(failedIds(r), []);
    assert.equal(r.ok, true);
    assert.equal(r.contract, "cell-tool-catalog@1");
    assert.match(r.catalog_rev, /^sha256:[0-9a-f]{64}$/);
    for (const id of ["a_", "b_", "c_", "d_", "e_", "f_", "g_", "h_", "i_"]) assert.ok(r.checks.some((c) => c.id.startsWith(id)), id);
  });

  it("(a) a different contract id in the fixture is detected", () => {
    const f = clone(fixture);
    f.contract = "cell-tool-catalog@2";
    assert.deepEqual(failedIds(M.runCatalogSelfCheck({ fixture: f })), ["a_contract_id"]);
  });

  it("(b) a tool with an extra or a missing key is detected", () => {
    const c = clone(live);
    (c.tools[0] as any).extra = 1;
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: c })).includes("b_tool_keys"));
    const d = clone(live);
    delete (d.tools[1] as any).unit;
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: d })).includes("b_tool_keys"));
  });

  it("(c) a foreign capability is detected; an owner_agent.<mode> prefix is fine", () => {
    const c = clone(live);
    c.tools[0]!.capability = "teleport";
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: c })).includes("c_capability_in_vocabulary"));
    const d = clone(live);
    d.tools[0]!.capability = "owner_agent.whatever";
    assert.ok(!failedIds(M.runCatalogSelfCheck({ catalog: d })).includes("c_capability_in_vocabulary"));
  });

  it("(d) an injected forbidden key anywhere (deep) is detected", () => {
    const c = clone(live);
    (c.tools[2]!.limits as any).Tenant = 1;
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: c })).includes("d_forbidden_keys"));
    const d = clone(live);
    (d.groups[0] as any).price = 5;
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: d })).includes("d_forbidden_keys"));
  });

  it("(e) a missing tool, a duplicated mcp_site and an unknown tool are detected", () => {
    const missing = clone(live);
    missing.tools = missing.tools.filter((t) => t.key !== "create_image");
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: missing })).includes("e_tool_set"));
    const dup = clone(live);
    dup.tools.push(clone(dup.tools.find((t) => t.key === "mcp_site")!));
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: dup })).includes("e_tool_set"));
    const noMcp = clone(live);
    noMcp.tools = noMcp.tools.filter((t) => t.key !== "mcp_site");
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: noMcp })).includes("e_tool_set"));
    const extra = clone(live);
    extra.tools.push({ ...clone(extra.tools[0]!), key: "ghost_tool" });
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: extra })).includes("e_tool_set"));
  });

  it("(f) a malformed catalog_rev is detected", () => {
    const c = clone(live);
    c.catalog_rev = "sha256:xyz";
    assert.ok(failedIds(M.runCatalogSelfCheck({ catalog: c })).includes("f_catalog_rev"));
  });

  it("(g) a key the cell enforces but the contract lacks is detected", () => {
    const f = clone(fixture);
    f.capability_vocabulary = (f.capability_vocabulary as string[]).filter((k) => k !== "poll");
    assert.ok(failedIds(M.runCatalogSelfCheck({ fixture: f })).includes("g_enforced_keys_in_vocabulary"));
    const p = clone(fixture);
    p.capability_prefixes = [];
    assert.ok(failedIds(M.runCatalogSelfCheck({ fixture: p })).includes("g_enforced_keys_in_vocabulary"));
  });

  it("(h) a quota_reached entry that does not parse or does not decide quota_reached is detected", () => {
    const bad = clone(fixture);
    bad.quota_reached_snapshot.entry = { allowed: "no" };
    assert.ok(failedIds(M.runCatalogSelfCheck({ fixture: bad })).includes("h_quota_reached_snapshot"));
    const wrong = clone(fixture);
    wrong.quota_reached_snapshot.entry = { allowed: false, reason: "plan_excludes_tool" };
    assert.ok(failedIds(M.runCatalogSelfCheck({ fixture: wrong })).includes("h_quota_reached_snapshot"));
    const open = clone(fixture);
    open.quota_reached_snapshot.capability = "poll";
    assert.ok(!failedIds(M.runCatalogSelfCheck({ fixture: open })).includes("h_quota_reached_snapshot"));
  });

  it("(i) a hand-edited fixture file (tampered checksum) is detected", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-selfcheck-"));
    try {
      for (const f of fs.readdirSync(fixtureDir)) fs.copyFileSync(path.join(fixtureDir, f), path.join(tmp, f));
      assert.deepEqual(failedIds(M.runCatalogSelfCheck({ fixtureDir: tmp })), []);
      fs.appendFileSync(path.join(tmp, "cell-tool-catalog.json"), "\n ");
      assert.deepEqual(failedIds(M.runCatalogSelfCheck({ fixtureDir: tmp })), ["i_fixture_checksum"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("never throws on a malformed / missing fixture or a broken catalog; failing checks are data", () => {
    for (const fx of [null, 42, "x", [], {}, { contract: 1, tool_keys: "a", capability_vocabulary: {}, quota_reached_snapshot: 3 }]) {
      const r = M.runCatalogSelfCheck({ fixture: fx });
      assert.equal(r.ok, false);
      assert.ok(Array.isArray(r.checks) && r.checks.length > 0);
    }
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-selfcheck-empty-"));
    try {
      const r = M.runCatalogSelfCheck({ fixtureDir: empty });
      assert.equal(r.ok, false);
      assert.ok(failedIds(r).includes("fixture_readable"));
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
    const garbage = { tools: [null, 3, "x"], catalog_rev: 5 } as unknown as Catalog;
    assert.equal(M.runCatalogSelfCheck({ catalog: garbage }).ok, false);
  });

  it("output carries no tenant data (only ids, details, rev)", () => {
    const r = M.runCatalogSelfCheck();
    assert.deepEqual(Object.keys(r).sort(), ["catalog_rev", "checks", "contract", "ok"]);
    assert.ok(!/tenant|key_id|secret/i.test(JSON.stringify(r)));
  });
});

describe("cache + payloads", () => {
  it("summary is cached for 60 s and recomputed after", () => {
    M.resetCatalogSelfCheckCache();
    const a = M.cachedCatalogSelfCheck(1_000_000);
    assert.equal(M.cachedCatalogSelfCheck(1_000_000 + 59_000), a);
    assert.notEqual(M.cachedCatalogSelfCheck(1_000_000 + 60_000), a);
    const s = M.catalogSelfCheckSummary();
    assert.match(s.catalog_rev, /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(s.catalog_selfcheck, { ok: true, failed: [] });
  });

  it("GET /wp/contracts/selfcheck needs service auth (no tenant) and returns the full result", async () => {
    assert.equal((await ctx.app.request("/wp/contracts/selfcheck")).status, 401);
    assert.equal((await ctx.app.request("/wp/contracts/selfcheck", { headers: { authorization: "Bearer wrong" } })).status, 401);
    const res = await ctx.app.request("/wp/contracts/selfcheck", { headers: auth });
    assert.equal(res.status, 200);
    const b = await json<{ ok: boolean; contract: string; catalog_rev: string; checks: unknown[] }>(res);
    assert.equal(b.ok, true);
    assert.equal(b.contract, "cell-tool-catalog@1");
    assert.equal(b.checks.length, 11);
  });

  it("/wp/health carries catalog_rev + catalog_selfcheck summary", async () => {
    const h = await json<{ catalog_rev: string; catalog_selfcheck: { ok: boolean; failed: string[] } }>(await ctx.app.request("/wp/health", { headers: auth }));
    assert.match(h.catalog_rev, /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(h.catalog_selfcheck, { ok: true, failed: [] });
  });

  it("the cell -> Hub cell-ping body carries catalog_rev + catalog_selfcheck", async () => {
    const { makeHubPingRoutes } = await import("../wp-surface/routes/hub-ping.js");
    let sent: Record<string, unknown> | null = null;
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/zalo-hub/cell-ping")) {
        sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ ok: true, nonce: "n1" }), { status: 200 });
      }
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    const app = new Hono<WpEnv>().route("/wp", makeHubPingRoutes(() => fake));
    await app.request("/wp/hub-ping", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ nonce: "n1" }) });
    assert.ok(sent);
    const body = sent as Record<string, unknown>;
    assert.match(String(body.catalog_rev), /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(body.catalog_selfcheck, { ok: true, failed: [] });
  });
});

describe("boot hook", () => {
  it("logs `catalog_selfcheck ok` / `fail` with failing ids and never throws", async () => {
    const { bootCatalogSelfCheck } = await import("./catalog-selfcheck-boot.js");
    const lines: Array<{ lvl: string; o: any; m: string }> = [];
    const log = { info: (o: object, m: string) => lines.push({ lvl: "info", o, m }), warn: (o: object, m: string) => lines.push({ lvl: "warn", o, m }) };
    assert.equal(bootCatalogSelfCheck(log)?.ok, true);
    assert.equal(lines[0]!.m, "catalog_selfcheck ok");
    const failing = () => M.runCatalogSelfCheck({ fixture: { contract: "x" } });
    assert.equal(bootCatalogSelfCheck(log, failing)?.ok, false);
    assert.equal(lines[1]!.lvl, "warn");
    assert.equal(lines[1]!.m, "catalog_selfcheck fail");
    assert.ok((lines[1]!.o.failed as string[]).includes("a_contract_id"));
    assert.equal(bootCatalogSelfCheck(log, () => { throw new Error("boom"); }), null);
    assert.equal(lines[2]!.m, "catalog_selfcheck fail");
    const loud = { info: () => { throw new Error("log down"); }, warn: () => { throw new Error("log down"); } };
    assert.doesNotThrow(() => bootCatalogSelfCheck(loud, failing));
  });
});
