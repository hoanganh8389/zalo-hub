/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — parse 12 ca; không đổi ⇒ không gọi; đổi / ≥ 24 h ⇒ crm_signal với contact; prompt chỉ khách 1-1
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";
import { bizcityCrmSignalArgs, bizcityParseSignals, bizcityRecordSignals, resetSignalCacheForTest, SIGNAL_CACHE_TTL_MS, type BizCitySignals } from "./summary-signals.js";
import { buildSummaryPrompt } from "./thread-summarizer.js";

const SUM = "Khách Lan hỏi sữa cho bé 1 tuổi, hay táo bón, tầm 600k.";

describe("bizcityParseSignals (thuần, 12 ca)", () => {
  const cases: [string, string, BizCitySignals, string?][] = [
    ["đủ 3 dòng", `${SUM}\nNHIET: nong (78)\nCAM_XUC: tich_cuc\nY_DINH: mua sữa, hỏi giá`, { nhiet: { value: "nong", score: 78 }, cam_xuc: { value: "tich_cuc" }, y_dinh: { value: ["mua sữa", "hỏi giá"] } }],
    ["không có nhãn", SUM, {}],
    ["nhiệt không điểm", `${SUM}\nNHIET: lanh`, { nhiet: { value: "lanh" } }],
    ["có dấu + hoa thường", `${SUM}\nNhiệt: Ấm (55)\nCảm_xúc: Giận`, { nhiet: { value: "am", score: 55 }, cam_xuc: { value: "gian" } }],
    ["điểm ngoài 0-100 ⇒ bỏ điểm", `${SUM}\nNHIET: nong (150)`, { nhiet: { value: "nong" } }],
    ["giá trị lạ ⇒ bỏ nhãn", `${SUM}\nNHIET: rat_nong (90)\nCAM_XUC: vui_ve`, {}],
    ["ý định '-' ⇒ không có", `${SUM}\nY_DINH: -`, {}],
    ["ý định > 3 từ khoá ⇒ 3, trùng bỏ", `${SUM}\nY_DINH: a, b, b, c, d`, { y_dinh: { value: ["a", "b", "c"] } }],
    ["gạch đầu dòng", `${SUM}\n- NHIET: am (40)\n- CAM_XUC: trung_tinh`, { nhiet: { value: "am", score: 40 }, cam_xuc: { value: "trung_tinh" } }],
    ["cảm xúc kèm giải thích", `${SUM}\nCAM_XUC: tieu_cuc (phàn nàn giao chậm)`, { cam_xuc: { value: "tieu_cuc" } }],
    ["ý định 'không' ⇒ không có", `${SUM}\nY_DINH: không`, {}],
    ["nhãn nằm giữa văn bản vẫn bị tách", `Dòng 1\nNHIET: am (50)\nDòng 2`, { nhiet: { value: "am", score: 50 } }, "Dòng 1\nDòng 2"],
  ];
  for (const [name, text, want, summary] of cases) {
    it(name, () => {
      const r = bizcityParseSignals(text);
      assert.deepEqual(r.signals, want);
      assert.equal(r.summary, summary ?? SUM);
      assert.doesNotMatch(r.summary, /NHIET|CAM_XUC|Y_DINH|Nhiệt/);
    });
  }
});

describe("bizcityRecordSignals (cache 24 h theo người, đường hệ thống)", () => {
  const OK = { ok: true, result: { structuredContent: { success: true, data: { status: "done" } } } } as unknown as HubMcpResult;
  const contact = { platform: "zalo", channel_ref: "100001", platform_uid: "8401", display_name: "Lan" };
  const scope = { keyId: 7, accountId: "100001", principalHash: "aa".repeat(32), turnId: "signal-100001" };
  let calls: Record<string, unknown>[] = [];
  const sink = (ok = true) => ({ personKey: "zalo:8401", scope, contact, call: async (_s: unknown, n: string, a: Record<string, unknown>) => { assert.equal(n, "automation.run_scenario"); calls.push(a); return ok ? OK : ({ ok: false, kind: "site", code: "x" } as unknown as HubMcpResult); } });
  const S: BizCitySignals = { nhiet: { value: "nong", score: 80 }, cam_xuc: { value: "tich_cuc" } };
  beforeEach(() => {
    calls = [];
    resetSignalCacheForTest();
  });
  it("lần đầu ⇒ mỗi nhãn một lời gọi crm_signal, contact ở mức trên cùng", async () => {
    assert.deepEqual(await bizcityRecordSignals(S, sink(), 1000), ["nhiet", "cam_xuc"]);
    assert.deepEqual(calls[0], { scenario: "crm_signal", prompt: "crm_signal nhiet", input: { kind: "nhiet", value: "nong", score: 80 }, contact });
  });
  it("không đổi trong 24 h ⇒ không gọi; đổi mức ⇒ gọi đúng nhãn đó; ≥ 24 h ⇒ gọi lại", async () => {
    await bizcityRecordSignals(S, sink(), 1000);
    calls = [];
    assert.deepEqual(await bizcityRecordSignals({ ...S, nhiet: { value: "nong", score: 60 } }, sink(), 2000), [], "chỉ đổi điểm ⇒ không gọi");
    assert.equal(calls.length, 0);
    assert.deepEqual(await bizcityRecordSignals({ ...S, cam_xuc: { value: "gian" } }, sink(), 3000), ["cam_xuc"]);
    assert.deepEqual(await bizcityRecordSignals(S, sink(), 1000 + SIGNAL_CACHE_TTL_MS), ["nhiet", "cam_xuc"]);
  });
  it("site lỗi ⇒ không vào cache (lần sau thử lại)", async () => {
    assert.deepEqual(await bizcityRecordSignals(S, sink(false), 1000), []);
    assert.deepEqual(await bizcityRecordSignals(S, sink(), 1001), ["nhiet", "cam_xuc"]);
  });
  it("y_dinh gửi chuỗi từ khoá", () => {
    assert.equal((bizcityCrmSignalArgs({ y_dinh: { value: ["mua sữa", "hỏi giá"] } }, "y_dinh", contact).input as Record<string, unknown>).value, "mua sữa, hỏi giá");
  });
});

describe("buildSummaryPrompt + nhãn (chỉ khách 1-1, cùng một prompt)", () => {
  const backlog = [{ id: 1, role: "user", sender_name: "Lan", content: "mua sữa" }];
  it("dm + signals ⇒ có 3 dòng mẫu; nhóm / không signals ⇒ không", () => {
    assert.match(buildSummaryPrompt("", backlog, "dm", { signals: true }), /NHIET: nong\|am\|lanh[\s\S]*CAM_XUC[\s\S]*Y_DINH/);
    assert.doesNotMatch(buildSummaryPrompt("", backlog, "dm"), /NHIET/);
    assert.doesNotMatch(buildSummaryPrompt("", backlog, "group", { signals: true }), /NHIET/);
  });
});
