// @axis twin-agent-axis@1 tool notebook_search
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

/**
 * PHASE-0.87 BC-5 (BM25) - `notebook_search` owner scope reads ONLY this number's `owner_knowledge` of the turn's
 * principal, records `packs_read`, returns `as_of`; every other turn is refused with a `ketQuaLoi` code.
 */

let dataDir: string;
let store: typeof import("../../../brain-core/packs/store.js");
let search: typeof import("./notebook-search-tool.js");
let failure: typeof import("../tool-failure-result.js");

const KEY = 41;
const HASH_A = "aa".repeat(32);
const HASH_B = "bb".repeat(32);

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH_A, traceId: "t-1",
  tenantId: KEY, accountId: "200001", capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});

const chunk = (id: string, text: string, nb = 88) => ({ chunk_id: id, notebook_id: nb, source_id: 1, source_title: "bang-gia.pdf", text, hash: "", updated_at: "" });

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../../../brain-core/packs/store.js");
  search = await import("./notebook-search-tool.js");
  failure = await import("../tool-failure-result.js");
  await store.replacePack(KEY, "200001", { kind: "owner_knowledge", userHash: HASH_A, version: "v-a", asOf: "2026-10-01T09:10:00Z", items: [chunk("88:1", "Bảng giá tháng 10: hộp 500g 120.000đ."), chunk("88:2", "Giao hàng nội thành miễn phí.")] });
  await store.replacePack(KEY, "200001", { kind: "notebook_meta", userHash: HASH_A, version: "v-m", asOf: "2026-10-01T09:10:00Z", items: [{ notebook_id: 88, title: "Zalo Shop Hoa 01/10", day_key: "20261001", workspace_id: "w", source_count: 2, updated_at: "" }] });
  // Số KHÁC của cùng tenant, chủ khác: không bao giờ lọt sang
  await store.replacePack(KEY, "200002", { kind: "owner_knowledge", userHash: HASH_B, version: "v-b", asOf: "2026-10-01T09:10:00Z", items: [chunk("99:1", "Bảng giá bí mật của số khác: 999.000đ.", 99)] });
});

after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("notebook_search · owner scope (BC-5)", () => {
  it("chỉ trả đoạn của notebook ĐÚNG số + đúng chủ, kèm as_of, ghi packs_read", async () => {
    const ax = axis();
    const out = String(await search.createNotebookSearchTool({ axis: ax }).execute!({ query: "bảng giá" }, { toolCallId: "1", messages: [] } as never));
    assert.match(out, /ghi chú mới nhất trong sổ lúc 2026-10-01T09:10:00Z/); // PHASE-0.99 Q99-11: as_of = giờ của dữ liệu, nói kèm giờ đồng bộ
    assert.match(out, /KHÔNG phải giờ đồng bộ; bản sao đồng bộ lần cuối/);
    assert.match(out, /120\.000đ/);
    assert.match(out, /Zalo Shop Hoa 01\/10/);
    assert.ok(!out.includes("999.000"), "không đọc chéo số khác");
    assert.deepEqual(ax.packsRead.map((p) => p.kind).sort(), ["notebook_meta", "owner_knowledge"]);
  });

  it("gõ không dấu vẫn khớp; không khớp ⇒ câu trả lời thật (không phải lỗi)", async () => {
    const r = await search.searchOwnerNotebook(axis(), "giao hang noi thanh");
    assert.ok(r.ok && r.hits[0]?.chunk_id === "88:2");
    const none = await search.createNotebookSearchTool({ axis: axis() }).execute!({ query: "xe máy" }, { toolCallId: "2", messages: [] } as never);
    assert.equal(failure.laKetQuaLoi(none), false);
  });

  it("lượt khách / thiếu mode / chủ khác / không axis ⇒ ketQuaLoi có mã, không trả dữ liệu", async () => {
    const cases: [Partial<TurnAxis> | null, RegExp][] = [
      [{ role: "customer", userHash: "" }, /not_owner_turn/],
      [{ modes: [] }, /mode_not_allowed/],
      [{ userHash: HASH_B }, /not_own_notebook/],
      [null, /not_owner_turn/],
    ];
    for (const [over, code] of cases) {
      const r = await search.createNotebookSearchTool({ axis: over ? axis(over) : undefined }).execute!({ query: "bảng giá" }, { toolCallId: "3", messages: [] } as never);
      assert.ok(failure.laKetQuaLoi(r), JSON.stringify(over));
      assert.match((r as { loi: string }).loi, code);
    }
  });
});

describe("notebook_search - nói thật khi bản sao có thể cũ (PHASE-0.87 CL-D7)", () => {
  it("packFreshnessNote: stale ⇒ báo đang đồng bộ; đồng bộ lâu hơn 15 phút ⇒ báo có thể chưa mới; còn tươi ⇒ rỗng", () => {
    const now = Date.parse("2026-10-01T10:00:00Z");
    assert.match(search.packFreshnessNote({ stale: true, syncedAt: "2026-10-01T09:59:00Z" }, now), /đang được đồng bộ/);
    assert.match(search.packFreshnessNote({ stale: false, syncedAt: "2026-10-01T09:30:00Z" }, now), /đồng bộ lần cuối lúc 2026-10-01T09:30:00Z/);
    assert.equal(search.packFreshnessNote({ stale: false, syncedAt: "2026-10-01T09:55:00Z" }, now), "");
    assert.equal(search.packFreshnessNote({ stale: false, syncedAt: "" }, now), "", "không rõ thời điểm ⇒ không đoán");
  });

  it("site vừa báo đổi (invalidate) ⇒ kết quả tra kèm lời nhắc tài liệu vừa gửi có thể chưa có", async () => {
    await store.markPacksStale(KEY, "200001", ["owner_knowledge"]);
    const out = String(await search.createNotebookSearchTool({ axis: axis() }).execute!({ query: "xe máy" }, { toolCallId: "4", messages: [] } as never));
    assert.match(out, /đang được đồng bộ/);
  });
});

describe("notebook_search - Ask Brain focus khi website không trả lời (PHASE-0.89 S89-B5)", () => {
  before(async () => {
    await store.replacePack(KEY, "200001", {
      kind: "owner_knowledge", userHash: HASH_A, version: "v-a2", asOf: "2026-10-03T09:10:00Z",
      items: [chunk("88:1", "Bảng giá tháng 10: hộp 500g 120.000đ."), chunk("77:1", "Bảng giá sỉ riêng cho đại lý: 90.000đ.", 77)],
    });
  });

  it("bản sao của cell: chỉ đoạn của sổ đang chọn", async () => {
    const out = String(await search.createNotebookSearchTool({ axis: axis({ focusNotebookId: 77 }) }).execute!({ query: "bảng giá" }, { toolCallId: "5", messages: [] } as never));
    assert.match(out, /90\.000đ/);
    assert.ok(!out.includes("120.000"), "không lấy sổ khác");
  });

  it("sổ đang chọn không có trong bản sao ⇒ nói thật, không lấy sổ khác thay vào", async () => {
    const out = String(await search.createNotebookSearchTool({ axis: axis({ focusNotebookId: 55 }) }).execute!({ query: "bảng giá" }, { toolCallId: "6", messages: [] } as never));
    assert.match(out, /Sổ đang chọn \(#55\)/);
    assert.ok(!out.includes("120.000") && !out.includes("90.000"));
  });
});
