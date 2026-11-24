// @axis twin-agent-axis@1 tool update_live_page
// @axis twin-agent-axis@1 tool restore_landing_page
// [2026-10-17 04:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — update_live_page / restore_landing_page: xem trước không ghi, xác nhận phát lại ĐÚNG tham số + token, mọi nhánh lỗi, khách không có tool.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { SiteToolDescriptor } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir = "";
let client: typeof import("../../../brain-core/mcp/hub-mcp-client.js");
let lp: typeof import("./live-page-tools.js");

const HASH = "bb22".repeat(16);
const KEY = `100001|thread-1|${HASH}`;
const T = (name: string) => ({ name, inputSchema: { type: "object" } }) as unknown as SiteToolDescriptor;
const axis = (over: Partial<TurnAxis> = {}): TurnAxis =>
  ({
    surface: "zalo_personal", role: "owner", modes: ["content"], blocks: ["base", "owner_agent"], userHash: HASH,
    traceId: "zh-7-100001-live", tenantId: 7, accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [],
    captured: 0, rememberCalls: 0, siteTools: [T("wp.page.update_live"), T("wp.page.restore")], ...over,
  }) as TurnAxis;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });
const err = (code: string, message: string): HubMcpResult => ({ ok: true, result: { isError: true, structuredContent: { success: false, code, message, error: { code, message, hint: "" } } } });
const CHANGES = ['Phần 0 (hero): headline ("Da sáng" → "Giảm 30%")'];
const LIVE_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-live", expires_at: "2026-10-17T05:00:00Z", preview: { page_id: 901, summary: "Sửa trang ĐANG CÔNG KHAI «Kem X» (https://shop.example/kem-x/): 1 thay đổi — khách vào xem thấy ngay.", changes: CHANGES } });
const LIVE_DONE = ok({ status: "done", page_id: 901, url: "https://shop.example/kem-x/", changes: CHANGES, unchanged: false, spec_hash: "h2", snapshot_id: "abcdef123456" });
const RESTORE_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-res", expires_at: "2026-10-17T05:00:00Z", preview: { page_id: 901, summary: "Đưa trang «Kem X» về bản lưu: 1 thay đổi — trang đang công khai nên khách thấy ngay.", changes: ['Phần 0 (hero): headline ("Giảm 30%" → "Da sáng")'] } });
const RESTORE_DONE = ok({ status: "done", page_id: 901, url: "https://shop.example/kem-x/", changes: CHANGES, unchanged: false, spec_hash: "h1", snapshot_id: "123456abcdef" });

const OPS = [{ op: "update" as const, index: 0, fields: { headline: "Giảm 30%" } }];
const LIVE_IN = { page_id: 901, base_spec_hash: "a".repeat(64), ops: OPS };
const RES_IN = { page_id: 901, snapshot_id: "abcdef123456" };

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
  lp = await import("./live-page-tools.js");
});
after(() => {
  client.setHubMcpFetchForTest(null);
  cleanupTestEnv(dataDir);
});
beforeEach(() => lp.resetPendingLivePageForTest());

