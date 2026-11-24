/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 05:30 PM Johnny Chu - Chu Hoàng Anh] R-AF-12 — bản nháp theo tham chiếu: bài dài không đi qua JSON công cụ
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { DraftCollector, DRAFT_REF } from "./scenario-draft.js";
import { bizcityApplyDraft, bizcityScenarioMaterialGap } from "./scenario-materials.js";

const WEB = {
  slug: "web_post",
  name: "Đăng bài lên website",
  one_line: "",
  roles: ["owner"],
  audience: "owner_agent",
  effects: ["publish_shop"],
  inputs: [
    { name: "title", required: true, label: "Tiêu đề", type: "text", source: "cell_tool:compose" },
    { name: "content", required: true, label: "Bài viết", type: "long_text", source: "cell_tool:compose", min_words: 900 },
  ],
} as unknown as AutomationScenarioItem;

const article = (words: number) => "rau xanh ".repeat(Math.ceil(words / 2)).trim();

function feed(c: DraftCollector, text: string): void {
  c.onChunk({ type: "text-delta", text });
}

describe("DraftCollector", () => {
  it("chữ dài viết ngay trước lời gọi công cụ ⇒ thành bản nháp", () => {
    const c = new DraftCollector();
    feed(c, article(1000));
    assert.equal(c.draft, "", "chưa có lời gọi công cụ thì chưa chốt");
    c.onChunk({ type: "tool-input-start" });
    assert.ok(c.draft.length > 0);
  });
  it("lời dẫn ngắn không thành bản nháp và không đè bản nháp cũ", () => {
    const c = new DraftCollector();
    feed(c, article(1000));
    c.onChunk({ type: "tool-input-start" });
    const first = c.draft;
    feed(c, "Mình gọi lại nhé.");
    c.onChunk({ type: "tool-input-start" });
    assert.equal(c.draft, first);
  });
  it("chunk đứt đoạn (delta) vẫn được nối", () => {
    const c = new DraftCollector();
    for (let i = 0; i < 100; i++) c.onChunk({ type: "text-delta", delta: article(10) + " " });
    c.onChunk({ type: "tool-call" });
    assert.ok(c.draft.length > 0);
  });
});

describe("bizcityApplyDraft", () => {
  const DRAFT = article(1000);
  it('input.content = "@draft" ⇒ điền bài, qua được cổng min_words', () => {
    const out = bizcityApplyDraft([WEB], { scenario: "web_post", input: { title: "T", content: DRAFT_REF } }, DRAFT);
    assert.equal((out.input as Record<string, string>).content, DRAFT);
    assert.equal(bizcityScenarioMaterialGap([WEB], out), null);
  });
  it("input quá ngắn mà đã có bản nháp đủ từ ⇒ thay bằng bản nháp", () => {
    const out = bizcityApplyDraft([WEB], { scenario: "web_post", input: { title: "T", content: article(101) } }, DRAFT);
    assert.equal((out.input as Record<string, string>).content, DRAFT);
  });
  it("không có bản nháp ⇒ giữ nguyên, cổng vẫn chặn và dặn dùng @draft", () => {
    const args = { scenario: "web_post", input: { title: "T", content: DRAFT_REF } };
    assert.equal(bizcityApplyDraft([WEB], args, undefined), args);
    const g = bizcityScenarioMaterialGap([WEB], args);
    assert.ok(g);
    assert.match(g.lines[0], /@draft/);
  });
  it("bản nháp ngắn hơn min_words ⇒ không điền", () => {
    const args = { scenario: "web_post", input: { title: "T", content: DRAFT_REF } };
    assert.equal(bizcityApplyDraft([WEB], args, article(400)), args);
  });
  it("input đã đủ bài ⇒ không đụng tới", () => {
    const own = article(950);
    const args = { scenario: "web_post", input: { title: "T", content: own } };
    assert.equal(bizcityApplyDraft([WEB], args, DRAFT), args);
  });
});
