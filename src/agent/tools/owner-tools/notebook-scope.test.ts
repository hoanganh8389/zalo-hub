// @axis twin-agent-axis@1 tool notebook_search
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

/**
 * PHASE-0.87 BC-16 (D87-TOOL) - one `notebook_search` with `scope: mine | shop`: the schema offers only the scopes of the
 * turn; a customer gets shop only and can never reach an owner's notebook even by naming scope "mine"; with both scopes
 * the model must choose; "shop" reads the Guru notebooks held at the cell.
 */

let dataDir: string;
let store: typeof import("../../../brain-core/packs/store.js");
let knowledge: typeof import("../../../brain-core/knowledge/store.js");
let search: typeof import("./notebook-search-tool.js");
let failure: typeof import("../tool-failure-result.js");

const KEY = 61;
const ACC = "600001";
const HASH = "ef".repeat(32);
const NB = 501;

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t",
  tenantId: KEY, accountId: ACC, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});
const account = { id: ACC, tenantId: KEY } as never;
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });
const schemaScopes = (t: { inputSchema: unknown }) =>
  ((t.inputSchema as { shape: { scope: { unwrap(): { options: string[] } } } }).shape.scope.unwrap().options);

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../../../brain-core/packs/store.js");
  knowledge = await import("../../../brain-core/knowledge/store.js");
  search = await import("./notebook-search-tool.js");
  failure = await import("../tool-failure-result.js");
  await store.replacePack(KEY, ACC, {
    kind: "owner_knowledge", userHash: HASH, version: "v-1", asOf: "2026-10-01T09:00:00Z",
    items: [{ chunk_id: "88:1", notebook_id: 88, source_id: 1, source_title: "ghi chú chủ", text: "Giá nhập hộp 500g là 80.000đ (bí mật).", hash: "", updated_at: "" }],
  });
  await knowledge.replaceNotebookChunks(KEY, NB, [
    { chunk_id: `${NB}:1`, source_id: 9, source_title: "Chính sách", text: "Đổi trả trong 7 ngày nếu hộp còn nguyên tem.", hash: "", updated_at: "" } as never,
  ]);
  await knowledge.markNotebookSynced(KEY, { notebookId: NB, guruRef: "guru:5", title: "Chính sách shop", version: "v-k" });
});

after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("notebook_search · scope mine | shop (BC-16)", () => {
  it("chủ + Guru có notebook ⇒ cả hai scope, phải chọn; mine đọc sổ của chủ, shop đọc tài liệu shop", async () => {
    const t = search.createNotebookSearchTool({ axis: axis(), account, guruNotebookIds: [NB] });
    assert.deepEqual(schemaScopes(t), ["mine", "shop"]);
    assert.ok(failure.laKetQuaLoi(await run(t, { query: "giá" })), "hai scope mà không chọn ⇒ hỏi lại");
    assert.match(String(await run(t, { query: "giá nhập", scope: "mine" })), /80\.000đ/);
    const shop = String(await run(t, { query: "đổi trả", scope: "shop" }));
    assert.match(shop, /7 ngày/);
    assert.ok(!shop.includes("80.000"));
  });

  it("PHASE-0.88 L2-5: mỗi đoạn trích kèm URI chuẩn - mine bizcity://notebook/{id}/passage/{pid}, shop bizcity://guru/{ref}/notebook/{id}", async () => {
    const t = search.createNotebookSearchTool({ axis: axis(), account, guruNotebookIds: [NB] });
    const mine = String(await run(t, { query: "giá nhập", scope: "mine" }));
    assert.ok(mine.includes("[ghi chú chủ] (bizcity://notebook/88/passage/1)\n"), mine);
    const shop = String(await run(t, { query: "đổi trả", scope: "shop" }));
    assert.ok(shop.includes("[Chính sách] (bizcity://guru/5/notebook/501)\n"), shop);
    assert.ok(!/tenant|key_id|blog/.test(shop), "URI không mang tenant");
    // Guru đang trả lời số (agent) được ưu tiên hơn ref ghi trong bản C-4
    const viaAgent = search.createNotebookSearchTool({ axis: axis({ role: "customer", modes: [], userHash: "", blocks: ["base"] }), account, guruNotebookIds: [NB], agent: { agentRef: "guru:5", tenantId: KEY } as never });
    assert.match(String(await run(viaAgent, { query: "đổi trả" })), /bizcity:\/\/guru\/5\/notebook\/501/);
  });

  it("khách: chỉ scope shop; tự ghi scope mine ⇒ bị từ chối, không lộ sổ của chủ", async () => {
    const cust = axis({ role: "customer", modes: [], userHash: "", blocks: ["base"] });
    const t = search.createNotebookSearchTool({ axis: cust, account, guruNotebookIds: [NB] });
    assert.deepEqual(schemaScopes(t), ["shop"]);
    assert.match(String(await run(t, { query: "đổi trả" })), /7 ngày/, "một scope ⇒ khỏi chọn");
    const r = await run(t, { query: "giá nhập", scope: "mine" });
    assert.ok(failure.laKetQuaLoi(r));
    assert.ok(!JSON.stringify(r).includes("80.000"));
  });

  it("R-MCP-OAUTH-ID §0b.5: website list tool OK mà không cấp knowledge.search ⇒ không có scope mine, gọi mine không đọc gói; list hỏng ⇒ mine vẫn đọc gói", async () => {
    const other = { name: "sales.summary", title: "", description: "", inputSchema: {}, readOnly: true, destructive: false, bizcity: { mode: "sales", scopes: [], confirm: "never" as const, llmAlias: "", fallbackPack: null, deprecatedAliasOf: null } };
    const denied = axis({ siteTools: [other], siteToolsListing: { state: "ok" } });
    assert.deepEqual(search.notebookScopes({ axis: denied, guruNotebooks: true, tenantId: KEY }), ["shop"]);
    assert.deepEqual(search.notebookScopes({ axis: denied, guruNotebooks: false, tenantId: KEY }), []);
    const t = search.createNotebookSearchTool({ axis: denied, account, guruNotebookIds: [] });
    const r = await run(t, { query: "giá nhập" });
    assert.ok(failure.laKetQuaLoi(r));
    assert.ok(!JSON.stringify(r).includes("80.000"));
    assert.deepEqual(denied.packsRead, []);
    const failed = axis({ siteTools: [], siteToolsListing: { state: "failed", code: "site_timeout" } });
    assert.deepEqual(search.notebookScopes({ axis: failed, guruNotebooks: false, tenantId: KEY }), ["mine"]);
    assert.match(String(await run(search.createNotebookSearchTool({ axis: failed, account, guruNotebookIds: [] }), { query: "giá nhập" })), /80\.000đ/);
  });

  it("chủ, Guru không có notebook ⇒ chỉ mine (hành vi đợt 1 giữ nguyên)", async () => {
    const t = search.createNotebookSearchTool({ axis: axis(), account, guruNotebookIds: [] });
    assert.deepEqual(schemaScopes(t), ["mine"]);
    assert.match(String(await run(t, { query: "giá nhập" })), /80\.000đ/);
  });
});

