// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — nhận diện kịch bản tại cell (dấu, vai, trần 3, ưu tiên từ khoá)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AutomationScenarioItem } from "../../brain-core/packs/pack-items.js";
import { bizcityBuiltinCoversRoute, bizcityScenarioHintForTurn } from "../mid-turn-injection.js";
import { bizcityMatchScenarios, bizcityNormalizeTerm, bizcityScenarioHintBlock, bizcityScenarioNeedsReadBack, bizcityScenarioPackUsable } from "./scenario-match.js";

const sc = (slug: string, o: Partial<AutomationScenarioItem> = {}): AutomationScenarioItem => ({
  slug,
  name: o.name ?? slug,
  one_line: o.one_line ?? "",
  keywords: o.keywords ?? [],
  inputs: o.inputs ?? [],
  roles: o.roles ?? ["owner"],
  audience: o.audience ?? "owner_agent",
  effects: o.effects ?? ["read"],
  reply: o.reply ?? "verbatim",
  eta_seconds: o.eta_seconds ?? 30,
});

const FB = sc("fb_post", {
  name: "Đăng bài lên Facebook",
  one_line: "Đăng một bài lên Fanpage đã chọn của cửa hàng.",
  keywords: ["dang facebook", "dang bai len page", "dang fanpage", "post facebook"],
  inputs: [{ name: "content", required: true }, { name: "image_url", required: false }],
  effects: ["generate", "publish_shop"],
});

describe("bizcityNormalizeTerm", () => {
  it("bỏ dấu tiếng Việt (kể cả đ/Đ), chữ thường, gộp khoảng trắng", () => {
    assert.equal(bizcityNormalizeTerm("  Đăng   BÀI lên   Fanpage "), "dang bai len fanpage");
    assert.equal(bizcityNormalizeTerm("Đơn hàng mới ĐÃ đặt"), "don hang moi da dat");
    assert.equal(bizcityNormalizeTerm("Thời tiết Hà Nội ngày mai"), "thoi tiet ha noi ngay mai");
  });
});

describe("bizcityMatchScenarios", () => {
  it("khớp được câu CÓ dấu với từ khoá không dấu của site", () => {
    const m = bizcityMatchScenarios("Đăng bài lên page giúp mình về khuyến mãi tháng 10", [FB], "owner");
    assert.equal(m.length, 1);
    assert.equal(m[0]!.item.slug, "fb_post");
    assert.ok(m[0]!.keywordHits >= 1);
  });

  it("lọc theo vai: staff không thấy kịch bản chỉ dành cho owner; vai không có trong roles ⇒ rỗng", () => {
    assert.equal(bizcityMatchScenarios("đăng facebook", [FB], "staff").length, 0);
    assert.equal(bizcityMatchScenarios("đăng facebook", [FB], "customer").length, 0);
    const both = sc("fb2", { keywords: ["dang facebook"], roles: ["owner", "staff"] });
    assert.deepEqual(bizcityMatchScenarios("đăng facebook", [FB, both], "staff").map((x) => x.item.slug), ["fb2"]);
  });

  it("tối đa 3 (mặc định) và tôn trọng max", () => {
    const many = ["a1", "a2", "a3", "a4", "a5"].map((s) => sc(s, { keywords: ["bao cao"] }));
    assert.equal(bizcityMatchScenarios("làm báo cáo", many, "owner").length, 3);
    assert.equal(bizcityMatchScenarios("làm báo cáo", many, "owner", 2).length, 2);
    assert.deepEqual(bizcityMatchScenarios("làm báo cáo", many, "owner").map((x) => x.item.slug), ["a1", "a2", "a3"], "cùng điểm ⇒ giữ thứ tự gói");
  });

  // [2026-10-07 11:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B2 — Q94-6: chỉ trúng mô tả không còn vào danh sách; trúng 1 từ tên cũng không
  it("từ khoá > tên; chỉ trúng mô tả ⇒ bỏ (Q94-6)", () => {
    const byOneLine = sc("by_line", { name: "Kịch bản A", one_line: "Tổng hợp doanh thu tuần gửi chủ shop" });
    const byName = sc("by_name", { name: "Doanh thu tuần" });
    const byKw = sc("by_kw", { name: "Kịch bản C", keywords: ["doanh thu tuan"] });
    const m = bizcityMatchScenarios("cho mình doanh thu tuần này, tổng hợp gửi shop", [byOneLine, byName, byKw], "owner");
    assert.deepEqual(m.map((x) => x.item.slug), ["by_kw", "by_name"]);
    assert.deepEqual(m.map((x) => x.strength), ["keyword", "name"]);
  });

  it("chỉ khớp cả từ, không nửa từ; trúng MỘT từ của tên («đăng») ⇒ không tính (sự cố 2026-10-07)", () => {
    assert.equal(bizcityMatchScenarios("dangky khoá học", [sc("x", { keywords: ["dang"] })], "owner").length, 0);
    assert.equal(bizcityMatchScenarios("doanh thu", [sc("y", { name: "Kịch bản Y", one_line: "Tổng hợp doanh số" })], "owner").length, 0);
    assert.equal(bizcityMatchScenarios("đăng web chủ đề về dinh dưỡng", [FB], "owner").length, 0, "chỉ chữ «đăng» trùng tên Facebook ⇒ không gợi ý");
    assert.equal(bizcityMatchScenarios("", [FB], "owner").length, 0);
  });
});