describe("update_live_page (PHASE-0.118)", () => {
  it("bước 1 chỉ xem trước: gọi site không confirm_token, đọc lại diff, giữ token, KHÔNG báo đã sửa", async () => {
    const { seen, call } = fake([LIVE_PREVIEW]);
    const out = text(await lp.updateLivePage(axis(), KEY, LIVE_IN, call));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "wp.page.update_live");
    assert.equal(seen[0]!.readOnly, false);
    assert.equal(seen[0]!.args.confirm_token, undefined);
    assert.deepEqual(seen[0]!.args, LIVE_IN);
    assert.match(out, /BẢN XEM TRƯỚC \(CHƯA sửa\)/);
    assert.match(out, /đổi nhé\?/);
    assert.match(out, /Giảm 30%/, "diff được đưa cho chủ đọc");
    assert.doesNotMatch(out, /Đã sửa xong/);
    assert.equal(lp.pendingLivePageOf("update", KEY)?.token, "tok-live");
  });

  it("bước 2 phát lại ĐÚNG tham số + token của bước 1, dù model đổi ý trong confirm", async () => {
    const { seen, call } = fake([LIVE_PREVIEW, LIVE_DONE]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, call);
    const out = text(await lp.updateLivePage(axis(), KEY, { confirm: true, page_id: 777, ops: [{ op: "remove", index: 1 }] }, call));
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[1]!.args, { ...LIVE_IN, confirm_token: "tok-live" });
    assert.match(out, /Đã sửa xong trang #901/);
    assert.match(out, /https:\/\/shop\.example\/kem-x\//);
    assert.match(out, /restore_landing_page với page_id=901, snapshot_id="abcdef123456"/, "đường quay lại được chỉ rõ");
    assert.equal(lp.pendingLivePageOf("update", KEY), undefined);
  });

  it("token dùng một lần: xác nhận lần hai không gọi site nữa", async () => {
    const { seen, call } = fake([LIVE_PREVIEW, LIVE_DONE]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, call);
    await lp.updateLivePage(axis(), KEY, { confirm: true }, call);
    const again = text(await lp.updateLivePage(axis(), KEY, { confirm: true }, call));
    assert.match(again, /update_confirm_missing/);
    assert.equal(seen.length, 2);
  });

  it("confirm không có bản xem trước, hoặc bản đã hết hạn 10 phút ⇒ không ghi gì", async () => {
    const a = fake([]);
    assert.match(text(await lp.updateLivePage(axis(), KEY, { confirm: true }, a.call)), /update_confirm_missing/);
    assert.equal(a.seen.length, 0);
    let clock = 1_000_000;
    const b = fake([LIVE_PREVIEW, LIVE_DONE]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, b.call, () => clock);
    clock += 10 * 60_000 + 1;
    assert.match(text(await lp.updateLivePage(axis(), KEY, { confirm: true }, b.call, () => clock)), /update_confirm_missing/);
    assert.equal(b.seen.length, 1);
    assert.equal(lp.pendingLivePageOf("update", KEY), undefined, "bản chờ hết hạn bị dọn, không nằm lại");
  });

  it("thiếu page_id / base_spec_hash / ops ở bước 1 ⇒ báo thiếu, không gọi site", async () => {
    for (const bad of [{}, { page_id: 901 }, { page_id: 901, base_spec_hash: "a".repeat(64) }, { base_spec_hash: "a".repeat(64), ops: OPS }, { page_id: 901, ops: OPS }]) {
      const { seen, call } = fake([LIVE_PREVIEW]);
      assert.match(text(await lp.updateLivePage(axis(), KEY, bad, call)), /update_args_missing/);
      assert.equal(seen.length, 0);
    }
  });

  it("site từ chối (409 trang đã đổi, thiếu quyền, trang chưa đăng…) ⇒ nói thật, không giữ bản chờ", async () => {
    const { call } = fake([err("MCP_QUERY_INVALID", "Trang đã được sửa sau lần đọc của bạn")]);
    const out = text(await lp.updateLivePage(axis(), KEY, LIVE_IN, call));
    assert.match(out, /Chưa xem trước được/);
    assert.equal(lp.pendingLivePageOf("update", KEY), undefined);
    const c = fake([LIVE_PREVIEW, err("MCP_QUERY_INVALID", "Trang đã được sửa sau lần đọc của bạn")]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, c.call);
    const out2 = text(await lp.updateLivePage(axis(), KEY, { confirm: true }, c.call));
    assert.match(out2, /Chưa sửa được trang #901/);
    assert.match(out2, /đọc lại wp\.page\.read/);
    assert.equal(lp.pendingLivePageOf("update", KEY), undefined, "một lần xác nhận = một lần thử");
  });

  it("site trả status khác done, hoặc không trả địa chỉ ⇒ không được nói là đã sửa", async () => {
    const a = fake([LIVE_PREVIEW, ok({ status: "weird", url: "https://x/" })]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, a.call);
    assert.match(text(await lp.updateLivePage(axis(), KEY, { confirm: true }, a.call)), /update_failed/);
    const b = fake([LIVE_PREVIEW, ok({ status: "done", page_id: 901 })]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, b.call);
    const out = text(await lp.updateLivePage(axis(), KEY, { confirm: true }, b.call));
    assert.match(out, /không trả địa chỉ/);
    assert.doesNotMatch(out, /Đã sửa xong/);
  });

  it("xem trước không có token / không có summary ⇒ CHƯA sửa gì, không giữ bản chờ", async () => {
    for (const r of [ok({ status: "needs_confirmation", preview: { summary: "x" } }), ok({ status: "needs_confirmation", confirm_token: "t", preview: {} }), ok({ status: "done" })]) {
      const { call } = fake([r]);
      assert.match(text(await lp.updateLivePage(axis(), KEY, LIVE_IN, call)), /update_preview_failed/);
      assert.equal(lp.pendingLivePageOf("update", KEY), undefined);
    }
  });

  it("site báo không đổi gì (đã đúng) ⇒ nói không đổi, không giả vờ vừa sửa", async () => {
    const { call } = fake([LIVE_PREVIEW, ok({ status: "done", page_id: 901, url: "https://shop.example/kem-x/", changes: [], unchanged: true })]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, call);
    const out = text(await lp.updateLivePage(axis(), KEY, { confirm: true }, call));
    assert.match(out, /không đổi gì/);
    assert.doesNotMatch(out, /Đã sửa xong/);
  });

  it("khách, thiếu mode content, site không có tool, không có axis ⇒ từ chối trước khi gọi site", async () => {
    const cases: [string, TurnAxis | undefined, RegExp][] = [
      ["khách", axis({ role: "customer" as never }), /not_owner_turn/],
      ["thiếu mode content", axis({ modes: ["sales"] as never }), /mode_not_allowed/],
      ["site không có tool", axis({ siteTools: [T("wp.page.restore")] }), /site_not_ready/],
      ["không có axis", undefined, /not_owner_turn/],
    ];
    for (const [label, a, re] of cases) {
      const { seen, call } = fake([LIVE_PREVIEW]);
      assert.match(text(await lp.updateLivePage(a, KEY, LIVE_IN, call)), re, label);
      assert.equal(seen.length, 0, label);
      assert.equal(lp.pendingLivePageOf("update", KEY), undefined, label);
    }
  });

  it("bản chờ của update và của restore không lẫn nhau, và hai cuộc trò chuyện không dùng chung", async () => {
    const { seen, call } = fake([LIVE_PREVIEW]);
    await lp.updateLivePage(axis(), KEY, LIVE_IN, call);
    assert.match(text(await lp.restoreLandingPage(axis(), KEY, { confirm: true }, call)), /restore_confirm_missing/, "xem trước SỬA không dùng để xác nhận HOÀN TÁC");
    assert.match(text(await lp.updateLivePage(axis(), `100001|thread-2|${HASH}`, { confirm: true }, call)), /update_confirm_missing/);
    assert.equal(seen.length, 1);
  });
});

describe("restore_landing_page (PHASE-0.118)", () => {
  it("hai bước: xem trước diff rồi phát lại ĐÚNG page_id + snapshot_id + token", async () => {
    const { seen, call } = fake([RESTORE_PREVIEW, RESTORE_DONE]);
    const pre = text(await lp.restoreLandingPage(axis(), KEY, RES_IN, call));
    assert.match(pre, /BẢN XEM TRƯỚC \(CHƯA hoàn tác\)/);
    assert.match(pre, /quay về bản đó nhé\?/);
    assert.deepEqual(seen[0]!.args, RES_IN);
    const out = text(await lp.restoreLandingPage(axis(), KEY, { confirm: true, snapshot_id: "ffffffffffff", page_id: 5 }, call));
    assert.equal(seen[1]!.name, "wp.page.restore");
    assert.deepEqual(seen[1]!.args, { ...RES_IN, confirm_token: "tok-res" });
    assert.match(out, /Đã hoàn tác xong trang #901/);
    assert.match(out, /snapshot_id="123456abcdef"/, "hoàn tác cũng quay lại được");
  });

  it("thiếu snapshot_id hoặc page_id ⇒ báo thiếu, không đoán bản mới nhất", async () => {
    for (const bad of [{}, { page_id: 901 }, { snapshot_id: "abcdef123456" }]) {
      const { seen, call } = fake([RESTORE_PREVIEW]);
      assert.match(text(await lp.restoreLandingPage(axis(), KEY, bad, call)), /restore_args_missing/);
      assert.equal(seen.length, 0);
    }
  });

  it("bản lưu không có / hết hạn (site 404) ⇒ nói thật, không giữ bản chờ", async () => {
    const { call } = fake([err("MCP_NOT_FOUND", "Không có bản lưu «abcdef123456» của trang #901")]);
    const out = text(await lp.restoreLandingPage(axis(), KEY, RES_IN, call));
    assert.match(out, /Chưa xem trước được việc hoàn tác/);
    assert.equal(lp.pendingLivePageOf("restore", KEY), undefined);
  });

  it("khách / thiếu mode / site không có tool ⇒ từ chối, không gọi site", async () => {
    for (const a of [axis({ role: "customer" as never }), axis({ modes: [] as never }), axis({ siteTools: [T("wp.page.update_live")] })]) {
      const { seen, call } = fake([RESTORE_PREVIEW]);
      const out = text(await lp.restoreLandingPage(a, KEY, RES_IN, call));
      assert.match(out, /not_owner_turn|mode_not_allowed|site_not_ready/);
      assert.equal(seen.length, 0);
    }
  });
});

describe("update_live_page · restore_landing_page · schema + catalog", () => {
  it("schema: ops tối đa 10, op thuộc 4 loại, confirm boolean", () => {
    assert.ok(lp.updateLivePageSchema.safeParse(LIVE_IN).success);
    assert.ok(lp.updateLivePageSchema.safeParse({ confirm: true }).success);
    assert.ok(!lp.updateLivePageSchema.safeParse({ ...LIVE_IN, ops: [] }).success);
    assert.ok(!lp.updateLivePageSchema.safeParse({ ...LIVE_IN, ops: Array.from({ length: 11 }, () => OPS[0]) }).success);
    assert.ok(!lp.updateLivePageSchema.safeParse({ ...LIVE_IN, ops: [{ op: "drop_table" }] }).success);
    assert.ok(!lp.updateLivePageSchema.safeParse({ ...LIVE_IN, page_id: 0 }).success);
    assert.ok(!lp.updateLivePageSchema.safeParse({ confirm: "yes" }).success);
    assert.ok(lp.restoreLandingPageSchema.safeParse(RES_IN).success);
    assert.ok(!lp.restoreLandingPageSchema.safeParse({ ...RES_IN, snapshot_id: "x" }).success);
    assert.ok(!lp.restoreLandingPageSchema.safeParse({ ...RES_IN, page_id: 1.5 }).success);
  });

  it("danh mục: gate content/action, không theo lịch, khách không có tool, nhân sự có, không nằm trong TASK_TOOLS, hai tool site là tool hệ thống", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const defs = cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean; ownerOnly?: boolean }[];
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    const off = aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key);
    for (const [key, site] of [["update_live_page", "wp.page.update_live"], ["restore_landing_page", "wp.page.restore"]] as const) {
      const def = defs.find((d) => d.key === key)!;
      assert.ok(def, `${key} có trong danh mục`);
      assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn, def.ownerOnly], ["content", "action", false, undefined], key);
      assert.deepEqual([...aud.TOOL_AUDIENCE[key]!.audience].sort(), ["owner", "staff"], key);
      assert.ok(off.includes(key), `${key}: khách không có`);
      assert.ok(!TASK_TOOLS.has(key), `${key}: không tính điểm`);
      assert.ok(CELL_SYSTEM_MCP_TOOLS.has(site), `${site}: tool hệ thống, model không thấy`);
    }
  });

  it("luật persona có mặt cho cả hai tool và dặn hai bước + không đoán mã", async () => {
    const mod = await import("../../persona-tool-rules.js");
    const sections = mod.toolPersonaSections(["update_live_page", "restore_landing_page"]).join(" ");
    assert.match(sections, /update_live_page/);
    assert.match(sections, /restore_landing_page/);
    assert.match(sections, /đổi nhé/);
    assert.match(sections, /Không đoán mã/);
    assert.ok(mod.TOOL_KEYS_IN_RULES.includes("update_live_page") && mod.TOOL_KEYS_IN_RULES.includes("restore_landing_page"));
    assert.doesNotMatch(mod.toolPersonaSections(["create_landing_page"]).join(" "), /update_live_page/, "luật chỉ xuất hiện khi tool có mặt");
  });
});

