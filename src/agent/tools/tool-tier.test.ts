import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { parseSiteToolDescriptor, type SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";
import { siteToolVisible, visibleSiteTools } from "./site-tool-visibility.js";
import { TOOL_DEFINITIONS } from "./tool-catalog.js";
import { toolPlatformsOf, toolTierOf } from "./tool-tier.js";

/** PHASE-0.90 S90-T2 - tool tiers: metadata + a pure visibility filter for site tools; no platform branch in the loop (T-T3) */

const tool = (name: string, bizcity: Record<string, unknown> = {}): SiteToolDescriptor =>
  parseSiteToolDescriptor({ name, title: name, description: name, inputSchema: { type: "object", properties: {} }, _meta: { bizcity: { mode: "sales", ...bizcity } } })!;

describe("tool tier metadata (cell tools)", () => {
  it("toolTierOf / toolPlatformsOf: defaults and derivation", () => {
    assert.equal(toolTierOf({}), "cell");
    assert.deepEqual(toolPlatformsOf({}), ["*"]);
    assert.equal(toolTierOf({ platform: "zalo" }), "channel");
    assert.deepEqual(toolPlatformsOf({ platform: "zalo" }), ["zalo"]);
    assert.equal(toolTierOf({ tier: "cell", platform: "zalo" }), "cell", "an explicit tier wins");
    assert.deepEqual(toolPlatformsOf({ platforms: ["messenger", "fb"], platform: undefined }), ["messenger", "fb"]);
  });

  it("every Zalo-port tool of the catalog reads as tier channel on ['zalo']; the rest as tier cell on ['*']", () => {
    const zalo = TOOL_DEFINITIONS.filter((d) => d.platform === "zalo");
    assert.ok(zalo.length >= 20, "the Zalo action tools exist");
    for (const d of zalo) {
      assert.equal(toolTierOf(d), "channel", d.key);
      assert.deepEqual(toolPlatformsOf(d), ["zalo"], d.key);
    }
    for (const d of TOOL_DEFINITIONS.filter((x) => x.platform !== "zalo")) assert.equal(toolTierOf(d), "cell", d.key);
    for (const k of ["add_reaction", "send_file", "tag_member"]) if (TOOL_DEFINITIONS.some((d) => d.key === k)) assert.equal(toolTierOf(TOOL_DEFINITIONS.find((d) => d.key === k)!), "channel", k);
  });
});

describe("visibleSiteTools (site MCP tools by _meta.bizcity tier/platform/scope/roles)", () => {
  const plain = tool("a.plain");
  const zaloOnly = tool("a.zalo_only", { platform: "zalo", tier: "channel" });
  const multi = tool("a.multi", { platform: ["messenger", "fb"] });
  const anywhere = tool("a.anywhere", { platform: "*" });
  const ownerOnly = tool("a.owner", { roles: ["owner"] });
  const thread = tool("a.thread", { scope: "thread" });
  const channelScope = tool("a.channel", { scope: "channel" });
  const all = [plain, zaloOnly, multi, anywhere, ownerOnly, thread, channelScope];
  const names = (v: Parameters<typeof visibleSiteTools>[1]) => visibleSiteTools(all, v).map((d) => d.name);

  it("parses the keys; a bad value is treated as absent", () => {
    assert.deepEqual(zaloOnly.bizcity.platform, ["zalo"]);
    assert.equal(zaloOnly.bizcity.tier, "channel");
    assert.deepEqual(multi.bizcity.platform, ["messenger", "fb"]);
    assert.equal(thread.bizcity.scope, "thread");
    const bad = tool("a.bad", { tier: "weird", scope: 7, roles: 3, platform: {} });
    assert.deepEqual([bad.bizcity.tier, bad.bizcity.scope, bad.bizcity.roles, bad.bizcity.platform], [undefined, undefined, undefined, undefined]);
  });

  it("absent keys ⇒ visible, as today (owner / staff, any platform)", () => {
    assert.ok(siteToolVisible(plain, { role: "owner", platform: "zalo" }));
    assert.ok(siteToolVisible(plain, { role: "staff", platform: undefined }));
    assert.ok(siteToolVisible(plain, { role: "owner", platform: "wp" }));
  });

  it("platform filter: tied tools show only on their platform; unknown platform ⇒ only untied tools", () => {
    assert.deepEqual(names({ role: "owner", platform: "zalo" }), ["a.plain", "a.zalo_only", "a.anywhere", "a.owner", "a.thread", "a.channel"]);
    assert.deepEqual(names({ role: "owner", platform: "messenger" }), ["a.plain", "a.multi", "a.anywhere", "a.owner", "a.thread", "a.channel"]);
    assert.deepEqual(names({ role: "owner" }), ["a.plain", "a.anywhere", "a.owner", "a.thread", "a.channel"]);
  });

  it("roles filter", () => {
    assert.ok(!names({ role: "staff", platform: "zalo" }).includes("a.owner"));
    assert.ok(names({ role: "owner", platform: "zalo" }).includes("a.owner"));
  });

  it("a customer keeps ONLY scope thread (fail closed: no scope ⇒ hidden)", () => {
    assert.deepEqual(names({ role: "customer", platform: "messenger" }), ["a.thread"]);
    assert.deepEqual(names({ role: "customer", platform: "zalo" }), ["a.thread"]);
  });
});

describe("T-T3: the agent loop never branches on a platform", () => {
  it("agent-loop.ts has no `platform ===` / `platform ==` / `.platform` comparison", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, "..", "agent-loop.ts"), "utf8");
    assert.doesNotMatch(src, /platform\s*[!=]==?\s*["']/);
    assert.doesNotMatch(src, /["'](messenger|fb|zalo_oa|tiktok_shop|shopee)["']\s*[!=]==?/);
  });
});
