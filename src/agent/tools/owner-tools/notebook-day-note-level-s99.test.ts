// @axis twin-agent-axis@1 tool notebook_search
// [2026-10-13 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P43 — ngày của GHI CHÚ, không phải của SỔ.
// Site gom mọi ghi chú vào một sổ (S99-P41) thì `notebook_meta.day_key` không còn là một ngày
// duy nhất, nên câu "ghi chú hôm qua" phải lọc theo `day_key` của từng ghi chú. Bản sao cũ
// (ghi chú chưa có ngày) vẫn phải chạy như trước, không được coi là "ngày khác".
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let store: typeof import("../../../brain-core/packs/store.js");
let search: typeof import("./notebook-search-tool.js");

const KEY = 73;
const ACC_ONE = "730001"; // một sổ duy nhất, ghi chú có ngày
const ACC_OLD = "730002"; // bản sao cũ: sổ theo ngày, ghi chú chưa có ngày
const HASH = "dd".repeat(32);

const axis = (accountId: string): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-43",
  tenantId: KEY, accountId, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
});

const note = (nb: number, id: string, text: string, day?: string) => ({
  chunk_id: `${nb}:${id}`, notebook_id: nb, source_id: Number(id), source_title: "Tin nhắn", text, hash: "", updated_at: "",
  ...(day ? { day_key: day } : {}),
});

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../../../brain-core/packs/store.js");
  search = await import("./notebook-search-tool.js");

  // Sổ 200 là SỔ CHÍNH: meta mang day_key "main", mọi ghi chú nằm trong đó, mỗi ghi chú có ngày riêng.
  await store.replacePack(KEY, ACC_ONE, {
    kind: "owner_knowledge", userHash: HASH, version: "v-1", asOf: "2026-10-13T09:00:00Z",
    items: [
      note(200, "1", "Chốt giá ca máy với anh Dũng.", "20261013"),
      note(200, "2", "Gọi kho nhập hàng.", "20261013"),
      note(200, "3", "Khách A xin giảm giá 5%.", "20261012"),
      note(200, "4", "Hoá đơn điện tháng 9.", "20260930"),
    ],
  });
  await store.replacePack(KEY, ACC_ONE, {
    kind: "notebook_meta", userHash: HASH, version: "v-m", asOf: "2026-10-13T09:00:00Z",
    items: [{ notebook_id: 200, title: "Sổ ghi chú", day_key: "main", workspace_id: "w", source_count: 4, updated_at: "2026-10-13" }],
  });

  // Bản sao cũ: ngày chỉ có ở sổ.
  await store.replacePack(KEY, ACC_OLD, {
    kind: "owner_knowledge", userHash: HASH, version: "v-1", asOf: "2026-10-13T09:00:00Z",
    items: [note(301, "1", "Chốt giá ca máy với anh Dũng."), note(302, "1", "Khách A xin giảm giá 5%.")],
  });
  await store.replacePack(KEY, ACC_OLD, {
    kind: "notebook_meta", userHash: HASH, version: "v-m", asOf: "2026-10-13T09:00:00Z",
    items: [
      { notebook_id: 301, title: "Ghi chú ngày 13/10/2026", day_key: "20261013", workspace_id: "w", source_count: 1, updated_at: "2026-10-13" },
      { notebook_id: 302, title: "Ghi chú ngày 12/10/2026", day_key: "20261012", workspace_id: "w", source_count: 1, updated_at: "2026-10-12" },
    ],
  });
});

after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("ghi chú theo ngày khi mọi ghi chú nằm chung một sổ (S99-P43)", () => {
  it("lấy đúng ghi chú của ngày đó, dù sổ không mang ngày nào", async () => {
    const r = await search.searchOwnerNotebookDay(axis(ACC_ONE), "20261013", "hôm nay ghi gì");
    assert.equal(r.ok, true);
    if (r.ok !== true) return;

    const texts = r.hits.map((h) => h.text).join(" | ");
    assert.equal(r.hits.length, 2, texts);
    assert.match(texts, /giá ca máy/);
    assert.match(texts, /nhập hàng/);
    assert.ok(!texts.includes("giảm giá 5%"), "ghi chú ngày khác không được lọt vào");
  });

  it("ngày khác lấy đúng ghi chú của ngày khác", async () => {
    const r = await search.searchOwnerNotebookDay(axis(ACC_ONE), "20261012", "hôm qua ghi gì");
    assert.equal(r.ok, true);
    if (r.ok !== true) return;

    assert.equal(r.hits.length, 1);
    assert.match(r.hits[0]!.text, /giảm giá 5%/);
  });

  it("ngày không có ghi chú ⇒ rỗng, để người gọi nói thật", async () => {
    const r = await search.searchOwnerNotebookDay(axis(ACC_ONE), "20260101", "ngày đó ghi gì");
    assert.equal(r.ok, true);
    if (r.ok !== true) return;

    assert.equal(r.hits.length, 0);
  });

  it("bản sao cũ (ghi chú chưa có ngày) vẫn lọc theo sổ ngày như trước", async () => {
    const r = await search.searchOwnerNotebookDay(axis(ACC_OLD), "20261013", "hôm nay ghi gì");
    assert.equal(r.ok, true);
    if (r.ok !== true) return;

    assert.equal(r.hits.length, 1);
    assert.match(r.hits[0]!.text, /giá ca máy/);
  });
});
