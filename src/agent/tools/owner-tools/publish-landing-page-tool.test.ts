// @axis twin-agent-axis@1 tool publish_landing_page
// [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L7/B2 — publish_landing_page: xem trước không đăng, xác nhận phát lại ĐÚNG trang + token, mọi nhánh lỗi, khách không có tool.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { SiteToolDescriptor } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir = "";
let client: typeof import("../../../brain-core/mcp/hub-mcp-client.js");
let pt: typeof import("./publish-landing-page-tool.js");

const HASH = "bb22".repeat(16);
const KEY = `100001|thread-1|${HASH}`;
const T = (name: string) => ({ name, inputSchema: { type: "object" } }) as unknown as SiteToolDescriptor;
const axis = (over: Partial<TurnAxis> = {}): TurnAxis =>
  ({
    surface: "zalo_personal", role: "owner", modes: ["content"], blocks: ["base", "owner_agent"], userHash: HASH,
    traceId: "zh-7-100001-pub", tenantId: 7, accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [],
    captured: 0, rememberCalls: 0, siteTools: [T("wp.page.publish")], ...over,
  }) as TurnAxis;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });
const err = (code: string, message: string): HubMcpResult => ({ ok: true, result: { isError: true, structuredContent: { success: false, code, message, error: { code, message, hint: "" } } } });
const PREVIEW = (id = 901) => ok({ status: "needs_confirmation", confirm_token: `tok-${id}`, expires_at: "2026-10-17T01:00:00Z", preview: { page_id: id, title: "Kem X", url: "https://shop.example/kem-x/", summary: `Đăng công khai trang «Kem X» tại https://shop.example/kem-x/ — sau khi đăng ai có link cũng xem được.` } });
const DONE = ok({ status: "done", page_id: 901, url: "https://shop.example/kem-x/", duplicate: false });

type Seen = { name: string; args: Record<string, any>; readOnly?: boolean };
const fake = (replies: HubMcpResult[]) => {
  const seen: Seen[] = [];
  let i = 0;
  const call = (async (_s: unknown, name: string, args: Record<string, unknown>, o?: { readOnly?: boolean }) => {
    seen.push({ name, args: args as Record<string, any>, readOnly: o?.readOnly });
    return replies[i++] ?? err("X", "hết trả lời");
  }) as never;
  return { seen, call };
};
const text = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../../../brain-core/mcp/hub-mcp-client.js");
  client.setHubMcpFetchForTest((async () => new Response("{}")) as typeof fetch);
  pt = await import("./publish-landing-page-tool.js");
});
after(() => {
  client.setHubMcpFetchForTest(null);
  cleanupTestEnv(dataDir);
});
beforeEach(() => pt.resetPendingPublishForTest());

