/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 03:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2/F2b — cleaner, tóm tắt ≤ 1500 byte, ý định sản phẩm, lọc phạm vi (fixture consult/catalog_map.scope.json)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { consultDir } from "../../../contracts/checksum.js";
import {
  bizcityCatalogMapForTurn,
  bizcityCatalogMapGroupDetail,
  bizcityCatalogMapSummary,
  bizcityCleanCatalogMapGroup,
  bizcityProductIntent,
  CATALOG_MAP_SUMMARY_MAX_BYTES,
  type BizCityCatalogMapGroup,
} from "./catalog-map.js";
import { cleanPackItems } from "./pack-items.js";

const scope = JSON.parse(fs.readFileSync(path.join(consultDir(), "catalog_map.scope.json"), "utf8")) as {
  groups: { id: number; name: string; parent: number }[];
  cases: { name: string; product_cat_ids: number[]; expect: { kept: number[] } }[];
};

describe("bizcityCatalogMapForTurn = fixture catalog_map.scope.json (D95-20)", () => {
  for (const c of scope.cases) {
    it(c.name, () => {
      assert.deepEqual(bizcityCatalogMapForTurn(scope.groups, c.product_cat_ids).map((g) => g.id), c.expect.kept);
    });
  }
  it("vắng / id không có trong gói", () => {
    assert.equal(bizcityCatalogMapForTurn(scope.groups, undefined).length, scope.groups.length);
    assert.deepEqual(bizcityCatalogMapForTurn(scope.groups, [999]), []);
  });
});

describe("cleaner catalog_map (pack-items)", () => {
  it("cắt chuỗi + trần facet 6×8, câu hỏi ≤ 3 × 120; id sai / thiếu tên ⇒ bỏ", () => {
    const raw = {
      id: 31, name: "N".repeat(200), parent: "30", count: "12", in_stock: 10, price_min: 600000, price_max: 300000, strategic_count: 2, extra: "x",
      facets: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, Array.from({ length: 12 }, (_, j) => `v${j}`)])),
      ask_first: ["Q".repeat(300), "Bé mấy tuổi?", "Bé mấy tuổi?", "c", "d"],
    };
    const rows = cleanPackItems("catalog_map", [raw, { id: 0, name: "x" }, { id: 5, name: "  " }, "rác"]) as BizCityCatalogMapGroup[];
    assert.equal(rows.length, 1);
    const g = rows[0]!;
    assert.equal(g.name.length, 80);
    assert.equal(g.parent, 30);
    assert.equal(g.count, 12);
    assert.equal(Object.keys(g.facets).length, 6);
    assert.equal(g.facets.f0!.length, 8);
    assert.deepEqual(g.ask_first.map((q) => q.length), [120, 12, 1]);
    assert.equal(g.price_min, 300000);
    assert.equal(g.price_max, 600000);
    assert.equal("extra" in g, false);
  });
  it("tự làm cha của chính mình ⇒ gốc", () => {
    assert.equal(bizcityCleanCatalogMapGroup({ id: 7, name: "A", parent: 7 })?.parent, 0);
  });
});

describe("bizcityCatalogMapSummary (cấp 1 ≤ 1500 byte)", () => {
  it("200 nhóm ⇒ ≤ 1500 byte, có dòng «còn N nhóm nữa»", () => {
    const groups: BizCityCatalogMapGroup[] = [];
    for (let i = 1; i <= 200; i++) groups.push(bizcityCleanCatalogMapGroup({ id: i, name: `Nhóm hàng số ${i} có tên khá dài`, parent: i % 4 === 1 ? 0 : i - (i % 4) + 1, count: i * 3, price_min: 100000, price_max: 900000 })!);
    const s = bizcityCatalogMapSummary(groups);
    assert.ok(Buffer.byteLength(s, "utf8") <= CATALOG_MAP_SUMMARY_MAX_BYTES, `bytes ${Buffer.byteLength(s, "utf8")}`);
    assert.match(s, /còn \d+ nhóm nữa/);
  });
  it("cây nhỏ ⇒ đủ gốc + tên con", () => {
    const groups = scope.groups.map((g) => bizcityCleanCatalogMapGroup({ ...g, count: 5 })!);
    const s = bizcityCatalogMapSummary(groups);
    assert.match(s, /- Sữa \(#30\) · 5 món: Sữa bột trẻ em \(#31\), Sữa tươi \(#32\), Sữa hạt \(#33\)/);
    assert.match(s, /- Mẹ & bé \(#40\)/);
    assert.equal(bizcityCatalogMapSummary([]), "");
  });
  it("chi tiết nhóm: con trực tiếp", () => {
    const groups = scope.groups.map((g) => bizcityCleanCatalogMapGroup(g)!);
    assert.deepEqual(bizcityCatalogMapGroupDetail(groups, 40)?.children.map((c) => c.id), [41]);
    assert.equal(bizcityCatalogMapGroupDetail(groups, 999), null);
  });
});

describe("bizcityProductIntent (câu còn dấu)", () => {
  const names = scope.groups.map((g) => g.name);
  const cases: [string, boolean][] = [
    ["tôi muốn mua sữa", true],
    ["shop có sữa hạt không", true],
    ["giá bỉm dán bao nhiêu", true],
    ["tư vấn giúp mình sữa cho bé 1 tuổi", true],
    ["sữa tươi còn hàng không ạ", true],
    ["mua sua cho be", true],
    ["anh sửa giúp em cái máy", false],
    ["chào shop", false],
    ["hôm nay trời đẹp, bé uống sữa ngoan lắm", false],
    ["em múa sữa", false],
  ];
  for (const [text, want] of cases) {
    it(`${want ? "có" : "không"}: ${text}`, () => assert.equal(bizcityProductIntent(text, names), want));
  }
  it("không có nhóm nào ⇒ không nạp", () => assert.equal(bizcityProductIntent("mua sữa", []), false));
});