// ───────────── update_theme_settings (PHASE-0.118 W4) ─────────────
const adminAxis = (over: Partial<TurnAxis> = {}): TurnAxis => axis({ modes: ["site_admin"] as never, siteTools: [T("wp.theme.update"), T("wp.theme.info")], ...over });
const THEME_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-theme", expires_at: "2026-10-17T08:00:00Z", preview: { keys: ["color_primary"], changes: ["color_primary: #446084 → #e91e63"], summary: "Đổi giao diện website: 1 mục — khách vào xem thấy ngay. Giá trị cũ được lưu để hoàn tác." } });
const THEME_DONE = ok({ status: "done", unchanged: false, change_id: "a1b2c3d4e5f6", keys: ["color_primary"], changes: ["color_primary: #446084 → #e91e63"] });
const THEME_IN = { changes: { color_primary: "#e91e63" } };

describe("update_theme_settings (PHASE-0.118 W4)", () => {
  it("bước 1 chỉ xem trước: gọi site với changes, không confirm_token, đọc lại cũ → mới, giữ token", async () => {
    const { seen, call } = fake([THEME_PREVIEW]);
    const out = text(await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, call));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "wp.theme.update");
    assert.deepEqual(seen[0]!.args, { changes: { color_primary: "#e91e63" } });
    assert.match(out, /BẢN XEM TRƯỚC \(CHƯA đổi giao diện\)/);
    assert.match(out, /đổi giao diện nhé\?/);
    assert.match(out, /#446084 → #e91e63/);
    assert.doesNotMatch(out, /Đã ĐỔI/);
    assert.equal(lp.pendingLivePageOf("theme", KEY)?.token, "tok-theme");
  });

  it("bước 2 phát lại ĐÚNG changes + token dù model đổi ý; nói mã lần đổi để quay lại", async () => {
    const { seen, call } = fake([THEME_PREVIEW, THEME_DONE]);
    await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, call);
    const out = text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true, changes: { color_primary: "#000000" } }, call));
    assert.deepEqual(seen[1]!.args, { changes: { color_primary: "#e91e63" }, confirm_token: "tok-theme" });
    assert.match(out, /Đã ĐỔI giao diện website/);
    assert.match(out, /dùng update_theme_settings với revert="a1b2c3d4e5f6"/, "đường quay lại được chỉ rõ bằng tên tool + mã");
    assert.equal(lp.pendingLivePageOf("theme", KEY), undefined);
    assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, call)), /theme_confirm_missing/, "token dùng một lần");
    assert.equal(seen.length, 2);
  });

  it("hoàn tác bằng revert cũng hai bước", async () => {
    const { seen, call } = fake([THEME_PREVIEW, THEME_DONE]);
    await lp.updateThemeSettings(adminAxis(), KEY, { revert: "a1b2c3d4e5f6" }, call);
    assert.deepEqual(seen[0]!.args, { revert: "a1b2c3d4e5f6" });
    await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, call);
    assert.deepEqual(seen[1]!.args, { revert: "a1b2c3d4e5f6", confirm_token: "tok-theme" });
  });

  it("thiếu cả changes lẫn revert, hoặc có cả hai, hoặc changes rỗng ⇒ không gọi site", async () => {
    for (const bad of [{}, { changes: {} }, { changes: { color_primary: "#111111" }, revert: "a1b2c3d4e5f6" }]) {
      const { seen, call } = fake([THEME_PREVIEW]);
      assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, bad, call)), /theme_args_missing/);
      assert.equal(seen.length, 0);
    }
  });

  it("chỉ mode site_admin: content một mình, khách, thiếu tool site, không axis ⇒ từ chối trước khi gọi site", async () => {
    const cases: [string, TurnAxis | undefined, RegExp][] = [
      ["content không đủ", adminAxis({ modes: ["content"] as never }), /mode_not_allowed/],
      ["khách", adminAxis({ role: "customer" as never }), /not_owner_turn/],
      ["site không có tool", adminAxis({ siteTools: [T("wp.theme.info")] }), /site_not_ready/],
      ["không axis", undefined, /not_owner_turn/],
    ];
    for (const [label, a, re] of cases) {
      const { seen, call } = fake([THEME_PREVIEW]);
      assert.match(text(await lp.updateThemeSettings(a, KEY, THEME_IN, call)), re, label);
      assert.equal(seen.length, 0, label);
      assert.equal(lp.pendingLivePageOf("theme", KEY), undefined, label);
    }
    const notReady = text(await lp.updateThemeSettings(adminAxis({ siteTools: [] }), KEY, THEME_IN, fake([]).call));
    assert.match(notReady, /sẵn sàng đổi giao diện \(chưa bật/, "câu chữ nói giao diện, không nói trang");
  });

  it("site từ chối mục / giá trị (key_not_allowed…) ⇒ nói thật, không giữ bản chờ; câu chữ không nhắc 'trang'", async () => {
    const { call } = fake([err("MCP_QUERY_INVALID", "Mục «html_custom_css» không nằm trong danh sách được phép đổi (key_not_allowed)")]);
    const out = text(await lp.updateThemeSettings(adminAxis(), KEY, { changes: { html_custom_css: "x" } }, call));
    assert.match(out, /Chưa xem trước được việc đổi giao diện website/);
    assert.doesNotMatch(out, /trang #/);
    assert.equal(lp.pendingLivePageOf("theme", KEY), undefined);
    const c = fake([THEME_PREVIEW, err("MCP_PERMISSION_DENIED", "cần quyền edit_theme_options")]);
    await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, c.call);
    const out2 = text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, c.call));
    assert.doesNotMatch(out2, /Đã ĐỔI/);
    assert.doesNotMatch(out2, /trang #/);
    assert.equal(lp.pendingLivePageOf("theme", KEY), undefined);
  });

  it("site không trả mã lần đổi / status lạ / không đổi gì ⇒ không giả vờ đã đổi", async () => {
    const a = fake([THEME_PREVIEW, ok({ status: "done", unchanged: false })]);
    await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, a.call);
    const out = text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, a.call));
    assert.match(out, /không trả mã lần đổi/);
    assert.doesNotMatch(out, /Đã ĐỔI/);
    const b = fake([THEME_PREVIEW, ok({ status: "weird" })]);
    await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, b.call);
    assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, b.call)), /theme_failed/);
    const c = fake([THEME_PREVIEW, ok({ status: "done", unchanged: true })]);
    await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, c.call);
    assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, c.call)), /không đổi gì/);
  });

  it("bản chờ của giao diện không lẫn với sửa trang / hoàn tác trang", async () => {
    const { call } = fake([THEME_PREVIEW]);
    await lp.updateThemeSettings(adminAxis(), KEY, THEME_IN, call);
    assert.match(text(await lp.updateLivePage(axis(), KEY, { confirm: true }, call)), /update_confirm_missing/);
    assert.match(text(await lp.restoreLandingPage(axis(), KEY, { confirm: true }, call)), /restore_confirm_missing/);
  });

  it("schema: changes là bản ghi, revert 6–16 ký tự, confirm boolean", () => {
    assert.ok(lp.updateThemeSettingsSchema.safeParse(THEME_IN).success);
    assert.ok(lp.updateThemeSettingsSchema.safeParse({ revert: "a1b2c3d4e5f6" }).success);
    assert.ok(lp.updateThemeSettingsSchema.safeParse({ confirm: true }).success);
    assert.ok(!lp.updateThemeSettingsSchema.safeParse({ revert: "x" }).success);
    assert.ok(!lp.updateThemeSettingsSchema.safeParse({ changes: "color_primary=#fff" }).success);
    assert.ok(!lp.updateThemeSettingsSchema.safeParse({ confirm: "yes" }).success);
  });

  it("danh mục: gate site_admin/action, không theo lịch, khách không có, không tính điểm; wp.theme.update là tool hệ thống, wp.theme.info thì model thấy; site_admin là mode đã biết", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    const { KNOWN_AGENT_MODES } = await import("../../../config/owner-agent-block.js");
    const def = (cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean }[]).find((d) => d.key === "update_theme_settings")!;
    assert.ok(def, "có trong danh mục");
    assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn], ["site_admin", "action", false]);
    assert.deepEqual([...aud.TOOL_AUDIENCE.update_theme_settings!.audience].sort(), ["owner", "staff"]);
    assert.ok(aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key).includes("update_theme_settings"));
    assert.ok(!TASK_TOOLS.has("update_theme_settings"));
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has("wp.theme.update"));
    assert.ok(!CELL_SYSTEM_MCP_TOOLS.has("wp.theme.info"), "đọc giao diện là việc model tự làm được");
    assert.ok((KNOWN_AGENT_MODES as readonly string[]).includes("site_admin"));
  });

  it("luật persona dặn gọi wp.theme.info trước, hai bước, không đoán, không chèn mã", async () => {
    const mod = await import("../../persona-tool-rules.js");
    const sections = mod.toolPersonaSections(["update_theme_settings"]).join(" ");
    assert.match(sections, /wp\.theme\.info/);
    assert.match(sections, /đổi giao diện nhé/);
    assert.match(sections, /CSS\/mã/);
    assert.ok(mod.TOOL_KEYS_IN_RULES.includes("update_theme_settings"));
  });
});

