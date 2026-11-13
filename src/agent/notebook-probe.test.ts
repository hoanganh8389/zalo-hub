// @axis twin-agent-axis@1 tool notebook_search
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { TurnAxis } from "./turn-axis.js";

/**
 * PHASE-0.89 S89-Q1…Q4 (doc 44) - fast answer + grounded "tra sâu" buttons: the probe counts matching passages per notebook
 * (no text out), the buttons are ranked/capped, the web rule replaces the in-words "có muốn tra không", and notebook_search
 * runs once per scope per turn unless the person asks for more.
 */

type Json = Record<string, any>;
let dataDir: string;
let store: typeof import("../brain-core/packs/store.js");
let probe: typeof import("./notebook-probe.js");
let search: typeof import("./tools/owner-tools/notebook-search-tool.js");
let failure: typeof import("./tools/tool-failure-result.js");
let prompt: typeof import("./owner-agent-prompt.js");
let checksum: typeof import("../../contracts/checksum.js");

const KEY = 43;
const ACC = "200009";
const HASH = "cd".repeat(32);

const axis = (over: Partial<TurnAxis> = {}): TurnAxis => ({
  surface: "twinchat", role: "owner", modes: ["notebook", "deep_analysis"], blocks: ["base", "owner_agent"], userHash: HASH, traceId: "t-q",
  tenantId: KEY, accountId: ACC, capture: { files: false, remember: false }, anchorMsgId: "m", packsRead: [], captured: 0, rememberCalls: 0,
  ...over,
});
const chunk = (id: string, text: string, nb: number) => ({ chunk_id: id, notebook_id: nb, source_id: 1, source_title: "ghi-chu.txt", text, hash: "", updated_at: "" });
const run = (t: { execute?: unknown }, input: unknown) => (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "1", messages: [] });

before(async () => {
  dataDir = setupTestEnv();
  store = await import("../brain-core/packs/store.js");
  probe = await import("./notebook-probe.js");
  search = await import("./tools/owner-tools/notebook-search-tool.js");
  failure = await import("./tools/tool-failure-result.js");
  prompt = await import("./owner-agent-prompt.js");
  checksum = await import("../../contracts/checksum.js");
  await store.replacePack(KEY, ACC, {
    kind: "owner_knowledge", userHash: HASH, version: "v1", asOf: "2026-10-03T09:00:00Z",
    items: [
      chunk("50:1", "Bé tăng cân chậm: cho bú cữ đêm, theo dõi đường cong tăng trưởng.", 50),
      chunk("50:2", "Tăng cân tháng thứ 6 khoảng 400 gam là bình thường.", 50),
      chunk("50:3", "Bảng theo dõi cân nặng của bé hàng tuần.", 50),
      chunk("21:1", "Thực đơn ăn dặm giúp bé tăng cân đều.", 21),
      chunk("21:2", "Sữa công thức và cân nặng của trẻ sơ sinh.", 21),
      chunk("9:1", "Lịch giao hàng thứ sáu.", 9),
    ],
  });
  await store.replacePack(KEY, ACC, {
    kind: "notebook_meta", userHash: HASH, version: "m1", asOf: "2026-10-03T09:00:00Z",
    items: [
      { notebook_id: 50, title: "Baby Coach - Tăng cân", day_key: "", workspace_id: "w", source_count: 3, updated_at: "" },
      { notebook_id: 21, title: "Ăn dặm", day_key: "", workspace_id: "w", source_count: 2, updated_at: "" },
    ],
  });
});

