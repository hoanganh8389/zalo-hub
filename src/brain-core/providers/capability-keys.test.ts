import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { capabilityOfTool, SEARCH_FREE_TOOLS } from "./capability-keys.js";

describe("capability-keys (Z1)", () => {
  it("6 tool search miễn phí gộp về search_free", () => {
    for (const t of SEARCH_FREE_TOOLS) assert.equal(capabilityOfTool(t), "search_free", t);
    assert.equal(SEARCH_FREE_TOOLS.length, 6);
  });

  it("tool media/search một-một với capability cùng tên", () => {
    for (const t of ["read_image", "create_voice", "create_image", "create_music", "create_video", "web_search", "scrape_social_data"]) {
      assert.equal(capabilityOfTool(t), t);
    }
  });

  it('"stt" không phải TOOL trong tool-registry (chạy trước lượt, không phải model tự gọi) nhưng VẪN có khoá capability riêng - Z2 tra bằng đúng tên "stt"', () => {
    assert.equal(capabilityOfTool("stt"), "stt");
  });

  it("tool không nằm trong C85-1 (vd web_fetch, schedule_task) ⇒ null, không bị chặn theo gói", () => {
    assert.equal(capabilityOfTool("web_fetch"), null);
    assert.equal(capabilityOfTool("schedule_task"), null);
  });
});
