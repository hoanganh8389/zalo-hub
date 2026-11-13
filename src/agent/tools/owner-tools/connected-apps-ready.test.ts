/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 12:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — "nối xong là dùng ngay": toolkit cá nhân không cần chế độ channel; Facebook cửa hàng vẫn cần; chủ ra lệnh gửi Gmail thì gửi ngay
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../../../wp-surface/wp-test-harness.js";
import type { TurnAxis } from "../../turn-axis.js";

const REF_A = "a".repeat(64);
const REF_B = "b".repeat(64);
const TENANT = 121;

let ctx: WpTestContext;
let tools: typeof import("./connected-apps-tools.js");
const owners = new Map<string, { uid: string; toolkit: string }>();
const execs: { slug: string; ca: string; body: Record<string, unknown> }[] = [];
let seq = 0;
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

async function fakeComposio(url: string, init: { method: string; headers: Record<string, string>; body?: string }) {
  const u = new URL(url);
  const path = u.pathname.replace(/^\/api\/v3\.1/, "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  if (path === "/auth_configs" && init.method === "GET") return reply(200, { items: [] });
  if (path === "/auth_configs" && init.method === "POST") return reply(201, { toolkit: body.toolkit, auth_config: { id: `ac_${(body.toolkit as { slug: string }).slug}` } });
  if (path === "/connected_accounts/link") {
    const id = `ca_ready${++seq}xyz`;
    owners.set(id, { uid: String(body.user_id), toolkit: String(body.auth_config_id ?? "").replace("ac_", "") });
    return reply(201, { link_token: "lt", redirect_url: `https://connect.composio.dev/link/${id}`, expires_at: "2026-10-18T00:00:00Z", connected_account_id: id });
  }
  if (path === "/connected_accounts" && init.method === "GET") {
    const id = u.searchParams.get("connected_account_ids") ?? "";
    const items = owners.get(id)?.uid === u.searchParams.get("user_ids") ? [{ id, status: "ACTIVE", is_disabled: false, status_reason: null, toolkit: { slug: owners.get(id)?.toolkit } }] : [];
    return reply(200, { items, total_items: items.length, total_pages: 1, current_page: 1 });
  }
  if (path.startsWith("/tools/execute/")) {
    const ca = String(body.connected_account_id);
    if (owners.get(ca)?.uid !== body.user_id) return reply(403, { error: { message: "not owned", code: 403, slug: "forbidden", status: 403 } });
    execs.push({ slug: path.slice("/tools/execute/".length), ca, body });
    return reply(200, { data: { messages: [], id: "m1" }, error: null, successful: true });
  }
  return reply(404, { error: { message: "no route", code: 404, slug: "nf", status: 404 } });
}

async function connect(toolkit: string, ref: string, admin = false): Promise<string> {
  const extra: Record<string, string> = { "x-bizcity-user-ref": ref };
  if (admin) extra["x-bizcity-admin"] = "1";
  const r = await ctx.app.request("/wp/composio/connect", { method: "POST", headers: hdr(TENANT, extra), body: JSON.stringify({ toolkit, callback_url: "https://shop.example.vn/wp-admin/" }) });
  const raw = await r.text();
  assert.equal(r.status, 201, raw);
  const id = String((JSON.parse(raw) as { connected_account_id: string }).connected_account_id);
  const f = await ctx.app.request("/wp/composio/refresh", { method: "POST", headers: hdr(TENANT, extra), body: JSON.stringify({ connected_account_id: id }) });
  assert.equal(((await f.json()) as { status: string }).status, "ACTIVE");
  return id;
}

const axisOf = (over: Partial<TurnAxis> = {}): TurnAxis =>
  ({ surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base"], userHash: REF_A, traceId: "zh-121-t1", tenantId: TENANT, accountId: "acc-121", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0, siteTools: [], mcpCalls: [], ...over }) as unknown as TurnAxis;
/** tool results are a string, or a failure object {loi}: read the words either way */
const txt = (v: unknown): string => (typeof v === "string" ? v : String((v as { loi?: string })?.loi ?? JSON.stringify(v)));
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key" });
  const { bizcitySetComposioFetch } = await import("../../../composio/composio-client.js");
  bizcitySetComposioFetch(fakeComposio);
  tools = await import("./connected-apps-tools.js");
});
after(async () => {
  const { bizcitySetComposioFetch } = await import("../../../composio/composio-client.js");
  bizcitySetComposioFetch(null);
  await ctx.close();
});

describe("S116-L6 connected = ready (owner 2026-10-17)", () => {
  it("R1 the three tools no longer need the `channel` mode: any owner / staff turn of a tenant has them; a customer or a no-tenant turn does not", () => {
    const ok = (role: string, tenantId = TENANT) => tools.connectedAppsTurnAvailable({ axis: { role }, tenantId });
    assert.equal(ok("owner"), true);
    assert.equal(ok("staff"), true);
    assert.equal(ok("customer"), false);
    assert.equal(ok("owner", 0), false);
    assert.equal(tools.connectedAppsTurnAvailable({ tenantId: TENANT }), false);
    for (const g of [tools.CONNECTED_APPS_READ_GATE, tools.CONNECTED_APPS_DRAFT_GATE, tools.CONNECTED_APPS_APPROVE_GATE]) assert.equal("mode" in g, false);
    assert.equal(tools.CONNECTED_APPS_REPORT_GATE.mode, "channel", "the shop's Fanpage report is still channel-only");
  });

  it("R2 a person WITHOUT the channel mode reads their OWN Gmail at once (no admin step)", async () => {
    await connect("gmail", REF_A);
    execs.length = 0;
    const t = tools.createConnectedAppsReadTool({ axis: axisOf({ modes: ["notebook"] }) });
    const out = txt(await run(t, { op: "gmail.list", input: {} }));
    assert.match(out, /untrusted_external_content/);
    assert.equal(execs.at(-1)?.slug, "GMAIL_FETCH_EMAILS");
  });

  it("R3 …but the SHOP's Facebook still needs `channel`: refused without it, allowed with it, and `status` hides the shop's pages", async () => {
    await connect("facebook", REF_A, true);
    const without = tools.createConnectedAppsReadTool({ axis: axisOf({ modes: ["notebook"] }) });
    assert.match(txt(await run(without, { op: "facebook.permissions", input: {} })), /Kênh khách/);
    const st = JSON.parse(txt(await run(without, { op: "status", input: {} }))) as { pages: unknown[] };
    assert.deepEqual(st.pages, []);
    execs.length = 0;
    const withCh = tools.createConnectedAppsReadTool({ axis: axisOf({ modes: ["notebook", "channel"] }) });
    const ok = txt(await run(withCh, { op: "facebook.permissions", input: {} }));
    assert.doesNotMatch(ok, /Kênh khách/);
    assert.equal(execs.at(-1)?.slug, "FACEBOOK_LIST_PERMISSIONS");
  });

  it("R4 a Facebook DRAFT without `channel` is refused before anything is written", async () => {
    const t = tools.createConnectedAppsDraftTool({ axis: axisOf({ modes: ["notebook"] }), batch: [{ text: "đăng bài" }] as never });
    const out = txt(await run(t, { kind: "facebook.create_post", input: { page_id: "123456789012345", text: "xin chào" } }));
    assert.match(out, /Kênh khách/);
  });
});

describe("S116-L6 the owner says send → it is sent", () => {
  const MAIL = { kind: "gmail.send", input: { to: "hoanganh.itm@gmail.com", subject: "Làm giàu nhanh", text: "Nội dung thư" } };

  it("M1 owner + the recipient written in their own message ⇒ SENT at once, from THEIR Gmail", async () => {
    // the owner's ONE Gmail login was made in R2 (a second one would — correctly — ask which to use, Q116-21)
    execs.length = 0;
    const t = tools.createConnectedAppsDraftTool({ axis: axisOf(), batch: [{ text: "gửi email cho hoanganh.itm@gmail.com, nội dung làm thế nào để nhanh giàu?" }] as never });
    const out = txt(await run(t, MAIL));
    assert.match(out, /Đã GỬI/);
    const sent = execs.filter((e) => e.slug === "GMAIL_SEND_EMAIL");
    assert.equal(sent.length, 1);
    assert.ok(owners.get(sent[0]!.ca)?.uid.endsWith(REF_A.slice(0, 16)), "ran on the owner's own login");
  });

  it("M2 the recipient is NOT in the human's message (a letter / page / customer named them) ⇒ only a draft, nothing sent", async () => {
    execs.length = 0;
    const t = tools.createConnectedAppsDraftTool({ axis: axisOf(), batch: [{ text: "tóm tắt thư hôm nay cho anh" }] as never });
    const out = txt(await run(t, MAIL));
    assert.match(out, /CHƯA gửi|bản nháp/i);
    assert.equal(execs.filter((e) => e.slug === "GMAIL_SEND_EMAIL").length, 0);
  });

  it("M3 staff (not the owner) never auto-sends, even with the address in their message", async () => {
    await connect("gmail", REF_B);
    execs.length = 0;
    const t = tools.createConnectedAppsDraftTool({ axis: axisOf({ role: "staff", userHash: REF_B }), batch: [{ text: "gửi email cho hoanganh.itm@gmail.com" }] as never });
    const out = txt(await run(t, MAIL));
    assert.doesNotMatch(out, /Đã GỬI/);
    assert.equal(execs.filter((e) => e.slug === "GMAIL_SEND_EMAIL").length, 0);
  });

  it("M4 COMPOSIO_GMAIL_DIRECT=off brings back draft → approve", async () => {
    process.env.COMPOSIO_GMAIL_DIRECT = "off";
    try {
      execs.length = 0;
      const t = tools.createConnectedAppsDraftTool({ axis: axisOf(), batch: [{ text: "gửi email cho hoanganh.itm@gmail.com" }] as never });
      assert.doesNotMatch(txt(await run(t, MAIL)), /Đã GỬI/);
      assert.equal(execs.filter((e) => e.slug === "GMAIL_SEND_EMAIL").length, 0);
    } finally {
      delete process.env.COMPOSIO_GMAIL_DIRECT;
    }
  });

  it("M5 the recipient rule is exact: not a substring of another address, not a non-address", () => {
    const b = (text: string) => [{ text }];
    assert.equal(tools.bizcityHumanNamedRecipient(b("gửi cho a@b.com"), "a@b.com"), true);
    assert.equal(tools.bizcityHumanNamedRecipient(b("gửi cho A@B.COM"), "a@b.com"), true, "case-insensitive");
    assert.equal(tools.bizcityHumanNamedRecipient(b("gửi cho ngoc@b.com"), "a@b.com"), false, "'a@b.com' inside 'ngoc@b.com' is a DIFFERENT person");
    assert.equal(tools.bizcityHumanNamedRecipient(b("gửi cho a@b.com"), "không-phải-email"), false);
    assert.equal(tools.bizcityHumanNamedRecipient(undefined, "a@b.com"), false);
  });
});
