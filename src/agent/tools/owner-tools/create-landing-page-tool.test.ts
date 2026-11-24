// @axis twin-agent-axis@1 tool create_landing_page
// [2026-10-16 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — create_landing_page: hai lời gọi site theo thứ tự, page-spec@1, lỗi từng bước, khách không có tool.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";
import type { SiteToolDescriptor } from "../../../brain-core/mcp/site-tools.js";
import type { HubMcpResult } from "../../../brain-core/mcp/hub-mcp-client.js";

let dataDir = "";
let client: typeof import("../../../brain-core/mcp/hub-mcp-client.js");
let lp: typeof import("./create-landing-page-tool.js");

const HASH = "bb22".repeat(16);
const T = (name: string) => ({ name, inputSchema: { type: "object" } }) as unknown as SiteToolDescriptor;
const axis = (over: Partial<TurnAxis> = {}): TurnAxis =>
  ({
    surface: "zalo_personal", role: "owner", modes: ["content"], blocks: ["base", "owner_agent"], userHash: HASH,
    traceId: "zh-7-100001-lp", tenantId: 7, accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [],
    captured: 0, rememberCalls: 0, siteTools: [T("cf7.form.create"), T("wp.landing.draft")], ...over,
  }) as TurnAxis;

const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } });
const err = (code: string, message: string): HubMcpResult => ({ ok: true, result: { isError: true, structuredContent: { success: false, code, message, error: { code, message, hint: "" } } } });
const FORM = ok({ form_id: 57, shortcode: '[contact-form-7 id="57"]', recipient_masked: "ch***@gmail.com" });
const PAGE = ok({ page_id: 901, title: "Kem X", status: "draft", transport: "flatsome", preview_url: "https://shop.example/?page_id=901&preview=true&n=abc", edit_url: "https://shop.example/wp-admin/post.php?post=901&action=edit", sections: 5, spec_hash: "h1" });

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

const FULL = {
  title: "Kem X ưu đãi", slug: "kem-x", headline: "Kem X - da sáng sau 7 ngày", subheadline: "Thành phần dịu nhẹ",
  benefits: [{ title: "Dịu nhẹ", text: "Hợp da nhạy cảm" }, { title: "Nhanh", text: "Thấy rõ sau 7 ngày" }],
  body: "Kem X dành cho da khô.", cta_label: "Đặt ngay", cta_phone: "0901 234 567",
  form: { enabled: true, title: "Đăng ký tư vấn", fields: [{ type: "text" as const, name: "ho_ten", label: "Họ tên", required: true }, { type: "tel" as const, name: "sdt", label: "Số điện thoại", required: true }], submit_label: "Gửi", success_message: "Cảm ơn bạn!" },
};

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../../../brain-core/mcp/hub-mcp-client.js");
  client.setHubMcpFetchForTest((async () => new Response("{}")) as typeof fetch);
  lp = await import("./create-landing-page-tool.js");
});
after(() => {
  client.setHubMcpFetchForTest(null);
  cleanupTestEnv(dataDir);
});

