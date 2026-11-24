import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.116 T116-LB* — Composio connections belong to a PERSON (Lane B §5). Route level against a FAKE Composio that, like the real one,
 * lets a connected account be used only by the user_id that created it. Mode `compat` (the default).
 */
// [2026-10-16 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2

const REF_A = "a".repeat(64);
const REF_B = "b".repeat(64);

let ctx: WpTestContext;
const owners = new Map<string, { uid: string; toolkit: string }>();
const execs: { user: string; ca: string }[] = [];
let seq = 0;

const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fakeComposio(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [] });
  if (path === "/auth_configs" && init.method === "POST") return reply(201, { toolkit: body.toolkit, auth_config: { id: `ac_${(body.toolkit as { slug: string }).slug}` } });
  if (path === "/connected_accounts/link") {
    const id = `ca_scope${++seq}xyz`;
    owners.set(id, { uid: String(body.user_id), toolkit: String(body.auth_config_id ?? "").replace("ac_", "") });
    return reply(201, { link_token: "lt", redirect_url: `https://connect.composio.dev/link/${id}`, expires_at: "2026-10-17T00:00:00Z", connected_account_id: id });
  }
  if (path === "/connected_accounts" && init.method === "GET") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    const items = owners.get(id)?.uid === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, status_reason: null, toolkit: { slug: owners.get(id)?.toolkit } }] : [];
    return reply(200, { items, total_items: items.length, total_pages: 1, current_page: 1 });
  }
  if (path.startsWith("/connected_accounts/") && init.method === "DELETE") return reply(200, { success: true });
  if (path.startsWith("/tools/execute/")) {
    const ca = String(body.connected_account_id);
    if (owners.get(ca)?.uid !== body.user_id) return reply(403, { error: { message: "not owned", code: 403, slug: "forbidden", status: 403 } });
    execs.push({ user: String(body.user_id), ca });
    return reply(200, { data: { messages: [] }, error: null, successful: true });
  }
  return reply(404, { error: { message: "no route", code: 404, slug: "nf", status: 404 } });
}

async function call(keyId: number, method: string, path: string, body?: unknown, who: { ref?: string; admin?: boolean } = {}) {
  const extra: Record<string, string> = {};
  if (who.ref) extra["x-bizcity-user-ref"] = who.ref;
  if (who.admin) extra["x-bizcity-admin"] = "1";
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(keyId, extra), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, any> };
}

async function connect(keyId: number, toolkit: string, ref: string, admin = false): Promise<string> {
  const r = await call(keyId, "POST", "/connect", { toolkit, callback_url: "https://shop.example.vn/wp-admin/" }, { ref, admin });
  assert.equal(r.status, 201, r.text);
  const id = String(r.json.connected_account_id);
  const f = await call(keyId, "POST", "/refresh", { connected_account_id: id }, { ref, admin });
  assert.equal(f.json.status, "ACTIVE", f.text);
  return id;
}

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fakeComposio);
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(null);
  await ctx.close();
});

