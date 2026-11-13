// @axis twin-agent-axis@1 tool notebook_search
// [2026-10-11 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P8/P9/P16 — test: khoanh vùng sổ (hỏi ≤ 3 lựa chọn, chọn "1 và 2"), nhiều ý một lần gọi, ghi chú vừa gửi.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let store: typeof import("../../../brain-core/packs/store.js");
let search: typeof import("./notebook-search-tool.js");
let focus: typeof import("../../notebook-focus.js");
let fresh: typeof import("../../notebook-freshness.js");

const KEY = 51;
const ACC = "300001";
const HASH = "cc".repeat(32);

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "zalo_personal", role: "owner", modes: ["notebook"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-1",
  tenantId: KEY, accountId: ACC, capture: { files: true, remember: true }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});
const msg = (text: string) => ({ threadId: "th-1", text }) as never;
const call = async (ax: TurnAxis, text: string, args: Record<string, unknown>): Promise<string> =>
  String(await search.createNotebookSearchTool({ axis: ax, message: msg(text) }).execute!(args as never, { toolCallId: "1", messages: [] } as never));

const day = (i: number) => `202610${String(i).padStart(2, "0")}`;
const chunk = (nb: number, id: string, text: string) => ({ chunk_id: `${nb}:${id}`, notebook_id: nb, source_id: 1, source_title: "Tin nhắn", text, hash: "", updated_at: "" });

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../../../brain-core/packs/store.js");
  search = await import("./notebook-search-tool.js");
  focus = await import("../../notebook-focus.js");
  fresh = await import("../../notebook-freshness.js");
  // 7 daily notebooks (> 5 ⇒ the fence matters); two mention "giảm giá"
  const items = [
    chunk(101, "1", "Khách A xin giảm giá 5% gói B."),
    chunk(102, "1", "Kiểm tồn kho, giảm giá hàng cũ."),
    chunk(103, "1", "Gọi kho nhập hàng."),
    chunk(104, "1", "Doanh thu tuần 182 triệu."),
    chunk(105, "1", "Họp đội marketing."),
    chunk(106, "1", "Giao hàng quận 7."),
    chunk(107, "1", "Hoá đơn điện."),
  ];
  await store.replacePack(KEY, ACC, { kind: "owner_knowledge", userHash: HASH, version: "v-1", asOf: "2026-10-08T09:00:00Z", items });
  await store.replacePack(KEY, ACC, {
    kind: "notebook_meta", userHash: HASH, version: "v-m", asOf: "2026-10-08T09:00:00Z",
    items: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ notebook_id: 100 + i, title: `Sổ tay ${String(i).padStart(2, "0")}/10`, day_key: day(i), workspace_id: "w", source_count: 1, updated_at: "2026-10-0" + i })),
  });
});

after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  focus.resetFocusFacts();
  delete process.env.NOTEBOOK_FOCUS;
  delete process.env.NOTEBOOK_MULTI_QUERY;
});

