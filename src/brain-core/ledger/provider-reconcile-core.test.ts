/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — phần thuần của đối soát nhà cung cấp
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregate, classify, isEnabled, isOpenRouterBase, parseIntervalMin, parseKeyResponse, parseSharedKey, reconcileWindow, SHARED_KEY_NOTE, shouldSnapshot, type SnapPoint } from "./provider-reconcile-core.js";

const P = (id: number, at: string, usage: number | null, label = "sk-or-v1-abc...xyz", ok = true): SnapPoint => ({ id, taken_at: at, key_label: label, usage_total: usage, raw_ok: ok });
const T0 = "2026-10-13T10:00:00.000Z";
const T1 = "2026-10-13T11:00:00.000Z";

describe("parseKeyResponse", () => {
  it("đọc dạng {data:{…}} đủ trường, BYOK tách riêng", () => {
    const s = parseKeyResponse({ data: { label: "sk-or-v1-abc...xyz", limit: null, usage: 12.5, usage_daily: 1.25, usage_weekly: 3, usage_monthly: 9, byok_usage: 4, is_free_tier: false } });
    assert.equal(s.ok, true);
    assert.equal(s.usage_total, 12.5);
    assert.equal(s.byok_total, 4);
    assert.equal(s.usage_daily, 1.25);
  });
  it("thiếu trường ⇒ null, không ném; thiếu usage ⇒ ok=false", () => {
    const s = parseKeyResponse({ data: { label: "x", usage: 2 } });
    assert.deepEqual([s.ok, s.usage_daily, s.usage_weekly, s.usage_monthly, s.byok_total], [true, null, null, null, null]);
    for (const b of [{}, null, "x", 5, { data: {} }, { data: { usage: "abc" } }]) assert.equal(parseKeyResponse(b).ok, false);
  });
  it("chấp nhận số dạng chuỗi và dạng phẳng", () => {
    assert.equal(parseKeyResponse({ label: "a", usage: "3.5" }).usage_total, 3.5);
  });
});

describe("isOpenRouterBase", () => {
  it("chỉ so tên miền", () => {
    assert.equal(isOpenRouterBase("https://openrouter.ai/api/v1"), true);
    assert.equal(isOpenRouterBase("https://eu.openrouter.ai/api/v1"), true);
    assert.equal(isOpenRouterBase("https://notopenrouter.ai/api/v1"), false);
    assert.equal(isOpenRouterBase("https://api.openai.com/v1"), false);
    assert.equal(isOpenRouterBase(undefined), false);
    assert.equal(isOpenRouterBase("không phải url"), false);
  });
});