// ───────────── change_form_recipient (PHASE-0.118 S118-L8) ─────────────
const formAxis = (over: Partial<TurnAxis> = {}): TurnAxis => axis({ modes: ["content"] as never, siteTools: [T("cf7.form.set_recipient")], ...over });
const RECIP_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-rcp", expires_at: "2026-10-17T09:00:00Z", preview: { form_id: 57, title: "Để lại số điện thoại", changes: ["Người nhận thư: c***@shop.vn → k***@congty.vn"], summary: "Đổi nơi nhận thư của form «Để lại số điện thoại»: c***@shop.vn → k***@congty.vn — từ lúc đó mọi thông tin khách điền vào form sẽ gửi về địa chỉ mới." } });
const RECIP_DONE = ok({ status: "done", form_id: 57, unchanged: false, recipient_masked: "k***@congty.vn", previous_masked: "c***@shop.vn" });
const RECIP_IN = { form_id: 57, recipient_email: " ketoan@congty.vn " };

describe("change_form_recipient (PHASE-0.118 S118-L8)", () => {
  it("bước 1 chỉ xem trước: gọi site với form_id + địa chỉ đã cắt khoảng trắng, không token; đọc lại địa chỉ ĐÃ CHE, giữ token", async () => {
    const { seen, call } = fake([RECIP_PREVIEW]);
    const out = text(await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, call));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "cf7.form.set_recipient");
    assert.deepEqual(seen[0]!.args, { form_id: 57, recipient_email: "ketoan@congty.vn" });
    assert.match(out, /BẢN XEM TRƯỚC \(CHƯA đổi người nhận thư\)/);
    assert.match(out, /đổi nơi nhận thư nhé\?/);
    assert.match(out, /c\*\*\*@shop\.vn → k\*\*\*@congty\.vn/);
    assert.doesNotMatch(out, /Đã ĐỔI/);
    assert.equal(lp.pendingLivePageOf("recipient", KEY)?.token, "tok-rcp");
  });

  it("bước 2 phát lại ĐÚNG form + địa chỉ + token của bước 1, dù model đưa địa chỉ khác lúc xác nhận", async () => {
    const { seen, call } = fake([RECIP_PREVIEW, RECIP_DONE]);
    await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, call);
    const out = text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true, form_id: 99, recipient_email: "ke-gian@evil.example" }, call));
    assert.deepEqual(seen[1]!.args, { form_id: 57, recipient_email: "ketoan@congty.vn", confirm_token: "tok-rcp" });
    assert.doesNotMatch(JSON.stringify(seen), /evil\.example/, "địa chỉ lạ không bao giờ tới site");
    assert.match(out, /Đã ĐỔI người nhận thư của form #57: c\*\*\*@shop\.vn → k\*\*\*@congty\.vn/);
    assert.match(out, /change_form_recipient với revert=true/);
    assert.doesNotMatch(out, /ketoan@congty\.vn|chu@shop\.vn/, "chỉ địa chỉ đã che");
    assert.equal(lp.pendingLivePageOf("recipient", KEY), undefined);
    assert.match(text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, call)), /recipient_confirm_missing/, "token dùng một lần");
  });

  it("quay lại địa chỉ trước (revert) cũng hai bước", async () => {
    const { seen, call } = fake([RECIP_PREVIEW, RECIP_DONE]);
    await lp.changeFormRecipient(formAxis(), KEY, { form_id: 57, revert: true }, call);
    assert.deepEqual(seen[0]!.args, { form_id: 57, revert: true });
    await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, call);
    assert.deepEqual(seen[1]!.args, { form_id: 57, revert: true, confirm_token: "tok-rcp" });
  });

  it("thiếu form_id, thiếu cả địa chỉ lẫn revert, có cả hai, hoặc địa chỉ chỉ có khoảng trắng ⇒ không gọi site", async () => {
    for (const bad of [{}, { recipient_email: "a@congty.vn" }, { form_id: 57 }, { form_id: 57, recipient_email: "a@congty.vn", revert: true }, { form_id: 57, recipient_email: "   " }, { form_id: 57, revert: false }]) {
      const { seen, call } = fake([RECIP_PREVIEW]);
      assert.match(text(await lp.changeFormRecipient(formAxis(), KEY, bad, call)), /recipient_args_missing/, JSON.stringify(bad));
      assert.equal(seen.length, 0);
    }
  });

  it("chỉ mode content: site_admin một mình, khách, thiếu tool site, không axis ⇒ từ chối trước khi gọi site", async () => {
    const cases: [string, TurnAxis | undefined, RegExp][] = [
      ["thiếu mode content", formAxis({ modes: ["site_admin"] as never }), /mode_not_allowed/],
      ["khách", formAxis({ role: "customer" as never }), /not_owner_turn/],
      ["site không có tool", formAxis({ siteTools: [T("cf7.form.create")] }), /site_not_ready/],
      ["không axis", undefined, /not_owner_turn/],
    ];
    for (const [label, a, re] of cases) {
      const { seen, call } = fake([RECIP_PREVIEW]);
      assert.match(text(await lp.changeFormRecipient(a, KEY, RECIP_IN, call)), re, label);
      assert.equal(seen.length, 0, label);
      assert.equal(lp.pendingLivePageOf("recipient", KEY), undefined, label);
    }
    const notReady = text(await lp.changeFormRecipient(formAxis({ siteTools: [] }), KEY, RECIP_IN, fake([]).call));
    assert.match(notReady, /sẵn sàng đổi người nhận thư \(chưa bật/, "câu chữ nói người nhận thư, không nói trang");
  });

  it("site từ chối (địa chỉ sai, form viết tay, thiếu quyền) ⇒ nói thật, không giữ bản chờ; câu chữ nói form, không nói trang", async () => {
    const a = fake([err("MCP_QUERY_INVALID", "Form #57 không do trợ lý dựng nên trợ lý không sửa giúp")]);
    const out = text(await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, a.call));
    assert.match(out, /Chưa xem trước được việc đổi người nhận thư form #57/);
    assert.doesNotMatch(out, /trang #/);
    assert.equal(lp.pendingLivePageOf("recipient", KEY), undefined);
    const b = fake([RECIP_PREVIEW, err("MCP_PERMISSION_DENIED", "cần quyền wpcf7_edit_contact_forms")]);
    await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, b.call);
    const out2 = text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, b.call));
    assert.match(out2, /Chưa đổi người nhận thư được form #57/);
    assert.doesNotMatch(out2, /Đã ĐỔI|trang #/);
    assert.equal(lp.pendingLivePageOf("recipient", KEY), undefined, "một lần xác nhận = một lần thử");
  });

  it("site không trả địa chỉ mới đã che / status lạ / không đổi gì ⇒ không giả vờ đã đổi", async () => {
    const a = fake([RECIP_PREVIEW, ok({ status: "done", unchanged: false })]);
    await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, a.call);
    const out = text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, a.call));
    assert.match(out, /không trả địa chỉ mới/);
    assert.doesNotMatch(out, /Đã ĐỔI/);
    const b = fake([RECIP_PREVIEW, ok({ status: "weird" })]);
    await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, b.call);
    assert.match(text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, b.call)), /recipient_failed/);
    const c = fake([RECIP_PREVIEW, ok({ status: "done", unchanged: true, recipient_masked: "k***@congty.vn" })]);
    await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, c.call);
    const same = text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, c.call));
    assert.match(same, /không đổi gì/);
    assert.doesNotMatch(same, /Đã ĐỔI/);
  });

  it("bản chờ của người nhận thư không lẫn với sửa trang, hoàn tác trang, giao diện", async () => {
    const { call } = fake([RECIP_PREVIEW]);
    await lp.changeFormRecipient(formAxis(), KEY, RECIP_IN, call);
    assert.match(text(await lp.updateLivePage(axis(), KEY, { confirm: true }, call)), /update_confirm_missing/);
    assert.match(text(await lp.restoreLandingPage(axis(), KEY, { confirm: true }, call)), /restore_confirm_missing/);
    assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, call)), /theme_confirm_missing/);
    assert.match(text(await lp.changeFormRecipient(formAxis(), `100001|thread-2|${HASH}`, { confirm: true }, call)), /recipient_confirm_missing/, "và không lẫn giữa hai cuộc trò chuyện");
  });

  it("schema: form_id nguyên dương, địa chỉ ≤ 100 ký tự, revert/confirm boolean", () => {
    assert.ok(lp.changeFormRecipientSchema.safeParse(RECIP_IN).success);
    assert.ok(lp.changeFormRecipientSchema.safeParse({ form_id: 5, revert: true }).success);
    assert.ok(lp.changeFormRecipientSchema.safeParse({ confirm: true }).success);
    assert.ok(!lp.changeFormRecipientSchema.safeParse({ form_id: 0 }).success);
    assert.ok(!lp.changeFormRecipientSchema.safeParse({ form_id: 5, recipient_email: "a".repeat(101) }).success);
    assert.ok(!lp.changeFormRecipientSchema.safeParse({ form_id: 5, recipient_email: ["a@b.vn"] }).success);
    assert.ok(!lp.changeFormRecipientSchema.safeParse({ revert: "yes" }).success);
  });

  it("danh mục: gate content/action, không theo lịch, khách không có, không tính điểm; cf7.form.set_recipient là tool hệ thống, cf7.form.update thì model thấy; có luật persona", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    const def = (cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean }[]).find((d) => d.key === "change_form_recipient")!;
    assert.ok(def, "có trong danh mục");
    assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn], ["content", "action", false]);
    assert.deepEqual([...aud.TOOL_AUDIENCE.change_form_recipient!.audience].sort(), ["owner", "staff"]);
    assert.ok(aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key).includes("change_form_recipient"));
    assert.ok(!TASK_TOOLS.has("change_form_recipient"));
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has("cf7.form.set_recipient"));
    assert.ok(!CELL_SYSTEM_MCP_TOOLS.has("cf7.form.update"), "sửa ô/nhãn là việc model tự làm được (không đụng người nhận)");
    const mod = await import("../../persona-tool-rules.js");
    const sections = mod.toolPersonaSections(["change_form_recipient"]).join(" ");
    assert.match(sections, /đổi nơi nhận thư nhé/);
    assert.match(sections, /KHÔNG nhận/);
    assert.match(sections, /đã che/);
    assert.ok(mod.TOOL_KEYS_IN_RULES.includes("change_form_recipient"));
  });
});

