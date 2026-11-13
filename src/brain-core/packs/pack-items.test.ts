// Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
// [2026-10-06 09:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-5 — làm sạch gói `automation` (trần, khoá lạ, khoá cấm, effects đóng)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AUTOMATION_PACK_MAX_ITEMS, cleanPackItems, type AutomationScenarioItem } from "./pack-items.js";
import { BASE_AUDIENCE_PACK_KINDS, isPackKind, PACK_KIND_MODE, PERSONAL_PACK_KINDS } from "./store.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.resolve(here, "../../../contracts/fixtures/automation/scenario.pack.json"), "utf8")) as {
  pack: { kind: string; mode: string; items: unknown[] };
  forbidden_in_item: string[];
};

describe("gói automation (S92-BC-5)", () => {
  it("kind automation: mode automation, KHÔNG personal, KHÔNG base audience", () => {
    assert.ok(isPackKind("automation"));
    assert.equal(PACK_KIND_MODE.automation, "automation");
    assert.ok(!PERSONAL_PACK_KINDS.includes("automation"));
    assert.ok(!BASE_AUDIENCE_PACK_KINDS.includes("automation"));
    assert.equal(fixture.pack.kind, "automation");
    assert.equal(fixture.pack.mode, PACK_KIND_MODE.automation);
  });

  it("fixture scenario.pack.json: cleaner của cell giữ nguyên từng item (đúng hình dạng cell lưu)", () => {
    assert.deepEqual(cleanPackItems("automation", fixture.pack.items), fixture.pack.items);
    for (const it of fixture.pack.items as AutomationScenarioItem[]) {
      assert.ok(["owner_agent", "guest"].includes(it.audience));
      assert.ok(Array.isArray(it.effects) && it.effects.length > 0);
    }
  });

  it("bỏ khoá lạ và MỌI khoá cấm (graph, prompt, trigger_config, standing_auth, workflow_id, fix_url…)", () => {
    const dirty = { ...(fixture.pack.items[0] as object), extra: 1, ...Object.fromEntries(fixture.forbidden_in_item.map((k) => [k, "x"])) };
    const [row] = cleanPackItems("automation", [dirty]) as Record<string, unknown>[];
    assert.ok(row);
    for (const k of [...fixture.forbidden_in_item, "extra"]) assert.ok(!(k in row), k);
    assert.deepEqual(Object.keys(row).sort(), ["audience", "effects", "eta_seconds", "inputs", "keywords", "name", "one_line", "reply", "roles", "slug"]);
  });

  it("trần: ≤ 12 từ khoá × ≤ 40 ký tự, ≤ 8 tham số, one_line ≤ 160, effects chỉ trong danh sách đóng, ≤ 60 kịch bản", () => {
    const [row] = cleanPackItems("automation", [
      {
        slug: "big",
        name: "Kịch bản lớn",
        one_line: "x".repeat(400),
        keywords: Array.from({ length: 20 }, (_, i) => `tu khoa ${i} ${"y".repeat(60)}`),
        inputs: Array.from({ length: 12 }, (_, i) => ({ name: `in${i}`, required: i === 0, secret: "no" })),
        roles: ["owner"],
        effects: ["read", "publish_shop", "drop_database", "read"],
        audience: "everyone",
        reply: "shout",
        eta_seconds: -5,
      },
    ]) as AutomationScenarioItem[];
    assert.ok(row);
    assert.equal(row.keywords.length, 12);
    assert.ok(row.keywords.every((k) => k.length <= 40));
    assert.equal(row.inputs.length, 8);
    assert.deepEqual(row.inputs[0], { name: "in0", required: true });
    assert.equal(row.one_line.length, 160);
    assert.deepEqual(row.effects, ["read", "publish_shop"]);
    assert.equal(row.audience, "owner_agent");
    assert.equal(row.reply, "verbatim");
    assert.equal(row.eta_seconds, 0);

    const many = Array.from({ length: 75 }, (_, i) => ({ slug: `s${i}`, name: `S ${i}`, roles: ["owner"] }));
    assert.equal(cleanPackItems("automation", many).length, AUTOMATION_PACK_MAX_ITEMS);
  });

  it("slug sai dạng hoặc thiếu tên ⇒ bỏ cả dòng", () => {
    assert.equal(cleanPackItems("automation", [{ slug: "Bad Slug!", name: "x" }, { slug: "ok", name: "" }, null, "x"]).length, 0);
  });
});

