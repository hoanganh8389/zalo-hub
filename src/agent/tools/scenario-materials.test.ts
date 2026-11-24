/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 12:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-PKG — cell gom đủ nguyên liệu (theo source) + prompt ổn định giữa xem trước và xác nhận
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { bizcityScenarioMaterialGap, bizcityScenarioMaterialText, bizcityScenarioPrompt } from "./scenario-materials.js";

const item = (inputs: AutomationScenarioItem["inputs"]): AutomationScenarioItem =>
  ({ slug: "fb_post", name: "Đăng Facebook", one_line: "", inputs, roles: ["owner"], audience: "owner_agent", effects: ["publish_shop"] }) as unknown as AutomationScenarioItem;

const FB = item([
  { name: "content", required: true, label: "Nội dung bài", type: "long_text", source: "cell_tool:compose" },
  { name: "image_url", required: true, label: "Ảnh", type: "image", source: "cell_tool:create_image" },
  { name: "title", required: true, label: "Tiêu đề", type: "text", source: "ask_user", ask: "Tiêu đề bài là gì?" },
  { name: "category", required: true, label: "Chuyên mục", type: "text", source: "site_default" },
]);

describe("bizcityScenarioMaterialGap — min_words", () => {
  // [2026-10-09 05:15 PM Johnny Chu - Chu Hoàng Anh] cell tự chặn bài quá ngắn TRƯỚC khi gọi site (ca 15:38: 42 từ bị site từ chối, cell bỏ cuộc)
  const WEB = item([{ name: "content", required: true, label: "Bài viết HOÀN CHỈNH", type: "long_text", source: "cell_tool:compose", min_words: 900 }]);
  it("ngắn hơn min_words ⇒ dặn viết đủ, chưa gọi site", () => {
    const g = bizcityScenarioMaterialGap([WEB], { scenario: "fb_post", input: { content: "Bài viết về dinh dưỡng cho người bệnh gout, ưu tiên rau xanh." } });
    assert.ok(g);
    assert.match(g.lines[0], /mới có \d+ từ/);
    assert.match(g.lines[0], /900 từ/);
  });
  it("đủ số từ ⇒ không chặn", () => {
    assert.equal(bizcityScenarioMaterialGap([WEB], { scenario: "fb_post", input: { content: "rau xanh ".repeat(500) } }), null);
  });
});

describe("bizcityScenarioMaterialGap", () => {
  it("thiếu nguyên liệu ⇒ dặn theo nguồn: tự viết, tự tạo ảnh + link, hỏi người dùng; site_default bỏ qua", () => {
    const g = bizcityScenarioMaterialGap([FB], { scenario: "7:fb_post", input: {} });
    assert.ok(g);
    assert.equal(g.lines.length, 3);
    assert.match(g.lines[0], /tự viết/);
    assert.match(g.lines[1], /tạo ảnh.*LINK/);
    assert.match(g.lines[2], /Tiêu đề bài là gì\?/);
    assert.match(bizcityScenarioMaterialText(g), /^scenario_materials_missing: .*CHƯA gửi/);
  });

  it("ảnh là mô tả chứ không phải link ⇒ sai dạng", () => {
    const g = bizcityScenarioMaterialGap([FB], { scenario: "fb_post", input: { content: "x", image_url: "ảnh con mèo", title: "t" } });
    assert.ok(g);
    assert.equal(g.lines.length, 1);
    assert.match(g.lines[0], /LINK http\/https của ảnh/);
  });

  it("đủ + đúng dạng ⇒ null; không thấy kịch bản trong gói ⇒ null (site gác)", () => {
    assert.equal(bizcityScenarioMaterialGap([FB], { scenario: "fb_post", input: { content: "x", image_url: "https://a.vn/1.jpg", title: "t" } }), null);
    assert.equal(bizcityScenarioMaterialGap([FB], { scenario: "khac", input: {} }), null);
    assert.equal(bizcityScenarioMaterialGap(undefined, { scenario: "fb_post" }), null);
  });
});

describe("bizcityScenarioPrompt", () => {
  // [2026-10-09 03:30 PM Johnny Chu - Chu Hoàng Anh] ca thật tranghana.vn 15:06: model tự viết prompt "Viết và chuẩn bị bản xem trước … chỉ đăng sau khi
  // người dùng xác nhận rõ ràng" ⇒ site lấy làm {{trigger.text}} ⇒ thành TIÊU ĐỀ bài + mô tả ẢNH. prompt = câu NGƯỜI DÙNG nhắn, model không ghi đè.
  it("có câu người dùng ⇒ prompt là câu đó, bỏ prompt model tự viết", () => {
    const out = bizcityScenarioPrompt({ prompt: "Viết và chuẩn bị bản xem trước bài blog… chỉ đăng sau khi người dùng xác nhận" }, "đăng web chủ đề dinh dưỡng cho người tiểu đường", undefined);
    assert.equal(out.prompt, "đăng web chủ đề dinh dưỡng cho người tiểu đường");
  });
  it("không có câu người dùng (việc theo lịch) ⇒ giữ prompt model (cắt 2000)", () => {
    assert.equal(bizcityScenarioPrompt({ prompt: " a " }, "", undefined).prompt, "a");
    assert.equal(String(bizcityScenarioPrompt({ prompt: "x".repeat(2100) }, "", undefined).prompt).length, 2000);
  });
  it("xác nhận ⇒ prompt của bản xem trước (đã lưu), không phải câu 'ok'", () => {
    assert.equal(bizcityScenarioPrompt({ prompt: "đăng web tiểu đường", confirm_token: "t1" }, "ok", "đăng web tiểu đường").prompt, "đăng web tiểu đường");
  });
  it("xem trước ⇒ câu người dùng vừa nhắn; xác nhận ⇒ prompt của bản xem trước (không phải câu 'đồng ý')", () => {
    assert.equal(bizcityScenarioPrompt({ scenario: "fb_post" }, "đăng bài khai trương", undefined).prompt, "đăng bài khai trương");
    assert.equal(bizcityScenarioPrompt({ scenario: "fb_post", confirm_token: "t1" }, "đồng ý", "đăng bài khai trương").prompt, "đăng bài khai trương");
    assert.equal("prompt" in bizcityScenarioPrompt({ scenario: "fb_post", confirm_token: "t1" }, "đồng ý", undefined), false);
  });
});

// [2026-10-08 12:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-PKG — "cần:" kèm nguồn, giống hệt PHP test_hint_lists_each_material_with_its_source_and_skips_site_default
describe("bizcityScenarioHintBlock — nguồn nguyên liệu", () => {
  it("liệt kê kèm cách có, bỏ site_default", async () => {
    const { bizcityScenarioHintBlock } = await import("./scenario-match.js");
    const it2 = item([
      { name: "content", required: true, source: "cell_tool:compose" },
      { name: "image_url", required: true, source: "cell_tool:create_image" },
      { name: "title", required: true, source: "ask_user" },
      { name: "category", required: true, source: "site_default" },
      { name: "tone", required: true },
    ]);
    (it2 as { status?: string }).status = "usable";
    (it2 as { effects: string[] }).effects = [];
    const hint = bizcityScenarioHintBlock([{ item: it2, strength: "keyword" } as never], [it2]);
    assert.ok(hint.includes("— cần: content (tự viết), image_url (tự tạo ảnh, gửi link), title (hỏi người dùng), tone"), hint);
    assert.ok(!hint.includes("category"));
  });
});