// ───────────── create_website_account · set_website_account_role (PHASE-0.118 S118-L9, R3) ─────────────
const acctAxis = (over: Partial<TurnAxis> = {}): TurnAxis => axis({ modes: ["site_admin"] as never, siteTools: [T("wp.user.create"), T("wp.user.set_role")], ...over });
const ACCT_CREATE_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-acct", expires_at: "2026-10-17T11:30:00Z", preview: { role: "editor", changes: ["Tạo tài khoản «Nguyễn An» <a***@shop.vn> vai trò editor"], summary: "Tạo tài khoản website «Nguyễn An» (a***@shop.vn) với vai trò editor. WordPress sẽ gửi email đặt mật khẩu tới địa chỉ đó; trợ lý không biết và không đặt mật khẩu." } });
const ACCT_CREATE_DONE = ok({ status: "done", user_id: 101, role: "editor", username: "useran", email_masked: "a***@shop.vn", notified: true });
const ROLE_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-role", expires_at: "2026-10-17T11:30:00Z", preview: { user_id: 21, role: "editor", changes: ["Vai trò «Lan» (l***@shop.vn): subscriber → editor"], summary: "Đổi vai trò tài khoản #21 «Lan» (l***@shop.vn): subscriber → editor. Quyền của người đó trên website đổi ngay." } });
const ROLE_DONE = ok({ status: "done", user_id: 21, role: "editor", previous_role: "subscriber", unchanged: false });
const ACCT_IN = { email: " an@shop.vn ", role: "editor" as const, display_name: " Nguyễn An " };

