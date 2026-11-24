import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { webSearchBadgeLabel } from "./web-search-badge";

// [2026-10-13 09:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — badge web_search liệt kê mọi nhà cung cấp đã cấu hình
const none = { provider: "duckduckgo", hasTavilyApiKey: false, hasExaApiKey: false, hasLinkupApiKey: false, hasBraveApiKey: false };
describe("webSearchBadgeLabel", () => {
  it("không khoá nào -> DuckDuckGo (miễn phí)", () => assert.equal(webSearchBadgeLabel(none), "DuckDuckGo (miễn phí)"));
  it("Tavily được liệt kê", () => assert.equal(webSearchBadgeLabel({ ...none, hasTavilyApiKey: true }), "Tavily + DuckDuckGo"));
  it("đủ cả bốn", () =>
    assert.equal(webSearchBadgeLabel({ provider: "brave", hasTavilyApiKey: true, hasExaApiKey: true, hasLinkupApiKey: true, hasBraveApiKey: true }), "Tavily + Exa + Linkup + Brave + DuckDuckGo"));
  it("Brave có khoá nhưng chưa chọn provider -> không liệt kê", () => assert.equal(webSearchBadgeLabel({ ...none, hasBraveApiKey: true }), "DuckDuckGo (miễn phí)"));
});