describe("PHASE-0.116 Lane B — Composio per person", () => {
  it("LB-1 a person's Gmail is created under THEIR Composio user and becomes their default", async () => {
    const id = await connect(101, "gmail", REF_A);
    assert.equal(owners.get(id)?.uid, `bzc_t101_u${REF_A.slice(0, 16)}`);
    const st = await call(101, "GET", "/status", undefined, { ref: REF_A });
    const conn = st.json.toolkits.find((t: any) => t.toolkit === "gmail").connections[0];
    assert.equal(conn.mine, true);
    assert.equal(conn.default, true);
    assert.equal(conn.scope, "user");
  });

  it("LB-2 another person (and a caller with no ref) sees no trace of it, and cannot touch it (404)", async () => {
    const id = await connect(102, "gmail", REF_A);
    for (const who of [{ ref: REF_B }, {}]) {
      const st = await call(102, "GET", "/status", undefined, who);
      assert.equal(st.json.toolkits.find((t: any) => t.toolkit === "gmail").connections.length, 0);
    }
    const del = await call(102, "DELETE", `/connection?id=${id}`, undefined, { ref: REF_B });
    assert.equal(del.status, 404);
    const rf = await call(102, "POST", "/refresh", { connected_account_id: id }, { ref: REF_B });
    assert.equal(rf.status, 404);
  });

  it("LB-3 a read runs on the CALLER's login, never the tenant's newest", async () => {
    const a = await connect(103, "gmail", REF_A);
    const b = await connect(103, "gmail", REF_B);
    execs.length = 0;
    const r = await call(103, "POST", "/read", { op: "gmail.list", input: {} }, { ref: REF_A });
    assert.equal(r.status, 200, r.text);
    assert.equal(execs.at(-1)?.ca, a);
    const r2 = await call(103, "POST", "/read", { op: "gmail.list", input: {} }, { ref: REF_B });
    assert.equal(execs.at(-1)?.ca, b);
    assert.equal(r2.status, 200);
  });

  it("LB-4 no ref in compat = personal toolkits are not for an unknown caller (424), no leak of someone else's login", async () => {
    await connect(104, "gmail", REF_A);
    const r = await call(104, "POST", "/read", { op: "gmail.list", input: {} });
    assert.equal(r.status, 424);
  });

  it("LB-5 two logins: the read asks (409 needs_choice) proposing the default; '2' picks the second", async () => {
    const first = await connect(105, "gmail", REF_A);
    const second = await connect(105, "gmail", REF_A);
    const r = await call(105, "POST", "/read", { op: "gmail.list", input: {} }, { ref: REF_A });
    assert.equal(r.status, 409);
    assert.match(r.text, /needs_choice/);
    const pick = await call(105, "POST", "/read", { op: "gmail.list", input: { connection: "2" } }, { ref: REF_A });
    assert.equal(pick.status, 200, pick.text);
    assert.equal(execs.at(-1)?.ca, second);
    const ok = await call(105, "POST", "/read", { op: "gmail.list", input: { connection: "ok" } }, { ref: REF_A });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(execs.at(-1)?.ca, first);
  });

  it("LB-6 set default moves the slot; only to MY own login", async () => {
    const first = await connect(106, "gmail", REF_A);
    const second = await connect(106, "gmail", REF_A);
    assert.equal((await call(106, "PUT", "/default", { connected_account_id: second }, { ref: REF_B })).status, 404);
    assert.equal((await call(106, "PUT", "/default", { connected_account_id: second }, { ref: REF_A })).status, 200);
    const st = await call(106, "GET", "/status", undefined, { ref: REF_A });
    const rows = st.json.toolkits.find((t: any) => t.toolkit === "gmail").connections;
    assert.equal(rows.find((c: any) => c.id === second).default, true);
    assert.equal(rows.find((c: any) => c.id === first).default, false);
  });

  it("LB-7 removing the default hands the slot to the next login", async () => {
    const first = await connect(107, "gmail", REF_A);
    const second = await connect(107, "gmail", REF_A);
    const del = await call(107, "DELETE", `/connection?id=${first}`, undefined, { ref: REF_A });
    assert.equal(del.status, 200, del.text);
    assert.equal(del.json.default_moved_to, second);
  });

  it("LB-8 the shop's Facebook is admin-only; a staff member with a ref is refused", async () => {
    const r = await call(108, "POST", "/connect", { toolkit: "facebook", callback_url: "https://shop.example.vn/wp-admin/" }, { ref: REF_B });
    assert.equal(r.status, 403);
    assert.equal((await call(108, "POST", "/connect", { toolkit: "facebook", callback_url: "https://shop.example.vn/wp-admin/" }, { ref: REF_A, admin: true })).status, 201);
  });

  it("LB-9 a site that sends no ref can still connect the shop's Facebook (compat), and everyone sees it", async () => {
    const id = await connect(109, "facebook", "");
    assert.equal(owners.get(id)?.uid, "bzc_t109");
    const st = await call(109, "GET", "/status", undefined, { ref: REF_B });
    assert.equal(st.json.toolkits.find((t: any) => t.toolkit === "facebook").connections.length, 1);
  });

  it("LB-10 an admin sees other people's logins masked, with an 8-hex owner, but cannot USE them", async () => {
    const id = await connect(110, "gmail", REF_A);
    const st = await call(110, "GET", "/status?all=1", undefined, { ref: REF_B, admin: true });
    const row = st.json.toolkits.find((t: any) => t.toolkit === "gmail").connections.find((c: any) => c.id === id);
    assert.equal(row.mine, false);
    assert.equal(row.owner, REF_A.slice(0, 8));
    const use = await call(110, "POST", "/read", { op: "gmail.list", input: {} }, { ref: REF_B, admin: true });
    assert.equal(use.status, 424);
  });

  it("LB-11 enforce-style assign: only an admin, only an ownerless login", async () => {
    const id = await connect(111, "gmail", REF_A);
    assert.equal((await call(111, "PUT", "/assign", { connected_account_id: id, owner_user_ref: REF_B }, { ref: REF_B })).status, 403);
    assert.equal((await call(111, "PUT", "/assign", { connected_account_id: id, owner_user_ref: REF_B }, { ref: REF_B, admin: true })).status, 409);
  });
});