describe("bizcityScenarioHintBlock / bizcityScenarioHintForTurn", () => {
  it("khối gợi ý có tên, slug, tham số bắt buộc (không có tham số tuỳ chọn) và nhắc builtin trước", () => {
    const h = bizcityScenarioHintBlock(bizcityMatchScenarios("đăng facebook", [FB], "owner"));
    assert.ok(h.includes("«Đăng bài lên Facebook» (`fb_post`)"));
    assert.ok(h.includes("cần: content"));
    assert.ok(!h.includes("image_url"));
    assert.match(h, /CHỈ dùng khi công cụ sẵn có không làm trọn/);
    assert.match(h, /đọc lại và hỏi xác nhận/);
    assert.equal(bizcityScenarioHintBlock([]), "");
  });

  // [2026-10-09 05:15 PM Johnny Chu - Chu Hoàng Anh] ca thật tranghana.vn 15:38: khối gợi ý chỉ có "content (trợ lý tự viết)" ⇒ cell gửi 42 từ mô tả,
  // không biết kịch bản cần BÀI HOÀN CHỈNH 1000–1200 từ. Khối gợi ý phải mang one_line + nhãn + số từ tối thiểu.
  it("mang one_line, nhãn và số từ tối thiểu của từng nguyên liệu", () => {
    const WEB = sc("web_post", {
      name: "Đăng bài lên website",
      one_line: "Trợ lý tự viết TOÀN BỘ bài 1000–1200 từ; website vẽ ảnh và đăng.",
      keywords: ["dang web"],
      inputs: [
        { name: "content", required: true, label: "Bài viết HOÀN CHỈNH 1000–1200 từ, Markdown có ##", type: "long_text", source: "cell_tool:compose", min_words: 900 },
        { name: "image_prompt", required: true, label: "Mô tả ảnh đại diện (tiếng Anh, đúng chủ đề)", type: "text", source: "cell_tool:compose" },
      ],
      effects: ["publish_shop"],
    });
    const h = bizcityScenarioHintBlock(bizcityMatchScenarios("đăng web về gout", [WEB], "owner"));
    assert.ok(h.includes("Trợ lý tự viết TOÀN BỘ bài 1000–1200 từ"), h);
    assert.ok(h.includes("«Bài viết HOÀN CHỈNH 1000–1200 từ, Markdown có ##»"), h);
    assert.ok(h.includes("≥ 900 từ"), h);
    assert.ok(h.includes("image_prompt"), h);
  });

  it("gói rỗng / bị cắt / chạm trần 60 ⇒ không gợi ý (R1)", () => {
    assert.equal(bizcityScenarioHintForTurn({ text: "đăng facebook", items: [], role: "owner" }), "");
    assert.equal(bizcityScenarioHintForTurn({ text: "đăng facebook", items: undefined, role: "owner" }), "");
    assert.equal(bizcityScenarioHintForTurn({ text: "đăng facebook", items: [FB], truncated: true, role: "owner" }), "");
    const sixty = [FB, ...Array.from({ length: 59 }, (_, i) => sc(`s${i}`))];
    assert.equal(bizcityScenarioPackUsable(sixty), false);
    assert.equal(bizcityScenarioHintForTurn({ text: "đăng facebook", items: sixty, role: "owner" }), "");
    assert.notEqual(bizcityScenarioHintForTurn({ text: "đăng facebook", items: [FB], role: "owner" }), "");
  });

  it("route tự tin nói builtin làm trọn (không action) ⇒ không gợi ý; action / không route ⇒ gợi ý", () => {
    assert.equal(bizcityBuiltinCoversRoute({ needs: ["web"], action: false }), true);
    assert.equal(bizcityBuiltinCoversRoute({ needs: ["chat"], action: false }), true);
    assert.equal(bizcityBuiltinCoversRoute({ needs: ["web"], action: true }), false);
    assert.equal(bizcityBuiltinCoversRoute({ needs: ["action"], action: false }), false);
    assert.equal(bizcityBuiltinCoversRoute(undefined), false);
    assert.equal(bizcityScenarioHintForTurn({ text: "đăng facebook", items: [FB], role: "owner", route: { needs: ["media"], action: false } }), "");
    assert.notEqual(bizcityScenarioHintForTurn({ text: "đăng facebook", items: [FB], role: "owner", route: { needs: ["media"], action: true } }), "");
  });
});

