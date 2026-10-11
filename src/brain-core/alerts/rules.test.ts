import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ruleAccountDisconnected,
  ruleProviderDegraded,
  ruleToolDeniedByPlan,
  ruleToolErrorRateHigh,
  ruleToolQuotaReached,
} from "./rules.js";

describe("ruleToolQuotaReached", () => {
  it("hitToday=false -> không bật", () => {
    assert.equal(ruleToolQuotaReached({ tool: "create_image", hitToday: false }), null);
  });
  it("hitToday=true -> bật warning, scope.tool đúng", () => {
    const a = ruleToolQuotaReached({ tool: "create_image", hitToday: true });
    assert.equal(a?.code, "zh_tool_quota_reached");
    assert.equal(a?.severity, "warning");
    assert.equal(a?.scope.tool, "create_image");
  });
});

describe("ruleToolDeniedByPlan", () => {
  it("dưới 3 lần -> không bật", () => {
    assert.equal(ruleToolDeniedByPlan({ tool: "create_video", deniedCountToday: 2 }), null);
  });
  it("đúng ngưỡng 3 lần -> bật info", () => {
    const a = ruleToolDeniedByPlan({ tool: "create_video", deniedCountToday: 3 });
    assert.equal(a?.code, "zh_tool_denied_by_plan");
    assert.equal(a?.severity, "info");
  });
});

describe("ruleAccountDisconnected", () => {
  it("không mất kết nối (downSinceMs null) -> không bật", () => {
    assert.equal(ruleAccountDisconnected({ accountId: "100124", downSinceMs: null, nowMs: Date.now() }), null);
  });
  it("mất kết nối 1 phút (dưới ngưỡng 2 phút) -> không bật", () => {
    const now = Date.now();
    assert.equal(ruleAccountDisconnected({ accountId: "100124", downSinceMs: now - 60_000, nowMs: now }), null);
  });
  it("mất kết nối 5 phút -> warning", () => {
    const now = Date.now();
    const a = ruleAccountDisconnected({ accountId: "100124", downSinceMs: now - 5 * 60_000, nowMs: now });
    assert.equal(a?.severity, "warning");
  });
  it("mất kết nối 11 phút -> critical, scope.account_id đúng số bị rớt (khớp fixture s85/alerts.json)", () => {
    const now = Date.now();
    const a = ruleAccountDisconnected({ accountId: "100124", downSinceMs: now - 11 * 60_000, nowMs: now });
    assert.equal(a?.code, "zh_account_disconnected");
    assert.equal(a?.severity, "critical");
    assert.equal(a?.scope.account_id, "100124");
  });
});

describe("ruleToolErrorRateHigh", () => {
  it("dưới 10 lời gọi -> không bật dù lỗi 100%", () => {
    assert.equal(ruleToolErrorRateHigh({ tool: "web_search", calls: 5, errors: 5 }), null);
  });
  it("đủ 10 lời gọi nhưng lỗi < 20% -> không bật", () => {
    assert.equal(ruleToolErrorRateHigh({ tool: "web_search", calls: 10, errors: 1 }), null);
  });
  it("đủ 10 lời gọi và lỗi >= 20% -> bật warning", () => {
    const a = ruleToolErrorRateHigh({ tool: "web_search", calls: 10, errors: 2 });
    assert.equal(a?.code, "zh_tool_error_rate_high");
    assert.equal(a?.severity, "warning");
  });
});

describe("ruleProviderDegraded", () => {
  it("chưa cấu hình -> không bật dù reachable=false", () => {
    assert.equal(ruleProviderDegraded({ tool: "create_image", configured: false, reachable: false }), null);
  });
  it("đã cấu hình và reachable=true -> không bật", () => {
    assert.equal(ruleProviderDegraded({ tool: "create_image", configured: true, reachable: true }), null);
  });
  it("đã cấu hình và reachable=false -> bật warning", () => {
    const a = ruleProviderDegraded({ tool: "create_image", configured: true, reachable: false });
    assert.equal(a?.code, "zh_provider_degraded");
    assert.equal(a?.severity, "warning");
  });
});

describe("message/hint - không chứa tên nhà cung cấp nội bộ", () => {
  it("mọi câu chỉ dùng tên việc cho tenant, không lộ tên hãng", () => {
    const drafts = [
      ruleToolQuotaReached({ tool: "create_image", hitToday: true }),
      ruleToolDeniedByPlan({ tool: "create_video", deniedCountToday: 3 }),
      ruleToolErrorRateHigh({ tool: "web_search", calls: 10, errors: 5 }),
      ruleProviderDegraded({ tool: "create_music", configured: true, reachable: false }),
    ];
    for (const d of drafts) {
      const text = `${d?.message} ${d?.hint}`.toLowerCase();
      for (const hang of ["openrouter", "tavily", "apify"]) assert.ok(!text.includes(hang), `lộ tên hãng: ${hang}`);
    }
  });
});
