/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: kiểm thử bộ tính aspect chuyển vận (cổng BizCity_Transit_Aspect_Calculator) - toán thuần, kỳ vọng suy từ logic PHP
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NATAL_POINTS, TRANSIT_INNER, TRANSIT_OUTER, calcTransitAspects, defaultOrbs, enrichForming } from "./aspects.js";

const f2 = (name: string, deg: number) => ({ planet: { en: name }, fullDegree: deg });

describe("bảng hằng (giống PHP)", () => {
  it("orb mặc định, danh sách ngoài / trong / điểm sinh", () => {
    assert.deepEqual(defaultOrbs(), { Conjunction: 4, Opposition: 4, Trine: 3, Square: 3, Sextile: 2, "Semi-Sextile": 1.5, Quincunx: 1.5, Sesquiquadrate: 1, Quintile: 1, "Bi-Quintile": 1 });
    assert.deepEqual([...TRANSIT_OUTER], ["Jupiter", "Saturn", "Uranus", "Neptune", "Pluto", "Chiron", "True Node", "Mean Node"]);
    assert.deepEqual([...TRANSIT_INNER], ["Sun", "Moon", "Mercury", "Venus", "Mars"]);
    assert.equal(NATAL_POINTS.length, 20);
    assert.ok(NATAL_POINTS.includes("Lilith") && NATAL_POINTS.includes("Descendant") && !(NATAL_POINTS as readonly string[]).includes("Vertex"));
  });
});

