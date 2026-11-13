// @axis twin-agent-axis@1 tool create_landing_page
// [2026-10-18 Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B2 — test, not shipped. The Zalo "dựng landing page" turn END TO END inside the cell, with a scripted model and a fake Hub/site:
// owner message → site tools listed → `create_landing_page` offered to the model (and the site's own wp.* tools hidden) → model calls it → the two site calls go out in order
// (cf7.form.create, wp.landing.draft) → the owner gets the real link. And the three ways it went wrong live (11:51 tranghana.vn): tool not offered, model narrating without calling, made-up link.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ThreadType, type API } from "zca-js";
import { after, before, beforeEach, describe, it } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { TurnAxis } from "./turn-axis.js";
import { thanhKetQuaStream, type KetQuaGenerate } from "./streaming-model-test-helper.js";

type Json = Record<string, any>;
let dataDir = "";
let loop: typeof import("./agent-loop.js");
let client: typeof import("../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../brain-core/mcp/site-tools.js");
let checksum: typeof import("../../contracts/checksum.js");
let pageClaim: typeof import("./unbacked-page-claim.js");

const OWNER = "1234567890123456789";
const HASH = "cc33".repeat(16);
const USAGE = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const PREVIEW = "https://tranghana.vn/?page_id=901&preview=true";

const account: AccountConfig = {
  id: "100001", label: "Trang Hana", enabled: true, agentId: "khong-co-agent-nay", allowlist: { mode: "all", userIds: [] },
  groupRequireMention: true, respondToGroups: true, groupPassiveListen: true, autoReactEnabled: false, autoReactIcon: "heart",
  typingIndicatorEnabled: false, disabledTools: [], ownerUserId: OWNER, autoKickFloodEnabled: false, tenantId: 0,
  mode: "auto", officeHours: null, pauseOnManualReply: false, aiEnabled: true, status: "connected", zaloUid: "", draining: false,
};
const msg = (text: string): ParsedMessage => ({
  accountId: account.id, threadId: OWNER, threadType: ThreadType.User, isGroup: false, senderId: OWNER, senderName: "Trang", text, images: [],
  msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {},
});

/** a site descriptor of the real tools/list shape, borrowed from the owner fixture and re-labelled */
let TEMPLATE: Json;
const desc = (name: string, mode = "content", confirm = "never"): Json => {
  const d = structuredClone(TEMPLATE);
  d.name = name;
  d.title = name;
  d._meta.bizcity = { ...d._meta.bizcity, mode, confirm, scopes: ["content.write"], llm_alias: name.replace(/\./g, "_"), roles: ["owner", "staff"], tier: "site", platform: ["*"], deprecated_alias_of: null };
  return d;
};
const SITE_FULL = () => [desc("wp.site.info"), desc("cf7.form.create"), desc("wp.landing.draft"), desc("wp.page.publish", "content", "always")];

/** fake Hub/site */
let requests: Json[] = [];
let tools: Json[] = [];
const fakeFetch = (async (_u: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as Json;
  requests.push(body);
  const reply = (result: Json) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }), { status: 200, headers: { "content-type": "application/json" } });
  if (body.method === "tools/list") return reply({ tools });
  if (body.method === "tools/call") {
    const n = body.params?.name as string;
    const data: Json = n === "cf7.form.create" ? { form_id: 57, shortcode: '[contact-form-7 id="57"]', recipient_masked: "tr***@gmail.com" }
      : n === "wp.landing.draft" ? { page_id: 901, title: "Tư vấn dinh dưỡng", status: "draft", transport: "flatsome", preview_url: PREVIEW, edit_url: "https://tranghana.vn/wp-admin/post.php?post=901&action=edit", sections: 4, spec_hash: "h1" }
      : {};
    return reply({ content: [{ type: "text", text: "{}" }], isError: false, structuredContent: { success: true, data } });
  }
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const axisOf = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook", "content"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "zh-7-100001-e2e", tenantId: 7,
  accountId: "100001", capture: { files: false, remember: false }, anchorMsgId: "m1", packsRead: [], captured: 0, rememberCalls: 0, ...over,
}) as TurnAxis;

const CALL_INPUT = { title: "Tư vấn dinh dưỡng", headline: "Giải pháp dinh dưỡng cá nhân hoá", subheadline: "Nhận tư vấn miễn phí", form: { enabled: true, title: "Để lại số điện thoại", fields: [{ type: "text", name: "ho_ten", label: "Họ tên", required: true }, { type: "tel", name: "sdt", label: "Số điện thoại", required: true }] } };
const callResult = (): KetQuaGenerate => ({ content: [{ type: "tool-call", toolCallId: "lp1", toolName: "create_landing_page", input: JSON.stringify(CALL_INPUT) }], finishReason: "tool-calls", usage: USAGE, warnings: [] }) as never;
const say = (text: string): KetQuaGenerate => ({ content: [{ type: "text", text }], finishReason: "stop", usage: USAGE, warnings: [] }) as never;