describe("PHASE-0.116 S116-LB4 — gmail.send is a personal draft", () => {
  const mail = { kind: "gmail.send", input: { to: "khach@example.com", subject: "Báo giá", text: "Chào anh, em gửi báo giá." } };

  it("LB-12 drafts on MY login, nothing is sent until I approve; only I can see and approve it", async () => {
    const id = await connect(112, "gmail", REF_A);
    execs.length = 0;
    const d = await call(112, "POST", "/actions", mail, { ref: REF_A });
    assert.equal(d.status, 201, d.text);
    assert.equal(execs.length, 0);
    const aid = String(d.json.action.id);
    const other = await call(112, "POST", `/actions/${aid}/approve`, {}, { ref: REF_B });
    assert.equal(other.status, 404);
    assert.equal((await call(112, "GET", "/actions?status=pending", undefined, { ref: REF_B })).json.actions.length, 0);
    assert.equal(execs.length, 0);
    const ok = await call(112, "POST", `/actions/${aid}/approve`, { text: "Đã sửa nội dung" }, { ref: REF_A });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.action.status, "sent");
    assert.equal(execs.at(-1)?.ca, id);
  });

  // [2026-10-17 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-B7 — found on the live site: the owner asked the assistant "does the Facebook login have pages_messaging?" and it
  // answered "Facebook is not connected" although two shop logins were ACTIVE. `facebook.permissions` has no page, so it went down the PERSON path (user-scope rows only);
  // Facebook is the SHOP's login (scope shop, an admin connects it), so a person never has one of their own.
  it("LB-14 facebook.permissions runs on the SHOP's Facebook login for any caller, not on a personal one", async () => {
    const fb = await connect(114, "facebook", REF_A, true);
    execs.length = 0;
    for (const who of [{ ref: REF_A, admin: true }, { ref: REF_B }, {}]) {
      const r = await call(114, "POST", "/read", { op: "facebook.permissions", input: {} }, who);
      assert.equal(r.status, 200, r.text);
      assert.equal(execs.at(-1)?.ca, fb);
    }
  });

  it("LB-15 facebook.permissions with a page uses THAT page's login; with no Facebook login at all it says so (424), not a crash", async () => {
    const none = await call(115, "POST", "/read", { op: "facebook.permissions", input: {} }, { ref: REF_A, admin: true });
    assert.equal(none.status, 424, none.text);
    assert.equal(none.json.code, "not_connected");
  });

  it("LB-16 a person's own Gmail is still NOT usable by facebook.permissions, and facebook.permissions takes no free-form input", async () => {
    await connect(116, "gmail", REF_A);
    const r = await call(116, "POST", "/read", { op: "facebook.permissions", input: {} }, { ref: REF_A });
    assert.equal(r.status, 424, "a Gmail login is not a Facebook login");
    const bad = await call(116, "POST", "/read", { op: "facebook.permissions", input: { evil: "x" } }, { ref: REF_A });
    assert.equal(bad.status, 400, bad.text);
  });

  it("LB-13 no ref ⇒ no draft; login removed after drafting ⇒ approve refused", async () => {
    await connect(113, "gmail", REF_A);
    assert.equal((await call(113, "POST", "/actions", mail, {})).status, 400);
    const d = await call(113, "POST", "/actions", mail, { ref: REF_A });
    assert.equal(d.status, 201, d.text);
    const cid = (await call(113, "GET", "/status", undefined, { ref: REF_A })).json.toolkits.find((t: any) => t.toolkit === "gmail").connections[0].id;
    await call(113, "DELETE", `/connection?id=${cid}`, undefined, { ref: REF_A });
    const r = await call(113, "POST", `/actions/${d.json.action.id}/approve`, {}, { ref: REF_A });
    assert.equal(r.status, 403, r.text);
  });
});
