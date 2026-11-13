import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.116 S116-L6 — a Fanpage post goes out WITH its picture, and the owner gets the post's link back.
 * Fake Composio (no network) + a fake for the site's `…/outputs/<cm>/go` redirect.
 */
// [2026-10-17 15:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6

const TENANT = 515;
const PAGE = "100000000000001";
const CM = "cm_" + "ab12".repeat(6);
const GO = `https://shop.example.vn/wp-json/bizcity-twin/v1/outputs/${CM}/go`;

let ctx: WpTestContext;
const execs: { slug: string; args: Record<string, unknown> }[] = [];
const owners = new Map<string, string>();
let seq = 0;
let goAnswer: { status: number; location: string } = { status: 202, location: "" };
const goCalls: string[] = [];
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fakeComposio(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [] });
  if (path === "/auth_configs" && init.method === "POST") return reply(201, { toolkit: body.toolkit, auth_config: { id: `ac_${(body.toolkit as { slug: string }).slug}` } });
  if (path === "/connected_accounts/link") {
    const id = `ca_photo${++seq}xyz`;
    owners.set(id, String(body.user_id));
    return reply(201, { link_token: "lt", redirect_url: `https://connect.composio.dev/link/${id}`, expires_at: "2026-10-18T00:00:00Z", connected_account_id: id });
  }
  if (path === "/connected_accounts" && init.method === "GET") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    const items = owners.get(id) === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, status_reason: null, toolkit: { slug: "facebook" } }] : [];
    return reply(200, { items, total_items: items.length, total_pages: 1, current_page: 1 });
  }
  if (path.startsWith("/tools/execute/")) {
    const slug = path.slice("/tools/execute/".length);
    execs.push({ slug, args: (body.arguments ?? {}) as Record<string, unknown> });
    if (slug === "FACEBOOK_LIST_MANAGED_PAGES") return reply(200, { data: { data: [{ id: PAGE, name: "Trang Hana", category: "Shop", tasks: ["MANAGE"] }] }, error: null, successful: true });
    if (slug === "FACEBOOK_CREATE_PHOTO_POST") return reply(200, { data: { data: { id: "9999", post_id: `${PAGE}_777` } }, error: null, successful: true });
    if (slug === "FACEBOOK_CREATE_POST") return reply(200, { data: { id: `${PAGE}_555` }, error: null, successful: true });
    return reply(200, { data: {}, error: null, successful: true });
  }
  return reply(404, { error: { message: "no route", code: 404, slug: "nf", status: 404 } });
}

async function call(method: string, path: string, body?: unknown) {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(TENANT), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, unknown> };
}

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key" });
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  bizcitySetComposioFetch(fakeComposio);
  const { bizcitySetImageFetch } = await import("./composio-service.js");
  bizcitySetImageFetch(async (u) => {
    goCalls.push(u);
    return goAnswer;
  });
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(TENANT, "inst-photo", "shop.example.vn");
  const c = await call("POST", "/connect", { toolkit: "facebook", callback_url: "https://shop.example.vn/wp-admin/" });
  const id = String(c.json.connected_account_id);
  await call("POST", "/refresh", { connected_account_id: id });
  assert.equal((await call("PUT", "/facebook/pages", { connected_account_id: id, page_ids: [PAGE] })).status, 200);
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("./composio-client.js");
  const { bizcitySetImageFetch } = await import("./composio-service.js");
  bizcitySetComposioFetch(null);
  bizcitySetImageFetch(null);
  await ctx.close();
});

