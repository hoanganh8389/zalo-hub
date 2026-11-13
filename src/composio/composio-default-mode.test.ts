import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.114 (chủ chốt 2026-10-15): the mode of a page the owner selects from now on is `auto` (tự gửi). A page that was already
 * selected keeps what it has; an owner who set a page to manual on purpose is never overridden; `auto` without COMPOSIO_AUTO_SEND starts as a draft.
 */
// [2026-10-15 05:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B12

const KEY = 6643;
const PAGE_NEW = "309638961896174";
const PAGE_OLD = "309638961899999";
let ctx: WpTestContext;
const owners = new Map<string, string>();
let seq = 0;
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fake(url: string, init: { method: string; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [{ id: "ac_f", is_composio_managed: true, status: "ENABLED", toolkit: { slug: "facebook" } }] });
  if (path === "/connected_accounts/link") {
    const id = `ca_def${++seq}xyz`;
    owners.set(id, String(body.user_id));
    return reply(201, { link_token: "l", redirect_url: "https://connect.composio.dev/x", expires_at: "x", connected_account_id: id });
  }
  if (path === "/connected_accounts") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    return reply(200, { items: owners.get(id) === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, toolkit: { slug: "facebook" } }] : [] });
  }
  if (path.startsWith("/tools/execute/")) return reply(200, { data: { data: [PAGE_NEW, PAGE_OLD].map((id) => ({ id, name: `Page ${id.slice(-4)}`, tasks: ["MANAGE"] })) }, error: null, successful: true });
  return reply(404, {});
}

async function call(method: string, path: string, body?: unknown) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(KEY), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}
const modes = async () => Object.fromEntries(((await call("GET", "/status")).json.pages as { page_id: string; automation_mode: string }[]).map((p) => [p.page_id, p.automation_mode]));

let ca = "";
before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key", COMPOSIO_DEFAULT_MODE: "auto", COMPOSIO_AUTO_SEND: "true" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fake);
  const link = await call("POST", "/connect", { toolkit: "facebook", callback_url: "" });
  ca = String(link.json.connected_account_id);
  await call("POST", "/refresh", { connected_account_id: ca });
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  await ctx.close();
});

describe("PHASE-0.114 default mode of a newly selected page", () => {
  it("G1 pure: auto needs COMPOSIO_AUTO_SEND, otherwise it starts as a draft; manual and assisted are untouched", async () => {
    const { bizcityDefaultModeFor } = await import("./composio-service.js");
    assert.equal(bizcityDefaultModeFor("auto", true), "auto");
    assert.equal(bizcityDefaultModeFor("auto", false), "assisted");
    assert.equal(bizcityDefaultModeFor("assisted", true), "assisted");
    assert.equal(bizcityDefaultModeFor("manual", true), "manual");
  });

  it("G2 a newly selected page starts as auto with its cursor at NOW; status says what the default is", async () => {
    const r = await call("PUT", "/facebook/pages", { connected_account_id: ca, page_ids: [PAGE_NEW] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.default_mode, "auto");
    assert.deepEqual(r.json.default_applied, [PAGE_NEW]);
    assert.equal((await modes())[PAGE_NEW], "auto");
    const { bizcityGetConnection } = await import("../channel-hook/channel-store.js");
    const c = await bizcityGetConnection("messenger", PAGE_NEW);
    assert.equal(c?.delivery, "composio");
    const { bizcityGetComposioPage } = await import("./composio-store.js");
    assert.ok(Math.abs(Date.parse((await bizcityGetComposioPage(KEY, PAGE_NEW))?.pollCursor ?? "") - Date.now()) < 5000, "history before the selection is never answered");
    assert.equal((await call("GET", "/status")).json.default_mode, "auto");
  });

  it("G3 selecting again, or adding another page, never touches a page that was already there; a page set to manual on purpose stays manual", async () => {
    assert.equal((await call("PUT", `/pages/${PAGE_NEW}/auto`, { mode: "manual" })).status, 200);
    const r = await call("PUT", "/facebook/pages", { connected_account_id: ca, page_ids: [PAGE_NEW, PAGE_OLD] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.default_applied, [PAGE_OLD], "only the page selected for the first time gets the default");
    const m = await modes();
    assert.equal(m[PAGE_NEW], "manual", "the owner's explicit choice survives a re-selection");
    assert.equal(m[PAGE_OLD], "auto");
  });
});
