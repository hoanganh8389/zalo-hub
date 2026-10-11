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

  it("chủ, Guru không có notebook ⇒ chỉ mine (hành vi đợt 1 giữ nguyên)", async () => {
    const t = search.createNotebookSearchTool({ axis: axis(), account, guruNotebookIds: [] });
    assert.deepEqual(schemaScopes(t), ["mine"]);
    assert.match(String(await run(t, { query: "giá nhập" })), /80\.000đ/);
  });
});