describe("createLandingPage (PHASE-0.118)", () => {
  it("có form: hai lời gọi ghi theo thứ tự, spec đúng page-spec@1, chữ trả về có link xem trước", async () => {
    const { seen, call } = fake([FORM, PAGE]);
    const out = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse(FULL), call);
    assert.deepEqual(seen.map((s) => s.name), ["cf7.form.create", "wp.landing.draft"]);
    assert.ok(seen.every((s) => s.readOnly === false), "ghi ⇒ trần 8 s");
    assert.deepEqual(seen[0]!.args, { title: "Đăng ký tư vấn", fields: FULL.form.fields, submit_label: "Gửi", success_message: "Cảm ơn bạn!" });
    assert.deepEqual(seen[1]!.args, {
      spec: {
        title: "Kem X ưu đãi", slug: "kem-x", kind: "landing",
        sections: [
          { type: "hero", headline: "Kem X - da sáng sau 7 ngày", sub: "Thành phần dịu nhẹ", cta: { label: "Đặt ngay", target: "#form" } },
          { type: "benefits", items: [{ title: "Dịu nhẹ", text: "Hợp da nhạy cảm" }, { title: "Nhanh", text: "Thấy rõ sau 7 ngày" }] },
          { type: "text", body: "Kem X dành cho da khô." },
          { type: "form", form_ref: "cf7:57", anchor: "form", title: "Đăng ký tư vấn" },
          { type: "cta", headline: "Kem X - da sáng sau 7 ngày", button: { label: "Đặt ngay", tel: "0901234567" } },
        ],
      },
    });
    const text = String(out.text);
    assert.ok(text.includes("https://shop.example/?page_id=901&preview=true&n=abc"));
    assert.ok(text.includes("bản nháp (chưa công khai)") && text.includes("Flatsome") && text.includes("mã 57") && text.includes("post=901"));
    assert.ok(text.split("\n").length <= 6);
    assert.ok(!/đã đăng|công khai xong/i.test(text));
  });

  it("không form: một lời gọi; nút trỏ tới số gọi, hoặc '#' khi không có số", async () => {
    const a = fake([PAGE]);
    await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse({ title: "T", headline: "H", cta_phone: "+84 901 234 567" }), a.call);
    assert.deepEqual(a.seen.map((s) => s.name), ["wp.landing.draft"]);
    assert.deepEqual(a.seen[0]!.args.spec.sections[0], { type: "hero", headline: "H", cta: { label: "Đặt ngay", target: "tel:+84901234567" } });
    const b = fake([PAGE]);
    await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse({ title: "T", headline: "H" }), b.call);
    assert.equal(b.seen[0]!.args.spec.sections[0].cta.target, "#");
    assert.equal(b.seen[0]!.args.spec.sections.length, 1);
  });

  it("form lỗi ⇒ KHÔNG gọi tạo trang, nói rõ bước hỏng", async () => {
    const { seen, call } = fake([err("MCP_TOOL_ERROR", "CF7 chưa cài"), PAGE]);
    const out = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse(FULL), call);
    assert.equal(seen.length, 1);
    assert.ok(JSON.stringify(out.text).includes("CF7 chưa cài") && JSON.stringify(out.text).includes("CHƯA tạo trang"));
  });

  it("trang lỗi sau khi form đã tạo ⇒ nói form tồn tại (mã) và trang hỏng, không gọi lại", async () => {
    const { seen, call } = fake([FORM, err("MCP_TOOL_ERROR", "Không dựng được shortcode")]);
    const out = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse(FULL), call);
    assert.equal(seen.length, 2);
    assert.equal(out.formId, 57);
    const t = JSON.stringify(out.text);
    assert.ok(t.includes("mã 57") && t.includes("Không dựng được shortcode") && t.includes("CHƯA tạo"));
  });

  it("site từ chối theo chính sách ⇒ lời từ chối của site nguyên văn (nêu quyền thiếu)", async () => {
    const { call } = fake([err("MCP_SCOPE_DENIED", "Thiếu quyền edit_pages để tạo trang.")]);
    const out = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse({ title: "T", headline: "H" }), call);
    const t = JSON.stringify(out.text);
    assert.ok(t.includes("MCP_SCOPE_DENIED") && t.includes("Thiếu quyền edit_pages để tạo trang."));
  });

  it("site không quảng bá tool / lượt không đủ điều kiện / thiếu mode ⇒ báo chưa sẵn sàng, không gọi gì", async () => {
    const { seen, call } = fake([PAGE]);
    const input = lp.createLandingPageSchema.parse(FULL);
    assert.ok(JSON.stringify((await lp.createLandingPage(axis({ siteTools: [] }), input, call)).text).includes("site_not_ready"));
    assert.ok(JSON.stringify((await lp.createLandingPage(axis({ siteTools: [T("wp.landing.draft")] }), input, call)).text).includes("site_not_ready"), "có form mà thiếu cf7.form.create");
    assert.ok(JSON.stringify((await lp.createLandingPage(axis({ siteTools: undefined }), input, call)).text).includes("site_not_ready"));
    assert.ok(JSON.stringify((await lp.createLandingPage(axis({ userHash: "" }), input, call)).text).includes("site_not_ready"));
    assert.ok(JSON.stringify((await lp.createLandingPage(axis({ modes: ["notebook"] }), input, call)).text).includes("mode_not_allowed"));
    assert.ok(JSON.stringify((await lp.createLandingPage(axis({ role: "customer" }), input, call)).text).includes("not_owner_turn"));
    assert.equal(seen.length, 0);
  });

  it("form bật mà không có ô nào ⇒ hỏi lại, không gọi", async () => {
    const { seen, call } = fake([FORM]);
    const out = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse({ title: "T", headline: "H", form: { enabled: true, fields: [] } }), call);
    assert.ok(JSON.stringify(out.text).includes("form_fields_missing"));
    assert.equal(seen.length, 0);
  });

  it("site không trả link xem trước ⇒ không bịa link", async () => {
    const { call } = fake([ok({ page_id: 5, status: "draft" })]);
    const out = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse({ title: "T", headline: "H" }), call);
    assert.ok(JSON.stringify(out.text).includes("không bịa link"));
  });
});

describe("create_landing_page · schema (trần độ dài)", () => {
  const base = { title: "T", headline: "H" };
  const bad = (patch: Record<string, unknown>) => !lp.createLandingPageSchema.safeParse({ ...base, ...patch }).success;
  it("từ chối: headline 121 ký tự, 7 lợi ích, tên ô sai, slug sai, SĐT sai, 7 ô, body quá dài", () => {
    assert.ok(bad({ headline: "x".repeat(121) }));
    assert.ok(bad({ benefits: Array.from({ length: 7 }, () => ({ title: "a", text: "b" })) }));
    assert.ok(bad({ form: { enabled: true, fields: [{ type: "text", name: "Họ Tên", label: "x", required: true }] } }));
    assert.ok(bad({ form: { enabled: true, fields: [{ type: "file", name: "a", label: "x", required: true }] } }));
    assert.ok(bad({ form: { enabled: true, fields: Array.from({ length: 7 }, (_, i) => ({ type: "text", name: `f${i}`, label: "x", required: false })) } }));
    assert.ok(bad({ slug: "Có Dấu" }));
    assert.ok(bad({ cta_phone: "090-123" }));
    assert.ok(bad({ body: "x".repeat(1501) }));
    assert.ok(bad({ cta_label: "x".repeat(31) }));
    assert.ok(!bad({ headline: "x".repeat(120), subheadline: "y".repeat(240), body: "z".repeat(1500) }));
  });
});

