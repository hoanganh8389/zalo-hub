// [2026-11-14 08:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 — notebook_search (scope mine) reads the Kho tri thức first: Vault passages on top (one line, TL- code),
// a ONE-DAY question answered by the Journal index of that day (Vault-first: new files are not in a day notebook any more), the old day notebook only as fallback.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir = "";
let client: typeof import("../../../brain-core/mcp/hub-mcp-client.js");
let site: typeof import("../../../brain-core/mcp/site-tools.js");
let search: typeof import("./notebook-search-tool.js");
let focus: typeof import("../../notebook-focus.js");
let cands: typeof import("../../notebook-candidates.js");

type Json = Record<string, unknown>;
let calls: { tool: string; args: Json }[] = [];
let findRows: Json[] = [];
let refuseSaved = false; // [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B — an older site that does not know saved_from
const rpc = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200, headers: { "content-type": "application/json" } });
const ok = (data: Json) => rpc({ structuredContent: { success: true, data }, content: [{ type: "text", text: "{}" }] });
const TOOLS = [
  { name: "knowledge.search", description: "s", inputSchema: { type: "object", properties: { query: {}, notebook_ids: {}, scope: {}, entry_ids: {} } }, _meta: { bizcity: { mode: "notebook", scopes: ["brain.read"], read_only: true, llm_alias: "notebook_search" } } },
  { name: "journal.find", description: "f", inputSchema: { type: "object", properties: { q: {}, from: {}, to: {}, limit: {}, context_scope: {}, terms: {}, match: {} } }, _meta: { bizcity: { mode: "notebook", scopes: ["brain.read"], read_only: true } } },
];
const fakeFetch = (async (_u: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body)) as { method: string; params?: { name?: string; arguments?: Json } };
  const tool = body.params?.name ?? "";
  calls.push({ tool, args: body.params?.arguments ?? {} });
  if (body.method === "tools/list") return rpc({ tools: TOOLS });
  if (tool === "journal.find") {
    const a = body.params?.arguments ?? {};
    if (refuseSaved && a.saved_from) {
      return rpc({ isError: true, content: [{ type: "text", text: "x" }], structuredContent: { success: false, code: "MCP_QUERY_INVALID", message: "unknown_field:saved_from", hint: "", error: { code: "MCP_QUERY_INVALID", message: "unknown_field:saved_from", hint: "", retryable: false } } });
    }
    return ok({ items: findRows, total: findRows.length });
  }
  if (tool === "knowledge.search") {
    return ok({
      passages: [{ citation_id: "src:1#p1", content: "Đoạn của notebook." }],
      vault_passages: [{ title: "Bản vẽ đóng gói Vogt", folder: "60", ref: "TL-7302", text: "Tổng trọng lượng tịnh 10.911,9 kg;\n góc cẩu ≥ 30°." }],
    });
  }
  return rpc({});
}) as typeof fetch;

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: "ee".repeat(32), traceId: "t-149",
  tenantId: 71, accountId: "410001", capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  siteTools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, meta: t._meta.bizcity })) as never,
  siteToolsListing: { state: "ok" } as never,
  ...over,
});
const run = (ax: TurnAxis, text: string, args: Json) =>
  search.createNotebookSearchTool({ axis: ax, message: { threadId: "th-149", text } as never }).execute!(args as never, { toolCallId: "1", messages: [] } as never);