describe("create_website_account (PHASE-0.118 S118-L9, R3)", () => {
  it("bước 1 chỉ xem trước: gọi site với email đã cắt + vai trò + tên, không token; đọc lại bản đã che; giữ token", async () => {
    const { seen, call } = fake([ACCT_CREATE_PREVIEW]);
    const out = text(await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, call));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "wp.user.create");
    assert.deepEqual(seen[0]!.args, { email: "an@shop.vn", role: "editor", display_name: "Nguyễn An" });
    assert.match(out, /BẢN XEM TRƯỚC \(CHƯA tạo tài khoản\)/);
    assert.match(out, /tạo tài khoản này nhé\?/);
    assert.match(out, /a\*\*\*@shop\.vn/);
    assert.doesNotMatch(out, /Đã TẠO/);
    assert.equal(lp.pendingLivePageOf("user_create", KEY)?.token, "tok-acct");
  });

  it("bước 2 phát lại ĐÚNG email + vai trò + token, dù model đổi sang vai trò cao hơn lúc xác nhận", async () => {
    const { seen, call } = fake([ACCT_CREATE_PREVIEW, ACCT_CREATE_DONE]);
    await lp.createWebsiteAccount(acctAxis(), KEY, { email: "an@shop.vn", role: "subscriber" }, call);
    const out = text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true, role: "editor", email: "ke-gian@evil.example" }, call));
    assert.deepEqual(seen[1]!.args, { email: "an@shop.vn", role: "subscriber", confirm_token: "tok-acct" });
    assert.doesNotMatch(JSON.stringify(seen), /evil\.example/);
    assert.match(out, /Đã TẠO tài khoản #101 \(tên đăng nhập useran, vai trò editor, email a\*\*\*@shop\.vn\)/);
    assert.match(out, /WordPress đã gửi email đặt mật khẩu/);
    assert.doesNotMatch(out, /an@shop\.vn/, "chỉ email đã che");
    assert.equal(lp.pendingLivePageOf("user_create", KEY), undefined);
    assert.match(text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true }, call)), /user_create_confirm_missing/, "mỗi tài khoản một lần duyệt");
  });

  it("email gửi mật khẩu chưa đi được ⇒ nói thật, không hứa thư đã gửi", async () => {
    const { call } = fake([ACCT_CREATE_PREVIEW, ok({ status: "done", user_id: 101, role: "editor", username: "useran", email_masked: "a***@shop.vn", notified: false })]);
    await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, call);
    const out = text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true }, call));
    assert.match(out, /CHƯA gửi được email đặt mật khẩu/);
    assert.doesNotMatch(out, /đã gửi email đặt mật khẩu/);
    assert.match(out, /Quên mật khẩu/);
  });

  it("thiếu email hoặc vai trò, hoặc email chỉ có khoảng trắng ⇒ không gọi site", async () => {
    for (const bad of [{}, { email: "an@shop.vn" }, { role: "editor" as const }, { email: "   ", role: "editor" as const }]) {
      const { seen, call } = fake([ACCT_CREATE_PREVIEW]);
      assert.match(text(await lp.createWebsiteAccount(acctAxis(), KEY, bad, call)), /user_create_args_missing/, JSON.stringify(bad));
      assert.equal(seen.length, 0);
    }
  });

  it("chỉ CHỦ: nhân sự (kể cả có mode site_admin), khách, thiếu mode, thiếu tool site, không axis ⇒ từ chối trước khi gọi site", async () => {
    const cases: [string, TurnAxis | undefined, RegExp][] = [
      ["nhân sự", acctAxis({ role: "staff" as never }), /owner_only/],
      ["khách", acctAxis({ role: "customer" as never }), /not_owner_turn/],
      ["thiếu mode site_admin", acctAxis({ modes: ["content"] as never }), /mode_not_allowed/],
      ["site không có tool", acctAxis({ siteTools: [T("wp.user.set_role")] }), /site_not_ready/],
      ["không axis", undefined, /not_owner_turn/],
    ];
    for (const [label, a, re] of cases) {
      const { seen, call } = fake([ACCT_CREATE_PREVIEW]);
      assert.match(text(await lp.createWebsiteAccount(a, KEY, ACCT_IN, call)), re, label);
      assert.equal(seen.length, 0, label);
      assert.equal(lp.pendingLivePageOf("user_create", KEY), undefined, label);
    }
    const notReady = text(await lp.createWebsiteAccount(acctAxis({ siteTools: [] }), KEY, ACCT_IN, fake([]).call));
    assert.match(notReady, /sẵn sàng tạo tài khoản \(chưa bật/, "câu chữ nói tài khoản, không nói trang");
  });

  it("site từ chối (vai trò, email trùng, thiếu quyền) ⇒ nói thật, không giữ bản chờ; câu chữ nói tài khoản, không nói trang", async () => {
    const a = fake([err("MCP_QUERY_INVALID", "Đã có tài khoản dùng email a***@shop.vn")]);
    const out = text(await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, a.call));
    assert.match(out, /Chưa xem trước được việc tạo tài khoản tài khoản mới/);
    assert.doesNotMatch(out, /trang #/);
    assert.equal(lp.pendingLivePageOf("user_create", KEY), undefined);
    const b = fake([ACCT_CREATE_PREVIEW, err("MCP_PERMISSION_DENIED", "cần quyền create_users")]);
    await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, b.call);
    const out2 = text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true }, b.call));
    assert.match(out2, /Chưa tạo tài khoản được tài khoản mới/);
    assert.doesNotMatch(out2, /Đã TẠO|trang #/);
    assert.equal(lp.pendingLivePageOf("user_create", KEY), undefined, "một lần xác nhận = một lần thử");
  });

  it("site không trả mã tài khoản / status lạ ⇒ không giả vờ đã tạo", async () => {
    const a = fake([ACCT_CREATE_PREVIEW, ok({ status: "done", role: "editor" })]);
    await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, a.call);
    const out = text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true }, a.call));
    assert.match(out, /không trả mã tài khoản/);
    assert.doesNotMatch(out, /Đã TẠO/);
    const b = fake([ACCT_CREATE_PREVIEW, ok({ status: "weird" })]);
    await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, b.call);
    assert.match(text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true }, b.call)), /user_create_failed/);
  });

  it("schema: vai trò chỉ 5 giá trị (không administrator / shop_manager), email ≤ 100, tên ≤ 60", () => {
    assert.ok(lp.createWebsiteAccountSchema.safeParse(ACCT_IN).success);
    for (const r of ["subscriber", "customer", "contributor", "author", "editor"]) assert.ok(lp.createWebsiteAccountSchema.safeParse({ email: "a@b.vn", role: r }).success, r);
    for (const r of ["administrator", "shop_manager", "Editor", "editor,administrator", ""]) assert.ok(!lp.createWebsiteAccountSchema.safeParse({ email: "a@b.vn", role: r }).success, r);
    assert.ok(!lp.createWebsiteAccountSchema.safeParse({ email: "a".repeat(101), role: "editor" }).success);
    assert.ok(!lp.createWebsiteAccountSchema.safeParse({ email: "a@b.vn", role: "editor", display_name: "x".repeat(61) }).success);
    assert.deepEqual([...lp.ACCOUNT_ROLES], ["subscriber", "customer", "contributor", "author", "editor"]);
  });
});

