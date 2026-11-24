/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — MỘT cửa cho "gửi thư Gmail": Composio bật ⇒ tool MCP cũ `gmail.send` không còn trong tay model
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";

let dataDir: string;
let defs: typeof import("./site-tool-definitions.js");
let registry: typeof import("./tool-registry.js");

const mk = (name: string, alias: string): SiteToolDescriptor =>
  ({
    name,
    title: name,
    description: "x",
    inputSchema: { type: "object", properties: { to: { type: "string" } } },
    readOnly: false,
    bizcity: { mode: "channel", group: "action", roles: ["owner"], llmAlias: alias, deprecatedAliasOf: null, confirm: "always" },
  }) as unknown as SiteToolDescriptor;

before(async () => {
  dataDir = setupTestEnv({ COMPOSIO_API_KEY: "test-composio-key" }); // Composio ON for this file
  defs = await import("./site-tool-definitions.js");
  registry = await import("./tool-registry.js");
});
after(() => cleanupTestEnv(dataDir));

describe("S116-L6 one door for sending Gmail", () => {
  it("S1 the pure rule: only gmail.send, only when Composio is on", () => {
    assert.equal(defs.siteToolSuperseded("gmail.send", true), true);
    assert.equal(defs.siteToolSuperseded("gmail.send", false), false, "no Composio ⇒ the old door is the only door");
    assert.equal(defs.siteToolSuperseded("commerce.search_products", true), false, "nothing else is touched");
    assert.deepEqual([...defs.COMPOSIO_SUPERSEDED_SITE_TOOLS], ["gmail.send"]);
  });

  it("S2 with Composio ON the model is not offered gmail.send, but still gets the other site tools", () => {
    const out = defs.siteToolDefinitions([mk("gmail.send", "gmail_send"), mk("staff.notify", "staff_notify")], new Set(registry.TOOL_KEYS)).map((d) => d.key);
    assert.deepEqual(out, ["staff_notify"]);
  });
});