describe("create_landing_page · tool + catalog", () => {
  it("danh mục: gate mode content/action, khách không có tool, nhân sự có, không theo lịch, không nằm trong TASK_TOOLS", async () => {
    const cat = await import("../tool-catalog.js");
    const aud = await import("../../../channel-hook/channel-audience.js");
    const def = (cat.TOOL_DEFINITIONS as unknown as { key: string; mode?: string; group: string; runsInScheduledTurn?: boolean; ownerOnly?: boolean }[]).find((d) => d.key === "create_landing_page")!;
    assert.deepEqual([def.mode, def.group, def.runsInScheduledTurn, def.ownerOnly], ["content", "action", false, undefined]);
    assert.deepEqual([...aud.TOOL_AUDIENCE.create_landing_page!.audience].sort(), ["owner", "staff"]);
    const off = aud.bizcityAudienceToolsOff({ speaker: "customer", platform: "messenger" }).map((o) => o.key);
    assert.ok(off.includes("create_landing_page"));
    const { TASK_TOOLS } = await import("../../../brain-core/activity/meter-registry.js");
    assert.ok(!TASK_TOOLS.has("create_landing_page"));
    const { CELL_SYSTEM_MCP_TOOLS } = await import("../../../brain-core/mcp/site-tools.js");
    assert.ok(CELL_SYSTEM_MCP_TOOLS.has("cf7.form.create") && CELL_SYSTEM_MCP_TOOLS.has("wp.landing.draft"));
  });

  it("mode content: một lần trong KNOWN_AGENT_MODES và WORKSPACE_MODES", async () => {
    const { KNOWN_AGENT_MODES } = await import("../../../config/owner-agent-block.js");
    const { WORKSPACE_MODES } = await import("../../../brain-core/identity/user-workspace.js");
    assert.equal(KNOWN_AGENT_MODES.filter((m) => m === "content").length, 1);
    assert.equal(WORKSPACE_MODES.filter((m) => m === "content").length, 1);
  });
});

// [2026-10-16 11:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-L1 — shared fixture: the site test (SelfWpLandingS118Test::test_specs_built_by_the_cell_are_accepted_by_the_site_compiler) reads the same file
describe("create_landing_page · fixture dùng chung với site", () => {
  it("buildPageSpec ra đúng spec trong fixture s118 (site chấp nhận đúng những spec này)", async () => {
    const { readFileSync } = await import("node:fs");
    const raw = JSON.parse(readFileSync(new URL("../../../../contracts/fixtures/s118/page-spec.cell-built.json", import.meta.url), "utf8")) as { cases: Record<string, { input: unknown; form_id: number | null; spec: unknown }> };
    const names = Object.keys(raw.cases);
    assert.ok(names.length >= 4);
    for (const name of names) {
      const c = raw.cases[name]!;
      const parsed = lp.createLandingPageSchema.parse(c.input);
      assert.deepEqual(lp.buildPageSpec(parsed, c.form_id), c.spec, name);
    }
  });
});

// [2026-10-17 01:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 Q118-4 — email nhận của form: mặc định người yêu cầu, chỉ gửi đi khi chủ nói rõ
describe("create_landing_page · email nhận form (Q118-4)", () => {
  it("không điền ⇒ KHÔNG gửi recipient_email (site dùng email người yêu cầu); điền ⇒ gửi đúng một địa chỉ đã cắt khoảng trắng; chữ trả về nêu địa chỉ đã che", async () => {
    const a = fake([FORM, PAGE]);
    const o1 = await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse(FULL), a.call);
    assert.ok(!("recipient_email" in a.seen[0]!.args), "không tự thêm email");
    assert.match(String(o1.text), /thư gửi về ch\*\*\*@gmail\.com/);
    const b = fake([FORM, PAGE]);
    await lp.createLandingPage(axis(), lp.createLandingPageSchema.parse({ ...FULL, form: { ...FULL.form, recipient_email: "  ketoan@shop.vn " } }), b.call);
    assert.equal(b.seen[0]!.args.recipient_email, "ketoan@shop.vn");
  });
  it("schema từ chối địa chỉ sai / danh sách / quá dài", () => {
    const bad = (e: string) => !lp.createLandingPageSchema.safeParse({ ...FULL, form: { ...FULL.form, recipient_email: e } }).success;
    for (const e of ["khong-phai-email", "a@shop.vn,b@shop.vn", "a b@shop.vn", `${"a".repeat(95)}@shop.vn`]) assert.ok(bad(e), e);
  });
});