describe("publishLandingPage (PHASE-0.118)", () => {
  it("bước 1 chỉ xem trước: gọi site KHÔNG token, ghi nhớ token, chưa nói đã đăng", async () => {
    const { seen, call } = fake([PREVIEW()]);
    const out = text(await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, call));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "wp.page.publish");
    assert.deepEqual(seen[0]!.args, { page_id: 901 });
    assert.equal(seen[0]!.readOnly, false);
    assert.match(out, /BẢN XEM TRƯỚC \(CHƯA đăng\)/);
    assert.match(out, /https:\/\/shop\.example\/kem-x\//);
    assert.match(out, /confirm=true/);
    assert.ok(!/Đã ĐĂNG/.test(out));
    assert.equal(pt.pendingPublishOf(KEY)?.pageId, 901);
    assert.equal(pt.pendingPublishOf(KEY)?.token, "tok-901");
  });

  it("bước 2 phát lại ĐÚNG trang và token của bước 1, kể cả khi model truyền page_id khác", async () => {
    const { seen, call } = fake([PREVIEW(), DONE]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, call);
    const out = text(await pt.publishLandingPage(axis(), KEY, { confirm: true, page_id: 777 }, call));
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[1]!.args, { page_id: 901, confirm_token: "tok-901" });
    assert.match(out, /Đã ĐĂNG công khai trang #901/);
    assert.match(out, /https:\/\/shop\.example\/kem-x\//);
    assert.equal(pt.pendingPublishOf(KEY), undefined, "một lần đồng ý = một lần thử");
  });

  it("xem trước trang khác thay bản chờ cũ: chỉ trang SAU CÙNG được đăng", async () => {
    const { seen, call } = fake([PREVIEW(11), PREVIEW(12), ok({ status: "done", page_id: 12, url: "https://shop.example/b/", duplicate: false })]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 11 }, call);
    await pt.publishLandingPage(axis(), KEY, { page_id: 12 }, call);
    await pt.publishLandingPage(axis(), KEY, { confirm: true }, call);
    assert.deepEqual(seen[2]!.args, { page_id: 12, confirm_token: "tok-12" });
  });

  it("confirm khi chưa có bản xem trước ⇒ không gọi site", async () => {
    const { seen, call } = fake([PREVIEW(), DONE]);
    const none = text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, call));
    assert.match(none, /publish_confirm_missing/);
    assert.equal(seen.length, 0);
  });

  it("bản xem trước chỉ sống 10 phút: còn hạn thì đăng được, quá hạn thì phải xem trước lại (không gọi site)", async () => {
    let clock = 1_000_000;
    // còn hạn (9 phút)
    const a = fake([PREVIEW(), DONE]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, a.call, () => clock);
    clock += 9 * 60_000;
    assert.match(text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, a.call, () => clock)), /Đã ĐĂNG công khai/);
    assert.equal(a.seen.length, 2);
    // quá hạn (11 phút)
    const b = fake([PREVIEW(), DONE]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, b.call, () => clock);
    clock += 11 * 60_000;
    assert.match(text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, b.call, () => clock)), /publish_confirm_missing/);
    assert.equal(b.seen.length, 1, "chỉ lần xem trước đã gọi site; quá hạn không replay token");
  });

  it("bước 2 gọi lại lần nữa ⇒ không đăng lần hai", async () => {
    const { seen, call } = fake([PREVIEW(), DONE, DONE]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, call);
    await pt.publishLandingPage(axis(), KEY, { confirm: true }, call);
    const again = text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, call));
    assert.match(again, /publish_confirm_missing/);
    assert.equal(seen.length, 2);
  });

  it("trang đã đăng từ trước ⇒ báo đúng như vậy, không nói vừa đăng", async () => {
    const { call } = fake([PREVIEW(), ok({ status: "done", page_id: 901, url: "https://shop.example/kem-x/", duplicate: true })]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, call);
    const out = text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, call));
    assert.match(out, /đã được đăng từ trước/);
    assert.ok(!/Đã ĐĂNG/.test(out));
  });

  it("site từ chối theo chính sách ⇒ nguyên văn lời từ chối (nêu quyền thiếu), ở cả hai bước", async () => {
    const { call: c1 } = fake([err("MCP_PERMISSION_DENIED", "Tài khoản của bạn chưa có quyền đăng trang (cần quyền WordPress \"publish_pages\").")]);
    const r1 = text(await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, c1));
    assert.match(r1, /publish_pages/);
    assert.equal(pt.pendingPublishOf(KEY), undefined, "không có bản chờ khi xem trước bị từ chối");

    const { call: c2 } = fake([PREVIEW(), err("MCP_PERMISSION_DENIED", "Tài khoản của bạn chưa có quyền sửa trang #901 (cần quyền WordPress \"edit_post\").")]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, c2);
    const r2 = text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, c2));
    assert.match(r2, /edit_post/);
    assert.ok(!/Đã ĐĂNG/.test(r2));
  });

  it("lỗi thường của site (trang không phải do trợ lý dựng, đã đăng…) ⇒ nói thật, không tạo bản chờ", async () => {
    const { call } = fake([err("MCP_QUERY_INVALID", "Trang #902 không phải trang do trợ lý dựng nên trợ lý không đăng giúp.")]);
    const out = text(await pt.publishLandingPage(axis(), KEY, { page_id: 902 }, call));
    assert.match(out, /không phải trang do trợ lý dựng/);
    assert.equal(pt.pendingPublishOf(KEY), undefined);
  });

  it("site trả xem trước không hợp lệ (thiếu token / sai trạng thái / thiếu mô tả) ⇒ CHƯA đăng gì", async () => {
    // kể cả khi site nói "done" KÈM token ở bước xem trước: đó không phải xem trước, cell không được coi là có bản chờ
    for (const bad of [ok({ status: "needs_confirmation", preview: { summary: "x" } }), ok({ status: "done" }), ok({ status: "done", confirm_token: "t", preview: { summary: "x" } }), ok({ status: "needs_confirmation", confirm_token: "t", preview: {} })]) {
      const { call } = fake([bad]);
      const out = text(await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, call));
      assert.match(out, /publish_preview_failed/);
      assert.equal(pt.pendingPublishOf(KEY), undefined);
    }
  });

  it("bước 2: site không báo status=done / không trả địa chỉ ⇒ không nói là đã đăng, không bịa link", async () => {
    const { call: c1 } = fake([PREVIEW(), ok({ status: "failed" })]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, c1);
    assert.match(text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, c1)), /publish_failed/);
    const { call: c2 } = fake([PREVIEW(), ok({ status: "done", page_id: 901, url: "" })]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, c2);
    const out = text(await pt.publishLandingPage(axis(), KEY, { confirm: true }, c2));
    assert.match(out, /không bịa link/);
    assert.ok(!/Đã ĐĂNG/.test(out));
  });

  it("thiếu page_id ở bước 1 ⇒ hỏi lại, không gọi site", async () => {
    const { seen, call } = fake([PREVIEW()]);
    assert.match(text(await pt.publishLandingPage(axis(), KEY, {}, call)), /publish_page_missing/);
    assert.equal(seen.length, 0);
  });

  it("không phải chủ/nhân sự, thiếu mode content, site không quảng bá tool ⇒ đúng mã lỗi và không gọi gì", async () => {
    const cases: [string, TurnAxis | undefined, RegExp][] = [
      ["khách", axis({ role: "customer" as never }), /not_owner_turn/],
      ["thiếu mode content", axis({ modes: ["sales"] as never }), /mode_not_allowed/],
      ["site không có tool", axis({ siteTools: [] }), /site_not_ready/],
      ["không có axis", undefined, /not_owner_turn/],
    ];
    for (const [label, a, re] of cases) {
      const { seen, call } = fake([PREVIEW()]);
      assert.match(text(await pt.publishLandingPage(a, KEY, { page_id: 901 }, call)), re, label);
      assert.equal(seen.length, 0, label);
      assert.equal(pt.pendingPublishOf(KEY), undefined, label);
    }
  });

  it("hai cuộc trò chuyện khác nhau không dùng chung bản chờ", async () => {
    const { seen, call } = fake([PREVIEW()]);
    await pt.publishLandingPage(axis(), KEY, { page_id: 901 }, call);
    const other = text(await pt.publishLandingPage(axis(), `100001|thread-2|${HASH}`, { confirm: true }, call));
    assert.match(other, /publish_confirm_missing/);
    assert.equal(seen.length, 1);
  });
});

