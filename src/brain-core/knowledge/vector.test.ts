// @axis twin-agent-axis@1 tool notebook_search
import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../../agent/turn-axis.js";

/**
 * PHASE-0.87 BC-5 wave 3 - vector at the cell: off unless an embedder exists; the first search after a new version answers
 * with BM25 while vectors build in the background; once ready a synonym BM25 cannot see is found; a slow/failed query
 * embed falls back to BM25; RRF keeps items both lists agree on first.
 */

let dataDir: string;
let vector: typeof import("./vector.js");
let store: typeof import("../packs/store.js");
let search: typeof import("../../agent/tools/owner-tools/notebook-search-tool.js");

/** Deterministic fake: each concept id is one dimension; "giá" and "chi phí" are the same concept (BM25 can't know) */
const CONCEPTS: [RegExp, number][] = [[/giá|chi phí|bao nhiêu tiền/i, 0], [/giao hàng|vận chuyển|ship/i, 1], [/hẹn|lịch/i, 2]];
const fakeEmbed = async (texts: string[]): Promise<number[][]> => texts.map((t) => [...CONCEPTS.map(([re]): number => (re.test(t) ? 1 : 0)), 0.01]);
const settle = () => new Promise((r) => setTimeout(r, 20));

const HASH = "cd".repeat(32);
const axis = (): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t",
  tenantId: 0, accountId: "400001", capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
});

before(async () => {
  dataDir = setupTestEnv();
  vector = await import("./vector.js");
  store = await import("../packs/store.js");
  search = await import("../../agent/tools/owner-tools/notebook-search-tool.js");
  const chunk = (id: string, text: string) => ({ chunk_id: id, notebook_id: 88, source_id: 1, source_title: "ghi chú", text, hash: "", updated_at: "" });
  await store.replacePack(0, "400001", {
    kind: "owner_knowledge", userHash: HASH, version: "v-1", asOf: "2026-10-01T09:00:00Z",
    items: [chunk("a", "Bảng giá hộp 500g là 120.000đ."), chunk("b", "Vận chuyển nội thành miễn phí."), chunk("c", "Hẹn chị Lan thứ 6.")],
  });
});

afterEach(() => vector.setEmbedderForTest(undefined));

after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("vector at the cell (BC-5 wave 3)", () => {
  it("không cấu hình model embeddings ⇒ tắt (null), không tốn gì", async () => {
    vector.setEmbedderForTest(null);
    assert.equal(vector.embedderFor(0), null);
    assert.equal(await vector.vectorRank("k", "v", [{ id: "a", text: "x" }], "x", { tenantId: 0, accountId: "" }), null);
  });

  it("lần đầu: BM25 trả lời trong lúc dựng nền; dựng xong: tìm được từ đồng nghĩa BM25 không thấy", async () => {
    vector.setEmbedderForTest(fakeEmbed);
    search.resetNotebookSearchIndexes();
    const first = await search.searchOwnerNotebook(axis(), "phí ship bao nhiêu");
    assert.ok(first.ok);
    await settle();
    const second = await search.searchOwnerNotebook(axis(), "chi phí ship bao nhiêu");
    assert.ok(second.ok);
    assert.equal(second.hits[0]?.chunk_id, "b", "vận chuyển ≈ ship");
    const price = await search.searchOwnerNotebook(axis(), "chi phí hộp nhỏ");
    assert.ok(price.ok && price.hits.some((h) => h.chunk_id === "a"), "giá ≈ chi phí");
  });

  it("embed câu hỏi chậm hơn QUERY_TIMEOUT_MS hoặc lỗi ⇒ null (BM25 giữ lượt)", async () => {
    let slow = false;
    vector.setEmbedderForTest(async (texts, _w, signal) => {
      if (slow) await new Promise((_, rej) => signal?.addEventListener("abort", () => rej(new Error("aborted"))));
      return fakeEmbed(texts);
    });
    const docs = [{ id: "a", text: "giá" }];
    assert.equal(await vector.vectorRank("k2", "v", docs, "giá", { tenantId: 0, accountId: "" }), null, "đang dựng");
    await settle();
    assert.deepEqual(await vector.vectorRank("k2", "v", docs, "giá", { tenantId: 0, accountId: "" }), ["a"]);
    slow = true;
    const t0 = Date.now();
    assert.equal(await vector.vectorRank("k2", "v", docs, "giá", { tenantId: 0, accountId: "" }), null);
    assert.ok(Date.now() - t0 < vector.QUERY_TIMEOUT_MS + 500);
  });

  it("tenant chưa có snapshot hợp lệ ⇒ không embed (fail closed như cổng LLM)", () => {
    vector.setEmbedderForTest(fakeEmbed);
    assert.equal(vector.embedderFor(99), null);
    assert.ok(vector.embedderFor(0));
  });

  it("fuseRanks: mục cả hai danh sách cùng xếp cao đứng đầu", () => {
    const r = vector.fuseRanks([["x", "y", "z"], ["y", "x", "w"]], 3).map((h) => h.id);
    assert.deepEqual(r.slice(0, 2).sort(), ["x", "y"]);
    assert.equal(r.length, 3);
  });
});