// [2026-10-07 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B1 — automation-scenario@1.3.0: status/missing/item_rev/inputs giàu/target (mọi khoá tuỳ chọn)
describe("gói automation 1.3 (S94-B1)", () => {
  const f13 = JSON.parse(fs.readFileSync(path.resolve(here, "../../../contracts/fixtures/automation/scenario.pack.v1.3.json"), "utf8")) as {
    pack: { items: unknown[] };
    cell_keeps: string[];
    forbidden_in_item: string[];
  };

  it("fixture 1.3: cleaner giữ nguyên từng item; chỉ các khoá cell_keeps", () => {
    const rows = cleanPackItems("automation", f13.pack.items) as Record<string, unknown>[];
    assert.deepEqual(rows, f13.pack.items);
    for (const r of rows) for (const k of Object.keys(r)) assert.ok(f13.cell_keeps.includes(k), k);
    const web = rows.find((r) => r.slug === "web_post") as AutomationScenarioItem;
    assert.equal(web.status, "not_configured");
    assert.equal(web.missing?.[0]?.key, "wp_category");
    assert.equal(web.item_rev, "7c1e09a2");
    assert.deepEqual(web.target, { kind: "web", label: "Website example.test" });
    assert.equal(web.inputs.find((i) => i.name === "image_url")?.source, "cell_tool:create_image");
  });

  it("khoá 1.3 sai dạng ⇒ bỏ khoá, giữ item; status lạ ⇒ không có status; gói 1.2 đọc như cũ", () => {
    const base = f13.pack.items[1] as Record<string, unknown>;
    const [row] = cleanPackItems("automation", [{ ...base, status: "weird", item_rev: "ZZ", target: { kind: "tiktok", label: "x" }, inputs: [{ name: "a", required: true, type: "blob", source: "cell_tool:", ask: "" }] }]) as AutomationScenarioItem[];
    assert.ok(row);
    assert.equal(row.status, undefined);
    assert.equal(row.item_rev, undefined);
    assert.equal(row.target, undefined);
    assert.deepEqual(row.inputs, [{ name: "a", required: true }]);
    const [old] = cleanPackItems("automation", fixture.pack.items) as Record<string, unknown>[];
    assert.ok(old && !("status" in old) && !("item_rev" in old) && !("target" in old));
    const [nc] = cleanPackItems("automation", [{ ...base, status: "not_configured", missing: [{ key: "fb_page_binding", label: "Chưa chọn page.", who_fixes: "nobody" }, { key: "" }] }]) as AutomationScenarioItem[];
    assert.deepEqual(nc!.missing, [{ key: "fb_page_binding", label: "Chưa chọn page.", who_fixes: "owner" }]);
  });
});

// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95 — nguồn `cell_tool:<tool MCP có chấm>` được giữ; `options` của input lựa chọn đi theo gói
describe("gói automation 1.5 (PHASE-0.95)", () => {
  it("giữ cell_tool:commerce.search_products, bỏ nguồn sai dạng, giữ options của choice", () => {
    const [it0] = cleanPackItems("automation", [
      {
        slug: "woo_order_close",
        name: "Chốt đơn",
        roles: ["owner"],
        inputs: [
          { name: "items", required: true, type: "text", source: "cell_tool:commerce.search_products" },
          { name: "bad", required: false, type: "text", source: "cell_tool:a.b.c.d" },
          { name: "payment_method", required: true, type: "choice", options: ["cod", "bacs", ""] },
        ],
      },
    ]) as AutomationScenarioItem[];
    assert.equal(it0.inputs[0].source, "cell_tool:commerce.search_products");
    assert.equal(it0.inputs[1].source, undefined);
    assert.deepEqual(it0.inputs[2].options, ["cod", "bacs"]);
  });
});