/** run one owner turn; `script` gives the model's replies in order; returns the final text and every list of tool names the model was offered */
async function turn(script: ((offered: string[]) => KetQuaGenerate)[], ax: TurnAxis = axisOf()) {
  const offered: string[][] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    doStream: async (o) => {
      offered.push((o.tools ?? []).map((t) => t.name));
      return thanhKetQuaStream(script[Math.min(n++, script.length - 1)]!(offered.at(-1)!));
    },
  });
  const ket = await loop.runAgentTurn({ port: { surface: "zalo_personal", zalo: {} as API }, account, batch: [msg("dựng landing page tư vấn dinh dưỡng, có form họ tên và số điện thoại")], trace: [], resolveModel: () => model, axis: ax });
  return { text: ket.text, offered, axis: ax };
}
const writes = () => requests.filter((r) => r.method === "tools/call").map((r) => r.params.name as string);

before(async () => {
  dataDir = setupTestEnv();
  checksum = await import("../../contracts/checksum.js");
  client = await import("../brain-core/mcp/hub-mcp-client.js");
  site = await import("../brain-core/mcp/site-tools.js");
  loop = await import("./agent-loop.js");
  pageClaim = await import("./unbacked-page-claim.js");
  TEMPLATE = (JSON.parse(fs.readFileSync(path.join(checksum.mcpDir(), "bridge.tools_list.owner.json"), "utf8")) as Json).response.body.result.tools[0];
  client.setHubMcpFetchForTest(fakeFetch);
});
after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});
beforeEach(() => {
  requests = [];
  tools = SITE_FULL();
  site.resetSiteToolsCacheForTest();
});

describe("Zalo owner turn: dựng landing page (PHASE-0.118)", () => {
  it("happy path: the tool is offered, the model calls it, the site gets form THEN page, the owner gets the real preview link", async () => {
    const r = await turn([(o) => { assert.ok(o.includes("create_landing_page"), `offered: ${o.join(",")}`); return callResult(); }, () => say(`Em đã dựng xong bản nháp. Xem trước: ${PREVIEW}\nMã trang: 901.`)]);
    assert.deepEqual(writes(), ["cf7.form.create", "wp.landing.draft"], "form first, then the page that points at it");
    assert.ok(r.text.includes(PREVIEW), r.text);
    assert.doesNotMatch(r.text, /xin đính chính/);
    const draft = requests.find((q) => q.method === "tools/call" && q.params.name === "wp.landing.draft")!;
    assert.deepEqual(draft.params.arguments.spec.sections.map((s: Json) => s.type), ["hero", "form"]);
    assert.equal(draft.params.arguments.spec.sections[1].form_ref, "cf7:57", "the page points at the form the site just created");
  });

  it("the model is never offered the site's own wp.* tools (only the cell tool), so it cannot call them raw", async () => {
    const r = await turn([() => say("Anh cho em biết bán gì ạ?")]);
    const all = r.offered.flat();
    assert.ok(all.includes("create_landing_page"));
    for (const n of ["wp.landing.draft", "cf7.form.create", "wp_landing_draft", "cf7_form_create"]) assert.ok(!all.includes(n), `${n} must stay hidden`);
    assert.deepEqual(writes(), [], "asking a question writes nothing");
  });

  it("the live failure of 11:51: the model narrates 'đã tạo xong' with a made-up link and never calls the tool ⇒ the owner gets the correction, nothing is written", async () => {
    const r = await turn([() => say("Em đã tạo xong landing page! Xem trước landing page (https://tranghana.vn/landing-tu-van-dinh-duong) (Link đã che giấu thông tin nhạy cảm)")]);
    assert.equal(r.text, pageClaim.UNBACKED_PAGE_NOTICE);
    assert.deepEqual(writes(), []);
    assert.doesNotMatch(r.text, /landing-tu-van-dinh-duong/);
  });

  it("the tool ran but the model reports a different link on the same site ⇒ the real preview link replaces it", async () => {
    const r = await turn([() => callResult(), () => say("Em đã tạo xong! Xem trước: https://tranghana.vn/landing-tu-van-dinh-duong")]);
    assert.ok(r.text.includes(PREVIEW), r.text);
    assert.doesNotMatch(r.text, /landing-tu-van-dinh-duong/);
  });

  it("mode `content` not granted (site without 0.118 / not given to this person) ⇒ the tool is not offered and the model has nothing to call", async () => {
    const r = await turn([() => say("Em chưa dựng được trang.")], axisOf({ modes: ["notebook"] }));
    assert.ok(!r.offered.flat().includes("create_landing_page"));
    assert.deepEqual(writes(), []);
  });

  it("the site lacks wp.landing.draft (old site) ⇒ the tool answers site_not_ready, nothing is written, and a claim of success is still corrected", async () => {
    tools = [desc("wp.site.info")];
    const r = await turn([() => callResult(), () => say("Em đã tạo xong landing page! Xem trước: https://tranghana.vn/x")]);
    assert.deepEqual(writes(), [], "no write reached the site");
    assert.equal(r.text, pageClaim.UNBACKED_PAGE_NOTICE, "the tool did not build a page, so the success claim is replaced");
  });

  it("a customer turn never gets the tool (only the owner / staff do)", async () => {
    const r = await turn([() => say("Dạ em chào chị ạ")], axisOf({ role: "customer", modes: [], userHash: "" }));
    assert.ok(!r.offered.flat().includes("create_landing_page"));
    assert.deepEqual(writes(), []);
  });
});