before(async () => {
  dataDir = setupTestEnv();
  client = await import("../../../brain-core/mcp/hub-mcp-client.js");
  site = await import("../../../brain-core/mcp/site-tools.js");
  search = await import("./notebook-search-tool.js");
  focus = await import("../../notebook-focus.js");
  cands = await import("../../notebook-candidates.js");
  client.setHubMcpFetchForTest(fakeFetch);
});
beforeEach(() => {
  calls = [];
  findRows = [];
  refuseSaved = false;
  focus.resetFocusFacts();
  cands.resetNotebookCandidateCache();
  site.resetSiteToolsCacheForTest();
});
after(async () => {
  client.setHubMcpFetchForTest(null);
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("vaultFirst / dayIndexLine (pure)", () => {
  it("Vault passages become one line each with the TL- code, put FIRST; no Vault passage ⇒ data untouched", () => {
    const d = { passages: [{ content: "x" }], vault_passages: [{ ref: "TL-9", title: "Hợp đồng", folder: "20", text: "Giá thuê\n 90 triệu / quý" }, { text: "" }] };
    const s = search.vaultFirst(d);
    assert.deepEqual(Object.keys(s)[0], "kho_tri_thuc");
    assert.deepEqual(s.kho_tri_thuc, ["[TL-9 · Hợp đồng · thư mục 20] Giá thuê 90 triệu / quý"]);
    assert.ok(!("vault_passages" in s));
    const plain = { passages: [] };
    assert.equal(search.vaultFirst(plain), plain);
  });
  it("the day line names the date and says honestly which date it compares", () => {
    assert.match(search.dayIndexLine("20261114"), /^Kho tri thức ngày 14\/11\/2026 \(theo ngày ghi trên tài liệu; tài liệu không ghi ngày thì theo ngày lưu/);
  });
});

describe("notebook_search scope mine — Kho tri thức first (S149-B2)", () => {
  it("content search: the Kho tri thức line comes before the notebook passages", async () => {
    const out = String(await run(axis(), "bản vẽ vogt nặng bao nhiêu", { query: "bản vẽ vogt trọng lượng" }));
    const k = out.indexOf("TL-7302 · Bản vẽ đóng gói Vogt · thư mục 60");
    assert.ok(k > 0, out);
    assert.ok(k < out.indexOf("Đoạn của notebook."), "Kho tri thức first");
    assert.match(out, /Kết quả tra Kho tri thức/);
  });
  it("one-day question ⇒ journal.find by the SAVED-ON day (saved_from = saved_to); rows answer, the day notebook is not read", async () => {
    findRows = [{ entry_id: 7302, ref_code: "TL-7302", title: "I095-565-16698-02-114.pdf", doc_date: "2026-04-13", kind: "common.document" }];
    const out = String(await run(axis(), "ngày 14/11/2026 anh lưu gì", { query: "đã lưu gì", day: "2026-11-14" }));
    const f = calls.find((c) => c.tool === "journal.find");
    assert.ok(f, "the index was asked");
    assert.equal(f!.args.saved_from, "2026-11-14");
    assert.equal(f!.args.saved_to, "2026-11-14");
    assert.equal(f!.args.from, undefined, "the date on the paper is not used");
    assert.match(out, /những gì đã LƯU ngày 14\/11\/2026/);
    assert.match(out, /TL-7302 · I095-565-16698-02-114\.pdf/);
    assert.equal(calls.filter((c) => c.tool === "knowledge.search").length, 0, "a day listing needs no content search");
  });
  it("the index has no row that day ⇒ the old day-notebook path answers (files saved before Vault-first)", async () => {
    const out = await run(axis(), "ngày 14/11/2026 anh lưu gì", { query: "đã lưu gì", day: "2026-11-14" });
    assert.ok(calls.some((c) => c.tool === "journal.find"));
    assert.doesNotMatch(String(typeof out === "string" ? out : JSON.stringify(out)), /Kho tri thức ngày 14\/11\/2026/);
  });
  // [2026-11-14 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B2 đợt B — an older site without saved_from: once more by the date on the paper, and the line says so
  it("an older site refuses saved_from ⇒ once more by the date on the paper, said as such", async () => {
    refuseSaved = true;
    findRows = [{ entry_id: 1, ref_code: "TL-1", title: "Phiếu thu", doc_date: "2026-11-14", kind: "fin.cash" }];
    const out = String(await run(axis(), "hôm nay lưu gì", { query: "lưu gì", day: "2026-11-14" }));
    const finds = calls.filter((c) => c.tool === "journal.find");
    assert.equal(finds.length, 2);
    assert.equal(finds[1]!.args.from, "2026-11-14");
    assert.match(out, /Kho tri thức ngày 14\/11\/2026 \(theo ngày ghi trên tài liệu/);
  });
});

describe("findInPack / findArgs — saved_* (S149-B2 đợt B)", async () => {
  const { findInPack, findArgs } = await import("../../../brain-api/find.js");
  it("the pack has no saved-on time ⇒ no row (never every row); args carry only a real day", () => {
    const items = [{ row: "doc", entry_id: 1, code: "TL-1", kind: "common.document", title: "a", doc_date: "2026-04-13", summary: "", state: "done" }] as never;
    assert.equal(findInPack(items, { saved_from: "2026-11-14", saved_to: "2026-11-14" }).items.length, 0);
    assert.equal(findInPack(items, {}).items.length, 1);
    const a = findArgs({ saved_from: "2026-11-14", saved_to: "14/11" }, undefined);
    assert.equal(a.saved_from, "2026-11-14");
    assert.equal(a.saved_to, undefined);
  });
});