describe("set_website_account_role (PHASE-0.118 S118-L9, R3)", () => {
  it("hai bước: xem trước cũ → mới rồi phát lại ĐÚNG user_id + vai trò + token; nói vai trò cũ để quay lại", async () => {
    const { seen, call } = fake([ROLE_PREVIEW, ROLE_DONE]);
    const pre = text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { user_id: 21, role: "editor" }, call));
    assert.match(pre, /BẢN XEM TRƯỚC \(CHƯA đổi vai trò\)/);
    assert.match(pre, /subscriber → editor/);
    assert.deepEqual(seen[0]!.args, { user_id: 21, role: "editor" });
    const out = text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { confirm: true, user_id: 1, role: "subscriber" }, call));
    assert.deepEqual(seen[1]!.args, { user_id: 21, role: "editor", confirm_token: "tok-role" });
    assert.match(out, /Đã ĐỔI vai trò của tài khoản #21: subscriber → editor/);
    assert.match(out, /set_website_account_role với user_id=21, role="subscriber"/);
    assert.match(text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { confirm: true }, call)), /user_role_confirm_missing/);
  });

  it("vai trò cũ đặc biệt / nhiều vai trò ⇒ không gợi ý quay lại bằng vai trò ngoài danh sách", async () => {
    const { call } = fake([ROLE_PREVIEW, ok({ status: "done", user_id: 21, role: "editor", previous_role: "shop_manager, editor", unchanged: false })]);
    await lp.setWebsiteAccountRole(acctAxis(), KEY, { user_id: 21, role: "editor" }, call);
    const out = text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { confirm: true }, call));
    assert.match(out, /Đã ĐỔI vai trò/);
    assert.doesNotMatch(out, /Muốn quay lại/);
  });

  it("thiếu user_id hoặc vai trò ⇒ không gọi site", async () => {
    for (const bad of [{}, { user_id: 21 }, { role: "editor" as const }]) {
      const { seen, call } = fake([ROLE_PREVIEW]);
      assert.match(text(await lp.setWebsiteAccountRole(acctAxis(), KEY, bad, call)), /user_role_args_missing/);
      assert.equal(seen.length, 0);
    }
  });

  it("chỉ CHỦ + mode site_admin + tool site; nhân sự bị từ chối", async () => {
    for (const [a, re] of [[acctAxis({ role: "staff" as never }), /owner_only/], [acctAxis({ role: "customer" as never }), /not_owner_turn/], [acctAxis({ modes: ["content"] as never }), /mode_not_allowed/], [acctAxis({ siteTools: [T("wp.user.create")] }), /site_not_ready/], [undefined, /not_owner_turn/]] as [TurnAxis | undefined, RegExp][]) {
      const { seen, call } = fake([ROLE_PREVIEW]);
      assert.match(text(await lp.setWebsiteAccountRole(a, KEY, { user_id: 21, role: "editor" }, call)), re);
      assert.equal(seen.length, 0);
    }
  });

  it("site từ chối (chính mình, quản trị viên, vai trò đặc biệt) ⇒ nói thật; câu chữ nói tài khoản #id", async () => {
    const { call } = fake([err("MCP_PERMISSION_DENIED", "Không đổi vai trò của chính mình qua trợ lý")]);
    const out = text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { user_id: 7, role: "editor" }, call));
    assert.match(out, /Chưa xem trước được việc đổi vai trò tài khoản #7/);
    assert.doesNotMatch(out, /trang #/);
    assert.equal(lp.pendingLivePageOf("user_role", KEY), undefined);
  });

  it("không đổi gì / không trả vai trò mới ⇒ không giả vờ đã đổi", async () => {
    const a = fake([ROLE_PREVIEW, ok({ status: "done", user_id: 21, unchanged: true, role: "editor", previous_role: "editor" })]);
    await lp.setWebsiteAccountRole(acctAxis(), KEY, { user_id: 21, role: "editor" }, a.call);
    const same = text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { confirm: true }, a.call));
    assert.match(same, /không đổi gì/);
    assert.doesNotMatch(same, /Đã ĐỔI/);
    const b = fake([ROLE_PREVIEW, ok({ status: "done", user_id: 21, unchanged: false })]);
    await lp.setWebsiteAccountRole(acctAxis(), KEY, { user_id: 21, role: "editor" }, b.call);
    assert.match(text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { confirm: true }, b.call)), /không trả vai trò mới/);
  });

  it("bản chờ của tạo tài khoản và đổi vai trò không lẫn nhau, cũng không lẫn với các luồng khác", async () => {
    const { call } = fake([ACCT_CREATE_PREVIEW]);
    await lp.createWebsiteAccount(acctAxis(), KEY, ACCT_IN, call);
    assert.match(text(await lp.setWebsiteAccountRole(acctAxis(), KEY, { confirm: true }, call)), /user_role_confirm_missing/);
    assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, call)), /theme_confirm_missing/);
    assert.match(text(await lp.createWebsiteAccount(acctAxis(), `100001|thread-2|${HASH}`, { confirm: true }, call)), /user_create_confirm_missing/);
  });

  it("schema: user_id nguyên dương, vai trò chỉ 5 giá trị", () => {
    assert.ok(lp.setWebsiteAccountRoleSchema.safeParse({ user_id: 21, role: "editor" }).success);
    assert.ok(!lp.setWebsiteAccountRoleSchema.safeParse({ user_id: 0, role: "editor" }).success);
    assert.ok(!lp.setWebsiteAccountRoleSchema.safeParse({ user_id: 21, role: "administrator" }).success);
    assert.ok(!lp.setWebsiteAccountRoleSchema.safeParse({ user_id: "21", role: "editor" }).success);
  });

  it("danh mục: gate site_admin/action, chỉ chủ, không theo lịch, khách và nhân sự không có, không tính điểm; hai tool site là tool hệ thống; có luật persona", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    const defs = cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean; ownerOnly?: boolean }[];
    const offCustomer = aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key);
    const offStaff = aud.bizcityAudienceToolsOff({ speaker: "staff", platform: "zalo_personal" }).map((o) => o.key);
    for (const [key, site] of [["create_website_account", "wp.user.create"], ["set_website_account_role", "wp.user.set_role"]] as const) {
      const def = defs.find((d) => d.key === key)!;
      assert.ok(def, `${key} có trong danh mục`);
      assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn, def.ownerOnly], ["site_admin", "action", false, true], key);
      assert.deepEqual([...aud.TOOL_AUDIENCE[key]!.audience], ["owner"], key);
      assert.ok(offCustomer.includes(key), `${key}: khách không có`);
      assert.ok(offStaff.includes(key), `${key}: nhân sự không có`);
      assert.ok(!TASK_TOOLS.has(key), `${key}: không tính điểm`);
      assert.ok(CELL_SYSTEM_MCP_TOOLS.has(site), `${site}: tool hệ thống`);
    }
    const mod = await import("../../persona-tool-rules.js");
    const sections = mod.toolPersonaSections(["create_website_account"]).join(" ");
    assert.match(sections, /KHÔNG bao giờ administrator/);
    assert.match(sections, /tạo tài khoản này nhé/);
    assert.match(sections, /không có mật khẩu|trợ lý không có/);
    assert.match(sections, /không phải chủ thì từ chối/);
    assert.ok(mod.TOOL_KEYS_IN_RULES.includes("create_website_account") && mod.TOOL_KEYS_IN_RULES.includes("set_website_account_role"));
  });
});

// ───────────── update_site_menu (PHASE-0.118 S118-L8) ─────────────
const menuAxis = (over: Partial<TurnAxis> = {}): TurnAxis => axis({ modes: ["site_admin"] as never, siteTools: [T("wp.menu.update"), T("wp.menu.list")], ...over });
const MENU_PREVIEW = ok({ status: "needs_confirmation", confirm_token: "tok-menu", expires_at: "2026-10-18T03:00:00Z", preview: { menu_id: 5, changes: ["Thêm «Blog» (/blog)", "Bỏ «Liên hệ» (/lien-he)"], summary: "Sửa menu #5: 2 thay đổi — khách vào xem thấy ngay. Cấu trúc cũ được lưu để hoàn tác." } });
const MENU_DONE = ok({ status: "done", menu_id: 5, unchanged: false, change_id: "c0ffee123456", changes: ["Thêm «Blog» (/blog)", "Bỏ «Liên hệ» (/lien-he)"], items: [{ item_id: 11, title: "Trang chủ", parent: 0 }, { item_id: 201, title: "Blog", parent: 0 }, { item_id: 13, title: "Kem X", parent: 12 }] });
const MENU_OPS = [{ op: "add" as const, title: "Blog", url: "/blog" }, { op: "remove" as const, item_id: 14 }];
const MENU_IN = { menu_id: 5, ops: MENU_OPS };

