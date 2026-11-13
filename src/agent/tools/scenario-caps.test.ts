/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { bizcityHasCaps, bizcityScenariosForCaps } from "./scenario-caps.js";

const item = (slug: string, required_caps?: string[]): AutomationScenarioItem =>
  ({ slug, name: slug, one_line: "", keywords: [], inputs: [], roles: ["owner", "staff"], audience: "owner_agent", effects: [], reply: "verbatim", eta_seconds: 10, ...(required_caps ? { required_caps } : {}) }) as AutomationScenarioItem;

const ITEMS = [item("fb_post", ["publish_posts"]), item("web_post", ["edit_posts", "upload_files"]), item("weekly_report")];

describe("bizcityScenariosForCaps (S97-L1)", () => {
  it("author (edit_posts, upload_files) thấy web_post + báo cáo, không thấy fb_post", () => {
    assert.deepEqual(bizcityScenariosForCaps(ITEMS, ["edit_posts", "upload_files"]).map((i) => i.slug), ["web_post", "weekly_report"]);
  });
  it("editor đủ cap thấy cả ba", () => {
    assert.equal(bizcityScenariosForCaps(ITEMS, ["edit_posts", "publish_posts", "upload_files"]).length, 3);
  });
  it("caps [] ⇒ chỉ kịch bản không cần quyền", () => {
    assert.deepEqual(bizcityScenariosForCaps(ITEMS, []).map((i) => i.slug), ["weekly_report"]);
  });
  it("bundle cũ (caps undefined) ⇒ không lọc", () => {
    assert.equal(bizcityScenariosForCaps(ITEMS, undefined).length, 3);
    assert.equal(bizcityHasCaps(["publish_posts"], undefined), true);
  });
  it("thiếu một trong nhiều cap ⇒ ẩn", () => {
    assert.equal(bizcityHasCaps(["edit_posts", "upload_files"], ["edit_posts"]), false);
  });
});