// [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-6 — mức xác nhận theo effects
describe("bizcityScenarioNeedsReadBack (S92-BC-6)", () => {
  it("publish_shop / order / booking / message_other ⇒ luôn đọc lại; chỉ read/generate/crm_note ⇒ không; rỗng/lạ ⇒ đọc lại", () => {
    for (const e of ["publish_shop", "order", "booking", "message_other"]) assert.equal(bizcityScenarioNeedsReadBack(["read", e]), true, e);
    assert.equal(bizcityScenarioNeedsReadBack(["read", "generate", "crm_note"]), false);
    assert.equal(bizcityScenarioNeedsReadBack(["read"]), false);
    assert.equal(bizcityScenarioNeedsReadBack([]), true);
    assert.equal(bizcityScenarioNeedsReadBack(undefined), true);
    assert.equal(bizcityScenarioNeedsReadBack(["delete_everything"]), true);
  });
});

// [2026-10-06 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-8 — a pack the site cut (version `-t`) is never used for hints.
it("bizcityPackTruncated reads the site's `-t` version mark", async () => {
  const { bizcityPackTruncated, bizcityScenarioPackUsable } = await import("./scenario-match.js");
  assert.equal(bizcityPackTruncated("v-1a2b3c4d-t"), true);
  assert.equal(bizcityPackTruncated("v-1a2b3c4d"), false);
  assert.equal(bizcityPackTruncated(undefined), false);
  const one = [{ slug: "a_b", name: "A", one_line: "", keywords: [], inputs: [], roles: ["owner"], audience: "owner_agent", effects: [], reply: "verbatim", eta_seconds: 30 }];
  assert.equal(bizcityScenarioPackUsable(one as never, bizcityPackTruncated("v-1-t")), false);
  assert.equal(bizcityScenarioPackUsable(one as never, bizcityPackTruncated("v-1")), true);
});