describe("notebook_search · khoanh vùng 3–5 sổ theo luật bác sĩ (S99-P16)", () => {
  it("câu chưa đủ điểm ⇒ một câu hỏi, ≤ 3 lựa chọn; không tính là đã tra", async () => {
    const ax = axis();
    const out = await call(ax, "kiểm tra lại vụ giảm giá", { query: "vụ giảm giá" });
    assert.match(out, /^need_choice \(vòng 1\/2\)/);
    const options = out.split("\n").filter((l) => /^\d\. /.test(l));
    assert.ok(options.length >= 1 && options.length <= 3, out);
    assert.match(out, /Sổ tay 0[12]\/10/);
    assert.equal(ax.notebookSearchCalls?.mine ?? 0, 0, "asking is not a search");
  });

  it('lượt sau trả lời "1 và 2" ⇒ tra đúng 2 sổ đó, mở đầu bằng phạm vi', async () => {
    await call(axis(), "kiểm tra lại vụ giảm giá", { query: "vụ giảm giá" });
    const out = await call(axis(), "1 và 2", { query: "vụ giảm giá" });
    assert.match(out, /nội dung \(2 sổ: Sổ tay 0[12]\/10, Sổ tay 0[12]\/10\)/); // [2026-10-24 01:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 (Q131-2)
    assert.match(out, /giảm giá/);
    assert.ok(!out.includes("Hoá đơn điện"), "only the chosen notebooks");
  });

  it("NOTEBOOK_FOCUS=off ⇒ không hỏi, tra 5 sổ điểm cao nhất", async () => {
    process.env.NOTEBOOK_FOCUS = "off";
    const out = await call(axis(), "kiểm tra lại vụ giảm giá", { query: "vụ giảm giá" });
    assert.match(out, /nội dung \(5 sổ/); // [2026-10-24 01:01 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B3 (Q131-2)
  });

  it("notebook_ids rõ ràng ⇒ không hỏi; câu hỏi theo ngày ⇒ không hỏi (F2)", async () => {
    const a = await call(axis(), "sổ 04", { query: "doanh thu", notebook_ids: [104] });
    assert.match(a, /182 triệu/);
    const b = await call(axis(), "ngày 03/10 ghi gì", { query: "ghi gì", day: "2026-10-03" });
    assert.match(b, /Gọi kho nhập hàng/);
    assert.ok(!/need_choice/.test(b));
  });
});

describe("notebook_search · nhiều ý một lần gọi (S99-P9)", () => {
  it("queries ⇒ 1–3 truy vấn khác nhau; công tắc tắt ⇒ chỉ ý đầu", () => {
    assert.deepEqual(search.searchQueries("x", ["doanh thu", " doanh thu ", "giao hàng", "kho", "thừa"]), ["doanh thu", "giao hàng", "kho"]);
    assert.deepEqual(search.searchQueries("giá", undefined), ["giá"]);
    process.env.NOTEBOOK_MULTI_QUERY = "0";
    assert.deepEqual(search.searchQueries("x", ["a", "b"]), ["a"]);
  });

  it("hai ý trong sổ đã chọn ⇒ một lần gọi, có kết quả của cả hai", async () => {
    const ax = axis();
    const out = await call(ax, "doanh thu và giao hàng", { query: "doanh thu và giao hàng", queries: ["doanh thu tuần", "giao hàng quận 7"], notebook_ids: [104, 106] });
    assert.match(out, /182 triệu/);
    assert.match(out, /quận 7/);
    assert.equal(ax.notebookSearchCalls?.mine, 1);
  });
});

describe("câu hỏi theo ngày: ghi chú vừa gửi (S99-P8)", () => {
  const t = { tenantId: KEY, accountId: ACC, userHash: HASH };
  const today = (iso: string) => iso.startsWith("2026-10-11");
  const row = (createdAt: string, payload: Record<string, unknown>) => ({ createdAt, payload: { user_hash: HASH, ...payload } });

  it("ghi nhớ hôm nay chưa có trong bản sao ⇒ hiện nguyên văn; đã có ⇒ không lặp; của người khác ⇒ không", async () => {
    const p = await fresh.pendingCaptures(t, { isToday: today, syncedAtIso: "2026-10-11T08:00:00Z", copyTexts: ["Gọi lại cho chị Lan lúc 3h"] }, [
      row("2026-10-11T09:00:00Z", { kind: "remember", items: [{ kind: "text", text: "Đặt thêm 20 hộp quà" }] }),
      row("2026-10-11T07:00:00Z", { kind: "remember", items: [{ kind: "text", text: "Gọi lại cho chị Lan lúc 3h" }] }),
      row("2026-10-11T07:30:00Z", { kind: "remember", items: [{ kind: "text", text: "Trước lần sync nhưng site chưa nạp" }] }),
      row("2026-10-10T23:00:00Z", { kind: "remember", items: [{ kind: "text", text: "Hôm qua" }] }),
      { createdAt: "2026-10-11T09:00:00Z", payload: { user_hash: "dd".repeat(32), kind: "remember", items: [{ kind: "text", text: "Của staff khác" }] } },
      row("2026-10-11T09:10:00Z", { kind: "file", items: [{ kind: "image" }, { kind: "image" }] }),
      row("2026-10-11T07:10:00Z", { kind: "file", items: [{ kind: "image" }] }),
    ]);
    assert.deepEqual(p.texts, ["Trước lần sync nhưng site chưa nạp", "Đặt thêm 20 hộp quà"]);
    assert.equal(p.files, 2, "files only after the last sync");
    assert.match(fresh.pendingSection(p), /Vừa ghi, đang lưu/);
    assert.equal(fresh.pendingSection({ texts: [], files: 0 }), "");
  });

  it("đoạn rỗng trong bản sao không nuốt ghi chú", async () => {
    const p = await fresh.pendingCaptures(t, { isToday: today, syncedAtIso: "", copyTexts: ["", "   "] }, [row("2026-10-11T09:00:00Z", { kind: "remember", items: [{ kind: "text", text: "Ghi chú mới" }] })]);
    assert.deepEqual(p.texts, ["Ghi chú mới"]);
  });

  it("ymdDiffDays", () => {
    assert.equal(search.ymdDiffDays("20261011", "20261011"), 0);
    assert.equal(search.ymdDiffDays("20261011", "20261010"), 1);
    assert.equal(search.ymdDiffDays("20261011", "20260701"), 102);
  });
});