describe("reconcileWindow", () => {
  it("khớp 100 % ⇒ ok, coverage 100", () => {
    const r = reconcileWindow(P(1, T0, 10), P(2, T1, 11), 1);
    assert.equal(r.status, "ok");
    assert.equal(r.coverage_pct, 100);
    assert.equal(r.diff_usd, 0);
    assert.equal(r.unrecorded_estimate_usd, 0);
  });
  it("sổ thấp hơn >2 % và >$0.05 ⇒ under + ước tính chưa ghi", () => {
    const r = reconcileWindow(P(1, T0, 10), P(2, T1, 12), 1.5);
    assert.equal(r.status, "under");
    assert.equal(r.coverage_pct, 75);
    assert.equal(r.unrecorded_estimate_usd, 0.5);
    assert.equal(r.diff_usd, -0.5);
  });
  it("thấp hơn >2 % nhưng ≤ $0.05 ⇒ ok (sàn tuyệt đối)", () => {
    assert.equal(reconcileWindow(P(1, T0, 0), P(2, T1, 0.1), 0.06).status, "ok");
  });
  it("thấp hơn ≤2 % ⇒ ok dù số lớn", () => {
    assert.equal(reconcileWindow(P(1, T0, 0), P(2, T1, 1000), 985).status, "ok");
    assert.equal(reconcileWindow(P(1, T0, 0), P(2, T1, 1000), 970).status, "under");
  });
  it("sổ cao hơn >2 % ⇒ over", () => {
    assert.equal(reconcileWindow(P(1, T0, 0), P(2, T1, 1), 1.1).status, "over");
    assert.equal(reconcileWindow(P(1, T0, 0), P(2, T1, 1), 1.01).status, "ok");
  });
  it("nhà cung cấp 0 mà sổ có tiền ⇒ over, coverage null", () => {
    const r = reconcileWindow(P(1, T0, 5), P(2, T1, 5), 0.2);
    assert.equal(r.status, "over");
    assert.equal(r.coverage_pct, null);
  });
  it("cả hai 0 ⇒ ok", () => {
    assert.equal(reconcileWindow(P(1, T0, 5), P(2, T1, 5), 0).status, "ok");
  });
  it("cửa sổ <10 phút không bao giờ under/over", () => {
    const r = reconcileWindow(P(1, T0, 0), P(2, "2026-10-13T10:05:00.000Z", 3), 0);
    assert.equal(r.status, "ok");
    assert.match(r.note, /10 phút/);
    assert.equal(reconcileWindow(P(1, T0, 0), P(2, "2026-10-13T10:10:00.000Z", 3), 0).status, "under");
  });
  it("no_data: mốc hỏng, usage thiếu, đổi key, usage giảm, thời gian lùi", () => {
    assert.equal(reconcileWindow(P(1, T0, 1, "a", false), P(2, T1, 2), 1).status, "no_data");
    assert.equal(reconcileWindow(P(1, T0, 1), P(2, T1, null), 1).status, "no_data");
    const k = reconcileWindow(P(1, T0, 1, "a"), P(2, T1, 2, "b"), 1);
    assert.equal(k.status, "no_data");
    assert.match(k.note, /đổi key/);
    assert.equal(reconcileWindow(P(1, T0, 5), P(2, T1, 4), 1).status, "no_data");
    assert.equal(reconcileWindow(P(1, T1, 1), P(2, T0, 2), 1).status, "no_data");
    assert.equal(reconcileWindow(P(1, T0, 1), P(2, T1, 2), 1).provider_delta_usd, 1);
    assert.equal(reconcileWindow(P(1, T0, 5), P(2, T1, 4), 1).provider_delta_usd, null);
  });
  it("biên: đúng 2 % thì ok", () => {
    assert.equal(classify(100, 98, 3_600_000).status, "ok");
    assert.equal(classify(100, 97.9, 3_600_000).status, "under");
  });
});

describe("aggregate 24h", () => {
  const w = (end: string, prov: number | null, led: number, status: "ok" | "under" | "over" | "no_data") => ({ window_start: "x", window_end: end, provider_delta_usd: prov, ledger_cost_usd: led, status });
  it("cộng dồn, bỏ no_data, chỉ lấy window_end > since", () => {
    const a = aggregate([w("2026-10-12T00:00:00.000Z", 9, 0, "under"), w("2026-10-13T01:00:00.000Z", 1, 0.9, "ok"), w("2026-10-13T02:00:00.000Z", 1, 0.9, "ok"), w("2026-10-13T03:00:00.000Z", null, 5, "no_data")], "2026-10-12T12:00:00.000Z");
    assert.equal(a.windows, 2);
    assert.equal(a.no_data_windows, 1);
    assert.equal(a.provider_delta_usd, 2);
    assert.equal(a.ledger_cost_usd, 1.8);
    assert.equal(a.coverage_pct, 90);
    assert.equal(a.status, "under");
  });
  it("cửa sổ nhỏ đều ok nhưng tổng lệch thì tổng ra under", () => {
    const rows = Array.from({ length: 30 }, (_, i) => w(`2026-10-13T0${i % 10}:00:00.000Z`, 0.2, 0.15, "ok"));
    assert.equal(aggregate(rows, "2026-10-12T00:00:00.000Z").status, "under");
  });
  it("không có cửa sổ ⇒ no_data", () => {
    assert.equal(aggregate([], "x").status, "no_data");
  });
});

