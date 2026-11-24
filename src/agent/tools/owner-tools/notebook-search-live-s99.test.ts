// @axis twin-agent-axis@1 tool notebook_search
// [2026-10-11 11:24 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P20 — test dựng lại hai lượt thật 2026-10-11 23:17 / 23:19: sổ web chưa tra được ≠ "không có đoạn khớp",
// list sổ bị chặn thời gian + nhớ lỗi, tool-level error của harness không được ghi "xong".
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let client: typeof import("../../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../../brain-core/mcp/site-tools.js");
let store: typeof import("../../../brain-core/packs/store.js");
let search: typeof import("./notebook-search-tool.js");
let cands: typeof import("../../notebook-candidates.js");
let focus: typeof import("../../notebook-focus.js");
let failure: typeof import("../tool-failure-result.js");

const KEY = 61;
const ACC = "400001";
const HASH = "dd".repeat(32);
const DAILY = 301;
const WEB_A = 801; // sổ web "sữa cao năng lượng"
const WEB_B = 802; // sổ web "trẻ dị ứng đạm sữa bò"

type Json = Record<string, unknown>;
let calls: { method: string; tool: string; args: Json; timeoutHeader: string }[] = [];
let listBehaviour: "ok" | "hang" = "ok";
let searchBehaviour: "ok" | "hang" = "ok";

const rpc = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200, headers: { "content-type": "application/json" } });
const TOOLS = [
  { name: "knowledge.search", description: "s", inputSchema: { type: "object", properties: { query: {}, notebook_ids: {}, scope: {} } }, _meta: { bizcity: { mode: "notebook", scopes: ["brain.read"], read_only: true, llm_alias: "notebook_search" } } },
  { name: "knowledge.list_notebooks", description: "l", inputSchema: { type: "object", properties: { limit: {}, include_counts: {} } }, _meta: { bizcity: { mode: "notebook", scopes: ["brain.read"], read_only: true } } },
];
const fakeFetch = (async (_u: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as { method: string; params?: { name?: string; arguments?: Json } };
  const h = (init?.headers ?? {}) as Record<string, string>;
  const tool = body.params?.name ?? "";
  calls.push({ method: body.method, tool, args: body.params?.arguments ?? {}, timeoutHeader: h["x-bizcity-timeout-ms"] ?? h["X-BizCity-Timeout-Ms"] ?? "" });
  if (body.method === "tools/list") return rpc({ tools: TOOLS });
  if (tool === "knowledge.list_notebooks") {
    if (listBehaviour === "hang") return new Response("{}", { status: 504 });
    return rpc({
      structuredContent: {
        success: true,
        data: {
          notebooks: [
            { notebook_id: WEB_A, title: "sữa cao năng lượng", description: "", source_titles: ["Sữa cao năng lượng.pdf"], updated_at: "2026-10-05 08:00:00", layer: "l2" },
            { notebook_id: WEB_B, title: "trẻ dị ứng đạm sữa bò", description: "", source_titles: ["Dị ứng đạm sữa bò.docx"], updated_at: "2026-10-04 08:00:00", layer: "l2" },
            { notebook_id: DAILY, title: "Sổ tay 08/10", description: "", source_titles: [], updated_at: "2026-10-08 08:00:00", layer: "l1" },
          ],
        },
      },
      content: [{ type: "text", text: "{}" }],
    });
  }
  if (tool === "knowledge.search") {
    if (searchBehaviour === "hang") return new Response("{}", { status: 504 });
    return rpc({
      structuredContent: { success: true, data: { passages: [{ citation_id: "src:1#p1", content: "Trẻ dị ứng đạm sữa bò cần dùng sữa thuỷ phân hoàn toàn hoặc acid amin." }] } },
      content: [{ type: "text", text: "{}" }],
    });
  }
  return rpc({});
}) as typeof fetch;

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-live",
  tenantId: KEY, accountId: ACC, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  siteTools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, meta: t._meta.bizcity })) as never,
  siteToolsListing: { state: "ok" } as never,
  ...over,
});

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../../brain-core/mcp/site-tools.js");
  store = await import("../../../brain-core/packs/store.js");
  search = await import("./notebook-search-tool.js");
  cands = await import("../../notebook-candidates.js");
  focus = await import("../../notebook-focus.js");
  failure = await import("../tool-failure-result.js");
  client.setHubMcpFetchForTest(fakeFetch);
  // the cell copy holds ONLY this number's daily notebook (as the real exporter does)
  await store.replacePack(KEY, ACC, { kind: "owner_knowledge", userHash: HASH, version: "v-1", asOf: "2026-10-08T09:00:00Z", items: [{ chunk_id: `${DAILY}:1`, notebook_id: DAILY, source_id: 1, source_title: "Tin nhắn", text: "Gọi kho nhập hàng.", hash: "", updated_at: "" }] });
  await store.replacePack(KEY, ACC, { kind: "notebook_meta", userHash: HASH, version: "v-m", asOf: "2026-10-08T09:00:00Z", items: [{ notebook_id: DAILY, title: "Sổ tay 08/10", day_key: "20261008", workspace_id: "w", source_count: 1, updated_at: "2026-10-08" }] });
});