describe("notebook_search · hỏi theo NGÀY (lỗi thật 2026-10-01)", () => {
  it("dayKeyOf: tham số day, rồi suy từ câu hỏi (hôm nay/hôm qua/hôm kia/dd/mm); câu không theo ngày ⇒ null", () => {
    const now = new Date("2026-10-01T15:00:00Z"); // 22:00 giờ VN
    const tz = "Asia/Ho_Chi_Minh";
    assert.equal(search.dayKeyOf("today", "x", now, tz), "20261001");
    assert.equal(search.dayKeyOf("yesterday", "x", now, tz), "20260930");
    assert.equal(search.dayKeyOf("2026-09-28", "x", now, tz), "20260928");
    assert.equal(search.dayKeyOf(undefined, "tra cứu ghi chú ngày hôm nay có gì", now, tz), "20261001");
    assert.equal(search.dayKeyOf(undefined, "hom qua toi luu gi", now, tz), "20260930");
    assert.equal(search.dayKeyOf(undefined, "ghi chú ngày 28/9", now, tz), "20260928");
    assert.equal(search.dayKeyOf(undefined, "tìm toàn bộ trong sổ ghi chú có gì", now, tz), null);
    assert.equal(search.dayKeyOf(undefined, "giá 120/hộp", now, tz), null, "120/hộp không phải ngày");
    assert.equal(search.dayKeyOf(undefined, "31/02", now, tz), null, "ngày không tồn tại");
    assert.equal(search.dayKeyOf(undefined, "giao 20 hộp hôm nay", new Date("2026-09-30T18:30:00Z"), tz), "20261001", "giờ VN đã sang ngày mới");
  });

  it("hỏi 'hôm nay có ghi chú gì' ⇒ trả mọi đoạn của sổ ngày đó dù không khớp từ khoá; sổ ngày khác ⇒ nói thật là chưa có", async () => {
    await store.replacePack(KEY, ACC, {
      kind: "notebook_meta", userHash: HASH, version: "v-m", asOf: "2026-10-01T14:58:00Z",
      items: [{ notebook_id: 88, title: "Zalo Shop 01/10", day_key: "20261001", workspace_id: "w", source_count: 1, updated_at: "" }],
    });
    const ax = axis();
    const r = await search.searchOwnerNotebookDay(ax, "20261001", "tra cứu ghi chú ngày hôm nay có gì");
    assert.ok(r.ok);
    assert.equal(r.hits.length, 1, "đoạn duy nhất của sổ 01/10 dù không có chữ 'hôm nay'");
    assert.match(r.hits[0]!.text, /80\.000đ/);
    assert.deepEqual(ax.packsRead.map((p) => p.kind).sort(), ["notebook_meta", "owner_knowledge"]);
    const t = search.createNotebookSearchTool({ axis: axis(), account, guruNotebookIds: [] });
    assert.match(String(await run(t, { query: "ghi chú", day: "2026-09-29" })), /Sổ ghi chú ngày 29\/09\/2026 chưa có ghi chú nào/);
  });
});