describe("shouldSnapshot", () => {
  it("lần đầu luôn chụp; chưa đủ chu kỳ thì không", () => {
    assert.equal(shouldSnapshot(new Date("2026-10-13T10:00:00Z"), null, 60), true);
    assert.equal(shouldSnapshot(new Date("2026-10-13T10:30:00Z"), "2026-10-13T10:00:00.000Z", 60), false);
    assert.equal(shouldSnapshot(new Date("2026-10-13T11:00:00Z"), "2026-10-13T10:00:00.000Z", 60), true);
  });
  it("quanh 00:00 UTC: chụp một mốc dù mốc trước mới 10 phút", () => {
    assert.equal(shouldSnapshot(new Date("2026-10-13T00:03:00Z"), "2026-10-12T23:55:00.000Z", 60), true);
    assert.equal(shouldSnapshot(new Date("2026-10-13T00:08:00Z"), "2026-10-13T00:03:00.000Z", 60), false);
    assert.equal(shouldSnapshot(new Date("2026-10-13T00:20:00Z"), "2026-10-12T23:55:00.000Z", 60), false);
  });
  it("chu kỳ không thấp hơn 5 phút", () => {
    assert.equal(shouldSnapshot(new Date("2026-10-13T10:03:00Z"), "2026-10-13T10:00:00.000Z", 1), false);
  });
});

describe("cài đặt", () => {
  it("isEnabled: auto theo OpenRouter, on/off ép", () => {
    assert.equal(isEnabled(undefined, true), true);
    assert.equal(isEnabled("auto", false), false);
    assert.equal(isEnabled("off", true), false);
    assert.equal(isEnabled("on", false), true);
  });
  it("parseIntervalMin", () => {
    assert.equal(parseIntervalMin(undefined), 60);
    assert.equal(parseIntervalMin("2"), 60);
    assert.equal(parseIntervalMin("15"), 15);
    assert.equal(parseIntervalMin("999999"), 1440);
  });
});

// [2026-10-13 09:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B58 — khoá dùng chung: không bao giờ `under`, vẫn lưu số, `over` giữ nguyên
describe("shared_key (S107-B58)", () => {
  it("parseSharedKey: mặc định off; on/1/true bật", () => {
    assert.equal(parseSharedKey(undefined), false);
    assert.equal(parseSharedKey("off"), false);
    assert.equal(parseSharedKey("garbage"), false);
    assert.equal(parseSharedKey("on"), true);
    assert.equal(parseSharedKey(" TRUE "), true);
  });
  it("sổ thấp hơn nhà cung cấp: tắt ⇒ under; bật ⇒ shared (không under)", () => {
    assert.equal(classify(10, 1, 3_600_000).status, "under");
    const s = classify(10, 1, 3_600_000, true);
    assert.equal(s.status, "shared");
    assert.equal(s.note, SHARED_KEY_NOTE);
  });
  it("bật + khớp hoặc cửa sổ ngắn ⇒ shared; bật + sổ DƯ ⇒ vẫn over", () => {
    assert.equal(classify(10, 10, 3_600_000, true).status, "shared");
    assert.equal(classify(10, 1, 60_000, true).status, "shared");
    assert.equal(classify(1, 10, 3_600_000, true).status, "over");
  });
  it("reconcileWindow bật: vẫn lưu Δ / sổ / lệch / độ phủ; no_data không bị che", () => {
    const r = reconcileWindow(P(1, T0, 10), P(2, T1, 20), 2, true);
    assert.equal(r.status, "shared");
    assert.equal(r.provider_delta_usd, 10);
    assert.equal(r.ledger_cost_usd, 2);
    assert.equal(r.diff_usd, -8);
    assert.equal(r.coverage_pct, 20);
    assert.equal(r.unrecorded_estimate_usd, 8);
    assert.equal(reconcileWindow(P(1, T0, 10, "a"), P(2, T1, 20, "b"), 2, true).status, "no_data");
  });
  it("aggregate 24 giờ bật ⇒ shared, tắt ⇒ under", () => {
    const rows = [{ window_start: T0, window_end: T1, provider_delta_usd: 10, ledger_cost_usd: 1, status: "under" as const }];
    assert.equal(aggregate(rows, "2026-10-13T00:00:00.000Z").status, "under");
    assert.equal(aggregate(rows, "2026-10-13T00:00:00.000Z", true).status, "shared");
  });
});