beforeEach(() => {
  calls = [];
  listBehaviour = "ok";
  searchBehaviour = "ok";
  focus.resetFocusFacts();
  cands.resetNotebookCandidateCache();
  site.resetSiteToolsCacheForTest();
});

after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const run = (ax: TurnAxis, text: string, args: Json) =>
  search.createNotebookSearchTool({ axis: ax, message: { threadId: "th-live", text } as never }).execute!(args as never, { toolCallId: "1", messages: [] } as never);

describe("lượt 23:17 — sổ web chưa tra được phải nói thật (S99-P20)", () => {
  it("website trả lời ⇒ tra đúng hai sổ web đã gọi tên, một lần search kèm notebook_ids của hai sổ", async () => {
    const out = String(await run(axis(), "Em tra trong 2 sổ: sữa cao năng lượng, trẻ dị ứng đạm sữa bò và trả lời xem trẻ dị ứng đạm sữa bò dùng sữa cao năng lượng được ko", { query: "trẻ dị ứng đạm sữa bò dùng sữa cao năng lượng" }));
    const s = calls.find((c) => c.tool === "knowledge.search");
    assert.ok(s, "searched over MCP");
    assert.deepEqual([...(s!.args.notebook_ids as number[])].sort(), [WEB_A, WEB_B]);
    assert.match(out, /thuỷ phân hoàn toàn/);
    assert.match(out, /Em tra nội dung \(2 sổ: sữa cao năng lượng, trẻ dị ứng đạm sữa bò\)/); // [2026-10-24 01:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 (Q131-2): say.ts sentence replaces "tra trong N sổ"
  });

  it("website không trả lời kịp ⇒ lỗi trung thực 'CHƯA tra được', không phải 'không có đoạn khớp'", async () => {
    searchBehaviour = "hang";
    const out = await run(axis(), "tra sổ sữa cao năng lượng và trẻ dị ứng đạm sữa bò xem được không", { query: "dị ứng đạm sữa bò sữa cao năng lượng" });
    const text = failure.laKetQuaLoi(out) ? JSON.stringify(out) : String(out);
    assert.match(text, /CHƯA tra được|chưa tra được/);
    assert.ok(!/không có đoạn nào khớp/.test(text), text);
    assert.match(text, /đừng thay bằng kiến thức chung/);
  });

  it("hỏi sổ web + sổ tay của số, website chết ⇒ trả phần sổ tay và nói rõ sổ web chưa tra được", async () => {
    searchBehaviour = "hang";
    const out = String(await run(axis(), "xem kho", { query: "kho nhập hàng", notebook_ids: [DAILY, WEB_A] }));
    assert.match(out, /Gọi kho nhập hàng/);
    assert.match(out, /degraded/);
    assert.ok(out.includes("sổ của Boss trên website chưa tra được lúc này"), out);
  });

  it("search dùng trần 8 s (không phải 5 s mặc định)", async () => {
    await run(axis(), "xem", { query: "kho", notebook_ids: [DAILY] });
    const s = calls.find((c) => c.tool === "knowledge.search");
    assert.equal(s?.timeoutHeader, "8000", "the Hub is told the 8 s ceiling");
    const lst = await cands.listSiteNotebooks(axis(), 9_000_000);
    assert.ok(lst.length > 0);
    assert.equal(calls.find((c) => c.tool === "knowledge.list_notebooks")?.timeoutHeader, "3000", "the list is bounded to 3 s");
  });
});

describe("list sổ không được giữ lượt (S99-P20)", () => {
  it("gọi list với include_counts=false và trần 3 s", async () => {
    const rows = await cands.listSiteNotebooks(axis());
    assert.equal(rows.length, 3);
    const l = calls.find((c) => c.tool === "knowledge.list_notebooks");
    assert.equal(l!.args.include_counts, false);
    assert.equal(cands.LIST_TIMEOUT_MS, 3_000);
  });

  it("lỗi một lần ⇒ nhớ lỗi 60 s, các lượt sau không gọi lại; hết 60 s thì thử lại", async () => {
    listBehaviour = "hang";
    const ax = axis();
    const t0 = 1_000_000;
    assert.deepEqual(await cands.listSiteNotebooks(ax, t0), []);
    const n1 = calls.filter((c) => c.tool === "knowledge.list_notebooks").length;
    assert.equal(n1, 1);
    await cands.listSiteNotebooks(ax, t0 + 10_000);
    await cands.listSiteNotebooks(ax, t0 + 59_000);
    assert.equal(calls.filter((c) => c.tool === "knowledge.list_notebooks").length, 1, "no retry inside the backoff");
    listBehaviour = "ok";
    const rows = await cands.listSiteNotebooks(ax, t0 + 61_000);
    assert.equal(rows.length, 3);
  });

  it("danh sách cũ (> 5 phút, < 60 phút) trả ngay và làm mới phía sau", async () => {
    const ax = axis();
    const t0 = 5_000_000;
    await cands.listSiteNotebooks(ax, t0);
    const before = calls.filter((c) => c.tool === "knowledge.list_notebooks").length;
    const rows = await cands.listSiteNotebooks(ax, t0 + 10 * 60_000);
    assert.equal(rows.length, 3, "stale rows returned at once");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(calls.filter((c) => c.tool === "knowledge.list_notebooks").length, before + 1, "one background refresh");
  });
});