describe("S116-L6 post with a picture + the post link", () => {
  let draft = "";

  it("P1 the picture link must be the site's own output link: another address / path is refused at draft time", async () => {
    for (const bad of ["https://evil.example/x.png", `https://shop.example.vn/wp-content/uploads/${CM}.png`, `http://shop.example.vn/wp-json/bizcity-twin/v1/outputs/${CM}/go`]) {
      const r = await call("POST", "/actions", { kind: "facebook.create_photo_post", input: { page_id: PAGE, text: "Bài", image_url: bad } });
      assert.equal(r.status, 400, bad);
    }
    const ok = await call("POST", "/actions", { kind: "facebook.create_photo_post", input: { page_id: PAGE, text: "Dinh dưỡng để chữa lành", image_url: GO } });
    assert.equal(ok.status, 201, ok.text);
    draft = String((ok.json.action as { id: string }).id);
  });

  it("P2 picture not stored on the site yet (202) ⇒ approve answers image_not_ready, nothing posted, the draft stays", async () => {
    goAnswer = { status: 202, location: "" };
    execs.length = 0;
    const r = await call("POST", `/actions/${draft}/approve`, {});
    assert.equal(r.status, 409, r.text);
    assert.equal(r.json.code, "image_not_ready");
    assert.match(String(r.json.message), /đang được lưu/, "the 202 branch, not a missing tenant host");
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_PHOTO_POST").length, 0);
  });

  it("P3 picture stored (302 → CDN) ⇒ posted with THAT final url, and the view carries the post link", async () => {
    goAnswer = { status: 302, location: "https://cdn.example.vn/2026/10/anh.png" };
    goCalls.length = 0;
    execs.length = 0;
    const r = await call("POST", `/actions/${draft}/approve`, {});
    assert.equal(r.status, 200, r.text);
    const a = r.json.action as { status: string; link: string };
    assert.equal(a.status, "sent");
    assert.equal(a.link, `https://www.facebook.com/${PAGE}_777`, "post_id is preferred over the photo id");
    const sent = execs.filter((e) => e.slug === "FACEBOOK_CREATE_PHOTO_POST");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.args.url, "https://cdn.example.vn/2026/10/anh.png");
    assert.equal(sent[0]!.args.page_id, PAGE);
    assert.equal(goCalls[0], GO, "the address is re-built from the tenant row");
  });

  it("P4 a text-only post also returns its link", async () => {
    const d = await call("POST", "/actions", { kind: "facebook.create_post", input: { page_id: PAGE, text: "Chỉ chữ" } });
    const id = String((d.json.action as { id: string }).id);
    const r = await call("POST", `/actions/${id}/approve`, {});
    assert.equal((r.json.action as { link: string }).link, `https://www.facebook.com/${PAGE}_555`);
  });

  it("P5 link helpers: only page-post ids on post kinds", async () => {
    const { bizcityPostLink, bizcityPostRefOf } = await import("./composio-service.js");
    assert.equal(bizcityPostLink("facebook.create_post", "123456_789012"), "https://www.facebook.com/123456_789012");
    assert.equal(bizcityPostLink("gmail.send", "123456_789012"), "");
    assert.equal(bizcityPostLink("facebook.create_post", "<script>"), "");
    assert.equal(bizcityPostRefOf({ data: { response_data: { post_id: "1_2" } } }), "1_2");
    assert.equal(bizcityPostRefOf(null), "");
  });
});

// [2026-10-17 16:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — owner: "đăng luôn, không nháp; ai thích duyệt thì tự bật"
describe("S116-L6 post at once unless the tenant switched approval on", () => {
  const FAST = { wait: { tries: 2, delayMs: 1 } };
  const run = async (kind: string, input: Record<string, unknown>) => {
    const svc = await import("./composio-service.js");
    const { nobody } = await import("./composio-user-scope.js");
    return svc.bizcityComposioPublishOrDraft(TENANT, kind, input, "agent:owner", "zalo:owner:test", nobody(TENANT), null, FAST);
  };

  it("A1 default ⇒ a text post is published in the same call, with its link", async () => {
    execs.length = 0;
    const r = await run("facebook.create_post", { page_id: PAGE, text: "8h sáng: bài tự đăng" });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.data.done, "published");
    assert.equal(r.data.action.link, `https://www.facebook.com/${PAGE}_555`);
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_POST").length, 1);
  });

  it("A2 approval switched ON (REST) ⇒ only a draft, nothing posted; switched back ⇒ posts again", async () => {
    assert.equal((await call("GET", "/post-policy")).json.post_policy && ((await call("GET", "/post-policy")).json.post_policy as { approval: boolean }).approval, false);
    assert.equal((await call("PUT", "/post-policy", { approval: true })).status, 200);
    execs.length = 0;
    const r = await run("facebook.create_post", { page_id: PAGE, text: "Cần duyệt" });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.data.done, "drafted");
    assert.equal(r.data.done === "drafted" && r.data.why, "approval_on");
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_POST").length, 0);
    assert.equal((await call("PUT", "/post-policy", { approval: null })).status, 200);
    const again = await run("facebook.create_post", { page_id: PAGE, text: "Hết cần duyệt" });
    assert.ok(again.ok && again.data.done === "published");
  });

  it("A3 a picture the site has not stored (202 every time) ⇒ NOT posted, the draft stays and the answer says why", async () => {
    goAnswer = { status: 202, location: "" };
    execs.length = 0;
    const r = await run("facebook.create_photo_post", { page_id: PAGE, text: "Có ảnh", image_url: GO });
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.data.done, "drafted");
    assert.equal(r.data.done === "drafted" && r.data.why, "image_pending");
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_PHOTO_POST").length, 0);
    assert.equal(r.data.action.status, "pending");
  });

  it("A4 the same with the picture stored ⇒ published with the picture", async () => {
    goAnswer = { status: 302, location: "https://cdn.example.vn/a2.png" };
    const r = await run("facebook.create_photo_post", { page_id: PAGE, text: "Có ảnh", image_url: GO });
    assert.ok(r.ok && r.data.done === "published");
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_PHOTO_POST").at(-1)?.args.url, "https://cdn.example.vn/a2.png");
  });
});