describe("publish_landing_page · schema + catalog", () => {
  it("schema: page_id nguyên dương, confirm boolean, không nhận trường lạ làm đổi nghĩa", () => {
    assert.ok(pt.publishLandingPageSchema.safeParse({ page_id: 5 }).success);
    assert.ok(pt.publishLandingPageSchema.safeParse({ confirm: true }).success);
    assert.ok(!pt.publishLandingPageSchema.safeParse({ page_id: 0 }).success);
    assert.ok(!pt.publishLandingPageSchema.safeParse({ page_id: 1.5 }).success);
    assert.ok(!pt.publishLandingPageSchema.safeParse({ confirm: "yes" }).success);
  });

  it("danh mục: gate mode content/action, khách không có tool, nhân sự có, không theo lịch, không nằm trong TASK_TOOLS, wp.page.publish là tool hệ thống", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const def = (cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean; ownerOnly?: boolean }[]).find((d) => d.key === "publish_landing_page")!;
    assert.ok(def, "publish_landing_page có trong danh mục");
    assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn, def.ownerOnly], ["content", "action", false, undefined]);
    assert.deepEqual([...aud.TOOL_AUDIENCE.publish_landing_page!.audience].sort(), ["owner", "staff"]);
    const off = aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key);
    assert.ok(off.includes("publish_landing_page"));
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    assert.ok(!TASK_TOOLS.has("publish_landing_page"));
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has("wp.page.publish"));
  });
});