// [2026-10-09 06:20 PM Johnny Chu - Chu Hoàng Anh] ca thật 16:12–16:13 (web_post): site từ chối bài 42 từ mà cell không tự chặn trước. Chuỗi gói site ⇒ bộ đọc gói
// ⇒ cổng nguyên liệu phải mang `min_words` nguyên vẹn đến lúc cell tự đếm từ.
describe("gói automation mang min_words tới cổng nguyên liệu của cell", () => {
  it("min_words qua bộ đọc gói, rồi chặn bài ngắn trước khi gọi site", async () => {
    const { bizcityScenarioMaterialGap } = await import("../../agent/tools/scenario-materials.js");
    const [web] = cleanPackItems("automation", [
      {
        slug: "web_post",
        name: "Đăng bài lên website",
        one_line: "Đăng bài.",
        keywords: ["dang web"],
        roles: ["owner"],
        audience: "owner_agent",
        effects: ["publish_shop"],
        reply: "verbatim",
        eta_seconds: 90,
        inputs: [{ name: "content", required: true, type: "long_text", label: "Bài viết", source: "cell_tool:compose", min_words: 900 }],
      },
    ]) as AutomationScenarioItem[];
    assert.equal(web.inputs[0].min_words, 900);
    const short = bizcityScenarioMaterialGap([web], { scenario: "web_post", input: { content: "Bài viết dinh dưỡng cho người ăn chay, ưu tiên đạm thực vật." } });
    assert.ok(short, "bài ngắn bị chặn tại cell");
    assert.match(short.lines[0], /mới có \d+ từ/);
    assert.equal(bizcityScenarioMaterialGap([web], { scenario: "web_post", input: { content: "rau củ ".repeat(500) } }), null);
  });
});

// [2026-10-20 06:06 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.124 G0 — group-index@1: cell giữ đúng các cột khai, che số điện thoại, ≤ 5 tệp có mã, brief ≤ 3 dòng, ≤ 31 dòng
describe("PHASE-0.124 G0 — cleanPackItems group_index", () => {
  it("lọc hình dạng, che số, cắt trần", () => {
    assert.equal(PACK_KIND_MODE.group_index, "notebook");
    assert.ok(!PERSONAL_PACK_KINDS.includes("group_index"), "một bản mỗi số");
    const files = Array.from({ length: 8 }, (_, i) => ({ code: i === 1 ? "bad" : `tl-${i + 1}`, title: "HĐ", date: "2026-10-19", url: "https://x" }));
    const out = cleanPackItems("group_index", [
      { row: "meta", contract: "group-index@1" },
      { row: "group", ref: "NH-501", gid: "900000001", name: "Kế toán 0912345678", last_at: "2026-10-20 09:00", follow: true, uid: "111", files, brief: { ref: "GB-7", level: "chunk", to: "x", msg_count: 30, lines: ["a", "b", "c", "d"] } },
      { row: "group", gid: "12", name: "gid sai" },
      { row: "subject" },
    ]) as Record<string, unknown>[];
    assert.equal(out.length, 2);
    const g = out[1] as { name: string; files: { code: string }[]; brief: { lines: string[] }; uid?: unknown };
    assert.doesNotMatch(g.name, /0912345678/);
    assert.deepEqual(g.files.map((f) => f.code), ["TL-1", "TL-3", "TL-4", "TL-5", "TL-6"]);
    assert.deepEqual(g.brief.lines, ["a", "b", "c"]);
    assert.equal(g.uid, undefined, "cột lạ bị bỏ");
    const many = cleanPackItems("group_index", Array.from({ length: 50 }, (_, i) => ({ row: "group", gid: `9000000${10 + i}`, name: "n", files: [] })));
    assert.equal(many.length, 31);
  });
});