after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("S89-Q1/Q2 - dò sổ sau câu trả lời nhanh", () => {
  it("suggestionsOf: nhiều đoạn trước, ≥ 2 đoạn, tối đa 3, bỏ sổ đang chọn; deep chỉ cho chủ có deep_analysis và ≥ 2 sổ riêng khớp", () => {
    const c = (scope: "mine" | "shop", notebook_id: number, hits: number) => ({ scope, notebook_id, hits, label: `S${notebook_id}` });
    const counts = [c("mine", 1, 2), c("mine", 2, 9), c("shop", 3, 5), c("mine", 4, 1), c("shop", 5, 3)];
    const s = probe.suggestionsOf(counts, "câu hỏi", { role: "owner", modes: ["notebook", "deep_analysis"] });
    assert.deepEqual(s.filter((x) => x.kind === "notebook").map((x) => (x as Json).notebook_id), [2, 3, 5]);
    assert.equal(s.at(-1)!.kind, "deep");
    assert.equal((s[0] as Json).ask, "câu hỏi", "sổ riêng: hỏi lại với focus_notebook_id");
    assert.match((s[1] as Json).ask, /^Tra trong tài liệu "S3": câu hỏi$/, "sổ shop: hỏi kèm tên tài liệu");
    assert.ok(!probe.suggestionsOf(counts, "q", { role: "owner", modes: ["notebook"] }).some((x) => x.kind === "deep"), "không có mode deep_analysis");
    assert.ok(!probe.suggestionsOf(counts, "q", { role: "staff", modes: ["notebook", "deep_analysis"] }).some((x) => x.kind === "deep"), "nhân sự không mở phân tích sâu");
    assert.ok(!probe.suggestionsOf(counts, "q", { role: "owner", modes: ["notebook"], focusNotebookId: 2 }).some((x) => (x as Json).notebook_id === 2), "không gợi ý lại sổ đang chọn");
  });

  it("probeNotebooks trên bản sao của chủ: đếm theo sổ, tên từ notebook_meta, không trả văn bản đoạn", async () => {
    const s = await probe.probeNotebooks(axis(), "bé tăng cân", 2_000);
    const nb = s.filter((x) => x.kind === "notebook") as Json[];
    assert.deepEqual(nb.map((x) => [x.notebook_id, x.label, x.scope]), [[50, "Baby Coach - Tăng cân", "mine"], [21, "Ăn dặm", "mine"]]);
    assert.ok(nb[0].hits >= 2);
    assert.ok(s.some((x) => x.kind === "deep"), "2 sổ riêng khớp + chủ có deep_analysis");
    assert.ok(!JSON.stringify(s).includes("cữ đêm"), "không lộ văn bản đoạn");
  });

  it("khách / không mode notebook / câu rỗng ⇒ không gợi ý sổ riêng; không bao giờ ném", async () => {
    assert.deepEqual(await probe.probeNotebooks(axis({ role: "customer", modes: [], userHash: "" }), "bé tăng cân", 2_000), []);
    assert.deepEqual(await probe.probeNotebooks(axis({ modes: [] }), "bé tăng cân", 2_000), []);
    assert.deepEqual(await probe.probeNotebooks(axis(), "   ", 2_000), []);
  });

  it("fixture turn.suggestions: khoá đúng hợp đồng, nằm trong CHECKSUMS", () => {
    const f = JSON.parse(fs.readFileSync(path.join(checksum.taaDir(), "turn.suggestions.json"), "utf8")) as Json;
    for (const s of f.final_done.suggestions as Json[]) assert.deepEqual(Object.keys(s), f.suggestion_keys[s.kind]);
    assert.equal(f.limits.max_notebooks, probe.PROBE_MAX_NOTEBOOKS);
    assert.equal(f.limits.min_hits, probe.PROBE_MIN_HITS);
    assert.equal(f.limits.probe_budget_ms, probe.PROBE_BUDGET_MS);
    const sums = JSON.parse(fs.readFileSync(path.join(checksum.taaDir(), "CHECKSUMS.json"), "utf8")) as Json;
    assert.ok("turn.suggestions.json" in sums.files);
  });
});

describe("S89-Q3/Q4 - nói chuyện như chat, tra một lần", () => {
  it("web (twinchat/gpt) có luật trả lời nhanh, không hỏi bằng chữ; Zalo không có", () => {
    assert.ok(prompt.axisPersonaSections(axis()).includes(prompt.WEB_FAST_ANSWER_RULE));
    assert.ok(prompt.axisPersonaSections(axis({ surface: "gpt", role: "staff" })).includes(prompt.WEB_FAST_ANSWER_RULE));
    assert.ok(!prompt.axisPersonaSections(axis({ surface: "zalo_personal" })).includes(prompt.WEB_FAST_ANSWER_RULE));
    assert.ok(!prompt.axisPersonaSections(axis({ role: "customer", modes: [], userHash: "" })).includes(prompt.WEB_FAST_ANSWER_RULE));
  });

  it("notebook_search: lần 2 cùng phạm vi trong lượt bị từ chối; người dùng nói 'tra kỹ' thì cho", async () => {
    const ax = axis();
    const t = search.createNotebookSearchTool({ axis: ax, message: { text: "bé tăng cân thế nào" } as never });
    assert.equal(failure.laKetQuaLoi(await run(t, { query: "tăng cân", scope: "mine" })), false);
    const second = await run(t, { query: "cân nặng", scope: "mine" });
    assert.ok(failure.laKetQuaLoi(second));
    assert.match((second as { loi: string }).loi, /Đã tra một lần/);
    const ax2 = axis();
    const t2 = search.createNotebookSearchTool({ axis: ax2, message: { text: "tra kỹ giúp mình nhé" } as never });
    await run(t2, { query: "tăng cân", scope: "mine" });
    assert.equal(failure.laKetQuaLoi(await run(t2, { query: "cân nặng", scope: "mine" })), false);
    assert.ok(search.asksForMoreSearch("Tìm thêm trong sổ"));
    assert.ok(!search.asksForMoreSearch("bé tăng cân"));
  });
});