// [2026-10-17 10:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — live: picture in one turn, "đăng bài lên nhé" in a later one ⇒ the post must still carry the picture
describe("S116-L6 the picture just drawn rides on the owner's next post", () => {
  const HASH = "c".repeat(64);
  const axis = () =>
    ({ surface: "zalo_personal", role: "owner", modes: ["notebook", "channel"], blocks: ["base"], userHash: HASH, traceId: "zh-515-t9", tenantId: TENANT, accountId: "acc-515", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0, siteTools: [], mcpCalls: [] }) as never;
  const txt = (v: unknown): string => (typeof v === "string" ? v : String((v as { loi?: string })?.loi ?? JSON.stringify(v)));
  const post = async (input: Record<string, unknown>, kind = "facebook.create_post") => {
    const tools = await import("../agent/tools/owner-tools/connected-apps-tools.js");
    const t = tools.createConnectedAppsDraftTool({ axis: axis(), batch: [{ text: "đăng bài lên nhé" }] as never });
    return txt(await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)({ kind, input }, { toolCallId: "1", messages: [] }));
  };

  it("B1 a text-only post asked right after a picture is upgraded to a photo post, once", async () => {
    const m = await import("../agent/tools/owner-tools/recent-image-link.js");
    goAnswer = { status: 302, location: "https://cdn.example.vn/b1.png" };
    m.rememberRecentImage(m.recentImageKey(TENANT, HASH), GO);
    execs.length = 0;
    const out = await post({ page_id: PAGE, text: "Bài sau khi vẽ ảnh" });
    assert.match(out, /Đã ĐĂNG lên Fanpage KÈM ẢNH/);
    assert.match(out, /facebook\.com\/\d+_777/);
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_PHOTO_POST").at(-1)?.args.url, "https://cdn.example.vn/b1.png");
    execs.length = 0;
    const again = await post({ page_id: PAGE, text: "Bài tiếp theo, không ảnh" });
    assert.match(again, /chỉ chữ/);
    assert.equal(execs.filter((e) => e.slug === "FACEBOOK_CREATE_POST").length, 1, "the slot was emptied: one picture, one post");
  });

  it("B2 the model passing a made-up image_url does not reach Facebook (and a remembered picture replaces it)", async () => {
    const m = await import("../agent/tools/owner-tools/recent-image-link.js");
    execs.length = 0;
    const bad = await post({ page_id: PAGE, text: "x", image_url: "https://evil.example/a.png" }, "facebook.create_photo_post");
    assert.doesNotMatch(bad, /Đã ĐĂNG/);
    assert.equal(execs.filter((e) => e.slug.startsWith("FACEBOOK_CREATE")).length, 0);
    m.rememberRecentImage(m.recentImageKey(TENANT, HASH), GO);
    const ok = await post({ page_id: PAGE, text: "x", image_url: "https://evil.example/a.png" }, "facebook.create_photo_post");
    assert.match(ok, /KÈM ẢNH/);
  });

  it("B3 the slot is per person and expires", async () => {
    const m = await import("../agent/tools/owner-tools/recent-image-link.js");
    m.rememberRecentImage("1:aa", GO, 1000);
    assert.equal(m.recentImageLink("1:aa", 1000 + m.RECENT_IMAGE_TTL_MS - 1), GO);
    assert.equal(m.recentImageLink("1:aa", 1000 + m.RECENT_IMAGE_TTL_MS + 1), "");
    assert.equal(m.recentImageLink("1:bb"), "");
    assert.equal(m.recentImageKey(5, ""), "");
    assert.equal(m.recentImageKey(0, "x"), "");
  });
});
