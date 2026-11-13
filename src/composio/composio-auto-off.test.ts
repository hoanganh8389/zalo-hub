import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.114 — the SAFE DEFAULT: COMPOSIO_AUTO_SEND is off. "Tự gửi" is refused with a message the owner can act on, "tự soạn nháp" works,
 * and the status tells the screen so it can grey the option out. A second file because the env is read once per process.
 */
// [2026-10-15 08:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B10

const KEY = 5521;
const PAGE = "209638961896174";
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
    const id = `ca_off${++seq}xyz`;
    owners.set(id, String(body.user_id));
    return reply(201, { link_token: "l", redirect_url: "https://connect.composio.dev/x", expires_at: "x", connected_account_id: id });
  }
  if (path === "/connected_accounts") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    return reply(200, { items: owners.get(id) === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, toolkit: { slug: "facebook" } }] : [] });
  }
  if (path.startsWith("/tools/execute/")) return reply(200, { data: { data: [{ id: PAGE, name: "Page", tasks: ["MANAGE"] }] }, error: null, successful: true });
  return reply(404, {});
}

async function call(method: string, path: string, body?: unknown) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(KEY), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key", COMPOSIO_POLL: "auto" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fake);
  const link = await call("POST", "/connect", { toolkit: "facebook", callback_url: "" });
  const ca = String(link.json.connected_account_id);
  await call("POST", "/refresh", { connected_account_id: ca });
  assert.equal((await call("PUT", "/facebook/pages", { connected_account_id: ca, page_ids: [PAGE] })).status, 200);
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  await ctx.close();
});

describe("PHASE-0.114 safe default", () => {
  it("F1 status says auto-send is off; 'auto' is refused with an actionable hint; 'assisted' works", async () => {
    const st = await call("GET", "/status");
    assert.equal(st.json.auto_send_enabled, false);
    assert.equal(st.json.poll_enabled, true);
    const auto = await call("PUT", `/pages/${PAGE}/auto`, { mode: "auto" });
    assert.equal(auto.status, 403);
    assert.equal(auto.json.code, "auto_send_disabled");
    assert.match(String(auto.json.hint), /COMPOSIO_AUTO_SEND/);
    assert.equal((await call("PUT", `/pages/${PAGE}/auto`, { mode: "assisted" })).status, 200);
    const pages = (await call("GET", "/status")).json.pages as { page_id: string; automation_mode: string }[];
    assert.equal(pages.find((p) => p.page_id === PAGE)?.automation_mode, "assisted");
  });

  it("F2 a hand-written 'send' draft still waits for a person; 'auto' mode never downgrades silently into a send", async () => {
    const { bizcityComposioDeliverReply } = await import("./composio-service.js");
    const r = await bizcityComposioDeliverReply(KEY, PAGE, "24681357", "Dạ còn hàng ạ", "Còn hàng không?", "auto");
    assert.equal(r.kind, "drafted", "auto + AUTO_SEND off ⇒ a draft, never a send");
  });
});