describe("calcTransitAspects", () => {
  it("hội tụ trong orb: dạng FAA2 chuyển vận × dạng DB natal (absolute_degree), làm tròn 3/4 chữ số, forming null", () => {
    const r = calcTransitAspects([f2("Jupiter", 100.1234)], [{ name: "Sun", absolute_degree: 102.5 }]);
    assert.equal(r.length, 1);
    assert.deepEqual(r[0], { transit_planet: "Jupiter", natal_planet: "Sun", aspect: "Conjunction", aspect_key: "conjunction", orb: 2.377, exact_degree: 2.377, transit_deg: 100.1234, natal_deg: 102.5, forming: null });
  });

  it("aspect_key: Bi-Quintile giữ gạch nối (strtolower của PHP, không có trong ASPECT_KEY), Semi-Sextile = semi_sextile", () => {
    const r = calcTransitAspects([f2("Saturn", 0)], [{ name: "Moon", abs_pos: 144.5 }, { name: "Venus", abs_pos: 30.5 }]);
    const byAsp = Object.fromEntries(r.map((x) => [x.aspect, x]));
    assert.equal(byAsp["Bi-Quintile"]!.aspect_key, "bi-quintile");
    assert.equal(byAsp["Bi-Quintile"]!.orb, 0.5);
    assert.equal(byAsp["Semi-Sextile"]!.aspect_key, "semi_sextile");
  });

  it("outer_only mặc định true: Sun / Moon chuyển vận bị loại; outer_only=false thì có", () => {
    const tr = [f2("Sun", 10), f2("Pluto", 10)];
    const natal = [{ name: "Mars", absolute_degree: 10 }];
    assert.deepEqual(calcTransitAspects(tr, natal).map((x) => x.transit_planet), ["Pluto"]);
    assert.deepEqual(calcTransitAspects(tr, natal, {}, false).map((x) => x.transit_planet).sort(), ["Pluto", "Sun"]);
  });

  it("điểm sinh lạ (Vertex) bị bỏ qua; Chiron / Ascendant / MC hợp lệ", () => {
    const r = calcTransitAspects([f2("Jupiter", 50)], [{ name: "Vertex", absolute_degree: 50 }, { name: "Chiron", absolute_degree: 50 }, { name: "Ascendant", absolute_degree: 50 }, { name: "MC", absolute_degree: 50 }]);
    assert.deepEqual(r.map((x) => x.natal_planet), ["Chiron", "Ascendant", "MC"]);
  });

  it("orb_overrides đè mặc định: Trine lệch 3.5 ngoài orb 3, trong orb 4 khi đè", () => {
    const tr = [f2("Saturn", 0)];
    const natal = [{ name: "Sun", absolute_degree: 123.5 }];
    assert.equal(calcTransitAspects(tr, natal).length, 0);
    const r = calcTransitAspects(tr, natal, { Trine: 4 });
    assert.deepEqual(r.map((x) => [x.aspect, x.orb]), [["Trine", 3.5]]);
  });

  it("cung ngắn nhất qua 0°: 359° vs 1° ⇒ cách 2° (hội tụ), exact_degree 2", () => {
    const r = calcTransitAspects([f2("Pluto", 359)], [{ name: "Sun", absolute_degree: 1 }]);
    assert.deepEqual(r.map((x) => [x.aspect, x.orb, x.exact_degree]), [["Conjunction", 2, 2]]);
  });

  it("sắp theo orb TĂNG, ổn định khi bằng nhau (thứ tự duyệt: transit → natal → ASPECT_ANGLES)", () => {
    const r = calcTransitAspects([f2("Jupiter", 0), f2("Saturn", 0)], [{ name: "Sun", absolute_degree: 3 }, { name: "Moon", absolute_degree: 1 }]);
    assert.deepEqual(r.map((x) => `${x.transit_planet}-${x.natal_planet}:${x.orb}`), ["Jupiter-Moon:1", "Saturn-Moon:1", "Jupiter-Sun:3", "Saturn-Sun:3"]);
  });

  it("định dạng đa dạng: fullDegree · full_degree · absolute_degree · abs_pos · map khoá theo TÊN hành tinh (khoá thay tên)", () => {
    const transit = { Jupiter: { fullDegree: 10 }, Saturn: { full_degree: 10 } };
    const natal = { Sun: { absolute_degree: 10 }, Moon: { abs_pos: 10 }, junk: "x" };
    const r = calcTransitAspects(transit, natal);
    assert.equal(r.length, 4);
    assert.ok(r.every((x) => x.aspect === "Conjunction" && x.orb === 0));
    assert.deepEqual([...new Set(r.map((x) => x.natal_planet))].sort(), ["Moon", "Sun"]);
  });

  it("tên hành tinh: planet:{en} · planet:'Sun' (chuỗi) · name; thiếu độ ⇒ 0; phần tử không phải object bị bỏ qua", () => {
    const r = calcTransitAspects([{ planet: "Jupiter" }, "x", null, { planet: {} }], [{ name: "Sun" }]);
    assert.equal(r.length, 1);
    assert.deepEqual([r[0]!.transit_planet, r[0]!.natal_deg, r[0]!.transit_deg], ["Jupiter", 0, 0]);
  });

  it("đầu vào rỗng / sai kiểu ⇒ []", () => {
    assert.deepEqual(calcTransitAspects([], []), []);
    assert.deepEqual(calcTransitAspects(null, undefined), []);
    assert.deepEqual(calcTransitAspects("x", 5), []);
  });
});

describe("enrichForming", () => {
  const A = (orb: number, asp = "Conjunction") => ({ transit_planet: "Saturn", natal_planet: "Sun", aspect: asp, aspect_key: "x", orb, exact_degree: 0, transit_deg: 0, natal_deg: 0, forming: null as boolean | null });
  it("orb co lại ⇒ forming true; nở ra ⇒ false; aspect mới (không có hôm qua) ⇒ true; không sửa đầu vào", () => {
    const today = [A(1), A(3, "Square"), A(2, "Trine")];
    const yest = [A(2), A(1, "Square")];
    const r = enrichForming(today, yest);
    assert.deepEqual(r.map((x) => x.forming), [true, false, true]);
    assert.deepEqual(today.map((x) => x.forming), [null, null, null]);
  });
  it("orb bằng hôm qua ⇒ false (không co lại)", () => {
    assert.equal(enrichForming([A(2)], [A(2)])[0]!.forming, false);
  });
});