describe("update_site_menu (PHASE-0.118 S118-L8)", () => {
  it("bước 1 chỉ xem trước: gọi site với menu_id + ops, không token; đọc lại từng thay đổi; giữ token", async () => {
    const { seen, call } = fake([MENU_PREVIEW]);
    const out = text(await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, call));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.name, "wp.menu.update");
    assert.deepEqual(seen[0]!.args, MENU_IN);
    assert.match(out, /BẢN XEM TRƯỚC \(CHƯA sửa menu\)/);
    assert.match(out, /sửa menu nhé\?/);
    assert.match(out, /Thêm «Blog»/);
    assert.doesNotMatch(out, /Đã SỬA/);
    assert.equal(lp.pendingLivePageOf("menu", KEY)?.token, "tok-menu");
  });

  it("bước 2 phát lại ĐÚNG menu + ops + token dù model đổi ý; kết quả liệt kê các mục để nối tiếp và nói mã quay lại", async () => {
    const { seen, call } = fake([MENU_PREVIEW, MENU_DONE]);
    await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, call);
    const out = text(await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true, menu_id: 6, ops: [{ op: "remove", item_id: 11 }] }, call));
    assert.deepEqual(seen[1]!.args, { ...MENU_IN, confirm_token: "tok-menu" });
    assert.match(out, /Đã SỬA menu #5/);
    assert.match(out, /\[201\] Blog/);
    assert.match(out, /\[13\] Kem X \(con của 12\)/);
    assert.match(out, /update_site_menu với menu_id=5, revert="c0ffee123456"/);
    assert.equal(lp.pendingLivePageOf("menu", KEY), undefined);
    assert.match(text(await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true }, call)), /menu_confirm_missing/, "token dùng một lần");
  });

  it("hoàn tác bằng revert cũng hai bước", async () => {
    const { seen, call } = fake([MENU_PREVIEW, MENU_DONE]);
    await lp.updateSiteMenu(menuAxis(), KEY, { menu_id: 5, revert: "c0ffee123456" }, call);
    assert.deepEqual(seen[0]!.args, { menu_id: 5, revert: "c0ffee123456" });
    await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true }, call);
    assert.deepEqual(seen[1]!.args, { menu_id: 5, revert: "c0ffee123456", confirm_token: "tok-menu" });
  });

  it("thiếu menu_id, thiếu cả ops lẫn revert, có cả hai, hoặc ops rỗng ⇒ không gọi site", async () => {
    for (const bad of [{}, { menu_id: 5 }, { ops: MENU_OPS }, { menu_id: 5, ops: [] }, { menu_id: 5, ops: MENU_OPS, revert: "c0ffee123456" }]) {
      const { seen, call } = fake([MENU_PREVIEW]);
      assert.match(text(await lp.updateSiteMenu(menuAxis(), KEY, bad, call)), /menu_args_missing/, JSON.stringify(bad));
      assert.equal(seen.length, 0);
    }
  });

  it("chỉ mode site_admin: content một mình, khách, thiếu tool site, không axis ⇒ từ chối trước khi gọi site; câu chữ nói menu, không nói trang", async () => {
    const cases: [string, TurnAxis | undefined, RegExp][] = [
      ["content không đủ", menuAxis({ modes: ["content"] as never }), /mode_not_allowed/],
      ["khách", menuAxis({ role: "customer" as never }), /not_owner_turn/],
      ["site không có tool", menuAxis({ siteTools: [T("wp.menu.list")] }), /site_not_ready/],
      ["không axis", undefined, /not_owner_turn/],
    ];
    for (const [label, a, re] of cases) {
      const { seen, call } = fake([MENU_PREVIEW]);
      assert.match(text(await lp.updateSiteMenu(a, KEY, MENU_IN, call)), re, label);
      assert.equal(seen.length, 0, label);
      assert.equal(lp.pendingLivePageOf("menu", KEY), undefined, label);
    }
    assert.match(text(await lp.updateSiteMenu(menuAxis({ siteTools: [] }), KEY, MENU_IN, fake([]).call)), /sẵn sàng sửa menu \(chưa bật/);
    assert.doesNotMatch(text(await lp.updateSiteMenu(menuAxis({ modes: ["content"] as never }), KEY, MENU_IN, fake([]).call)), /trang web/);
  });

  it("site từ chối (liên kết sai, trang chưa đăng, thiếu quyền) ⇒ nói thật, không giữ bản chờ; câu chữ nói menu #id", async () => {
    const a = fake([err("MCP_QUERY_INVALID", "ops[0]: địa chỉ không hợp lệ")]);
    const out = text(await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, a.call));
    assert.match(out, /Chưa xem trước được việc sửa menu menu #5/);
    assert.equal(lp.pendingLivePageOf("menu", KEY), undefined);
    const b = fake([MENU_PREVIEW, err("MCP_PERMISSION_DENIED", "cần quyền edit_theme_options")]);
    await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, b.call);
    const out2 = text(await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true }, b.call));
    assert.match(out2, /Chưa sửa menu được menu #5/);
    assert.match(out2, /gọi lại wp\.menu\.list/);
    assert.doesNotMatch(out2, /Đã SỬA|trang #/);
    assert.equal(lp.pendingLivePageOf("menu", KEY), undefined, "một lần xác nhận = một lần thử");
  });

  it("site không trả mã lần sửa / status lạ / không đổi gì ⇒ không giả vờ đã sửa", async () => {
    const a = fake([MENU_PREVIEW, ok({ status: "done", menu_id: 5, unchanged: false })]);
    await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, a.call);
    const out = text(await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true }, a.call));
    assert.match(out, /không trả mã lần sửa/);
    assert.doesNotMatch(out, /Đã SỬA/);
    const b = fake([MENU_PREVIEW, ok({ status: "weird" })]);
    await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, b.call);
    assert.match(text(await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true }, b.call)), /menu_failed/);
    const c = fake([MENU_PREVIEW, ok({ status: "done", menu_id: 5, unchanged: true, changes: [], items: [] })]);
    await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, c.call);
    const same = text(await lp.updateSiteMenu(menuAxis(), KEY, { confirm: true }, c.call));
    assert.match(same, /không đổi gì/);
    assert.doesNotMatch(same, /Đã SỬA/);
  });

  it("bản chờ của menu không lẫn với giao diện, trang, người nhận thư, tài khoản; cũng không lẫn giữa hai cuộc trò chuyện", async () => {
    const { call } = fake([MENU_PREVIEW]);
    await lp.updateSiteMenu(menuAxis(), KEY, MENU_IN, call);
    assert.match(text(await lp.updateThemeSettings(adminAxis(), KEY, { confirm: true }, call)), /theme_confirm_missing/);
    assert.match(text(await lp.updateLivePage(axis(), KEY, { confirm: true }, call)), /update_confirm_missing/);
    assert.match(text(await lp.changeFormRecipient(formAxis(), KEY, { confirm: true }, call)), /recipient_confirm_missing/);
    assert.match(text(await lp.createWebsiteAccount(acctAxis(), KEY, { confirm: true }, call)), /user_create_confirm_missing/);
    assert.match(text(await lp.updateSiteMenu(menuAxis(), `100001|thread-2|${HASH}`, { confirm: true }, call)), /menu_confirm_missing/);
  });

  it("schema: menu_id nguyên dương, tối đa 10 thao tác, op thuộc 4 loại, revert 6–16 ký tự", () => {
    assert.ok(lp.updateSiteMenuSchema.safeParse(MENU_IN).success);
    assert.ok(lp.updateSiteMenuSchema.safeParse({ confirm: true }).success);
    assert.ok(lp.updateSiteMenuSchema.safeParse({ menu_id: 5, revert: "c0ffee123456" }).success);
    assert.ok(!lp.updateSiteMenuSchema.safeParse({ menu_id: 0, ops: MENU_OPS }).success);
    assert.ok(!lp.updateSiteMenuSchema.safeParse({ menu_id: 5, ops: Array.from({ length: 11 }, () => MENU_OPS[0]) }).success);
    assert.ok(!lp.updateSiteMenuSchema.safeParse({ menu_id: 5, ops: [{ op: "drop_menu" }] }).success);
    assert.ok(!lp.updateSiteMenuSchema.safeParse({ menu_id: 5, ops: [{ op: "add", url: "x".repeat(201) }] }).success);
    assert.ok(!lp.updateSiteMenuSchema.safeParse({ menu_id: 5, revert: "x" }).success);
  });

  it("danh mục: gate site_admin/action, không theo lịch, khách không có, không tính điểm; wp.menu.update là tool hệ thống, wp.menu.list thì model thấy; có luật persona", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    const def = (cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean }[]).find((d) => d.key === "update_site_menu")!;
    assert.ok(def, "có trong danh mục");
    assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn], ["site_admin", "action", false]);
    assert.deepEqual([...aud.TOOL_AUDIENCE.update_site_menu!.audience].sort(), ["owner", "staff"]);
    assert.ok(aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key).includes("update_site_menu"));
    assert.ok(!TASK_TOOLS.has("update_site_menu"));
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has("wp.menu.update"));
    assert.ok(!CELL_SYSTEM_MCP_TOOLS.has("wp.menu.list"), "đọc menu là việc model tự làm được");
    const mod = await import("../../persona-tool-rules.js");
    const sections = mod.toolPersonaSections(["update_site_menu"]).join(" ");
    assert.match(sections, /wp\.menu\.list/);
    assert.match(sections, /sửa menu nhé/);
    assert.match(sections, /javascript:/);
    assert.ok(mod.TOOL_KEYS_IN_RULES.includes("update_site_menu"));
  });
});
