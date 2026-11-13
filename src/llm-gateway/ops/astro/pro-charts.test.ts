/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 10:09 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B61 — W-R4b: kiểm thử phép tính thuần của biểu đồ PRO (synastry / composite / returns) + chuẩn hóa Vedic / Bát Tự
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OpsError } from "../common.js";
import {
  angleDiff, buildMidpointChart, calcAspectsBetween, checkDate, fmtUtc, fmtWall, houseOverlay, instantToLocal, localToInstant, locateHouse, lunarShiftMinutes, midpointDegree, norm360, orbProfileValues,
  parseReturnLocation, parseSubject, phpBool, scoreSynastry, signedAngleDelta, solarShiftMinutes, validTz,
} from "./pro-charts.js";
import { faa2VedicExtended, faa2VedicNavamsa, faa2VedicPlanets, faaBazi, faaVedicCalculate, mergeVedicExtended } from "./normalize-vedic.js";

const pl = (key: string, deg: number) => ({ key, name_en: key[0]!.toUpperCase() + key.slice(1), absolute_degree: deg });
const houses12 = (start = 0) => Array.from({ length: 12 }, (_, i) => ({ house: i + 1, cusp_degree: (start + i * 30) % 360 }));
const code = (fn: () => unknown): [number, string, string | undefined] => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof OpsError);
    return [(e as OpsError).status, (e as OpsError).code, (e as OpsError).extra.hint];
  }
  throw new Error("không ném");
};

describe("góc", () => {
  it("norm360 · angleDiff · signedAngleDelta · midpoint theo vòng tròn", () => {
    assert.equal(norm360(-10), 350);
    assert.equal(norm360(725), 5);
    assert.equal(angleDiff(350, 10), 20);
    assert.equal(angleDiff(10, 190), 180);
    assert.equal(signedAngleDelta(350, 10), 20);
    assert.equal(signedAngleDelta(10, 350), -20);
    assert.equal(midpointDegree(350, 10), 0);
    assert.equal(midpointDegree(10, 50), 30);
    assert.equal(midpointDegree(20, 340), 0);
  });
  it("hồ sơ orb tight / standard / wide (kể cả giá trị lạ ⇒ standard)", () => {
    assert.deepEqual(orbProfileValues("TIGHT"), { Conjunction: 5, Opposition: 5, Trine: 4, Square: 4, Sextile: 3, Quincunx: 2 });
    assert.deepEqual(orbProfileValues(" wide "), { Conjunction: 9, Opposition: 9, Trine: 8, Square: 8, Sextile: 6, Quincunx: 4 });
    assert.deepEqual(orbProfileValues("whatever"), { Conjunction: 7, Opposition: 7, Trine: 6, Square: 6, Sextile: 4.5, Quincunx: 3 });
  });
});

describe("calcAspectsBetween + scoreSynastry", () => {
  it("Sun 0° ↔ Moon 124°: Tam hợp lệch 4° (orb standard 6), weight 1.8, kèm nhãn A/B", () => {
    const r = calcAspectsBetween([pl("sun", 0)], [pl("moon", 124)], "standard", "A", "B");
    assert.equal(r.length, 1);
    assert.deepEqual(r[0], {
      left_tag: "A", right_tag: "B", planet_left: "Sun", planet_right: "Moon", left_key: "sun", right_key: "moon", aspect: "Trine", aspect_key: "trine", aspect_vi: "Tam Hợp", orb: 4, orb_limit: 6, weight: 1.8,
      exact_degree: 124, left_degree: 0, right_degree: 124,
    });
  });
  it("mỗi cặp chỉ giữ aspect orb NHỎ NHẤT; điểm không thuộc danh sách (chiron) bị loại; cùng tag + cùng key bị bỏ", () => {
    const r = calcAspectsBetween([pl("sun", 0), pl("chiron", 0)], [pl("sun", 2), pl("chiron", 0)], "standard", "A", "B");
    assert.deepEqual(r.map((x) => [x.left_key, x.right_key]), [["sun", "sun"]]);
    assert.equal(calcAspectsBetween([pl("sun", 0)], [pl("sun", 2)], "standard", "composite", "composite").length, 0);
  });
  it("sắp orb tăng", () => {
    const r = calcAspectsBetween([pl("sun", 0), pl("moon", 0)], [pl("venus", 5), pl("mars", 1)], "standard", "A", "B");
    assert.deepEqual(r.map((x) => x.orb), [1, 1, 5, 5]);
  });
  it("điểm: 50 + Σ weight×4×(1−orb/limit), kẹp 0..100, nhãn theo ngưỡng", () => {
    const one = scoreSynastry([{ weight: 1.8, orb: 4, orb_limit: 6 }]);
    assert.deepEqual(one, { total: 52.4, out_of: 100, label: "Balanced", aspect_count: 1 });
    const strong = scoreSynastry(Array.from({ length: 10 }, () => ({ weight: 1.8, orb: 0, orb_limit: 6 })));
    assert.deepEqual([strong.total, strong.label], [100, "Very Strong"]);
    const hard = scoreSynastry(Array.from({ length: 10 }, () => ({ weight: -1.7, orb: 0, orb_limit: 6 })));
    assert.deepEqual([hard.total, hard.label], [0, "Challenging"]);
    assert.equal(scoreSynastry([{ weight: 1.8, orb: 0, orb_limit: 6 }, { weight: 1.8, orb: 0, orb_limit: 6 }]).label, "Strong"); // 50 + 14.4 = 64.4
    assert.equal(scoreSynastry([]).total, 50);
  });
});

describe("house overlay", () => {
  it("locateHouse: ranh giới nửa mở, quấn qua 0°, thiếu cusp ⇒ 0", () => {
    const h = houses12(0);
    assert.equal(locateHouse(0, h), 1);
    assert.equal(locateHouse(29.99, h), 1);
    assert.equal(locateHouse(30, h), 2);
    assert.equal(locateHouse(359, h), 12);
    const w = houses12(330); // nhà 1 bắt đầu 330°
    assert.equal(locateHouse(345, w), 1);
    assert.equal(locateHouse(5, w), 2);
    assert.equal(locateHouse(10, houses12(0).slice(0, 11)), 0);
  });
  it("overlay: sắp theo nhà rồi theo tên; planet thiếu độ bị bỏ; thiếu nhà ⇒ []", () => {
    const base = { houses: houses12(0) };
    const other = { planets: [pl("venus", 95), pl("mars", 100), { key: "sun" }, pl("moon", 100)] };
    assert.deepEqual(houseOverlay(base, other).map((x) => [x.planet, x.house]), [["Mars", 4], ["Moon", 4], ["Venus", 4]]);
    assert.deepEqual(houseOverlay({ houses: [] }, other), []);
  });
});

describe("composite", () => {
  it("điểm giữa hành tinh + cusp + aspect nội bộ + big3 + trace", () => {
    const a = { planets: [pl("sun", 350), pl("moon", 100), pl("venus", 10)], houses: houses12(0) };
    const b = { planets: [pl("sun", 10), pl("moon", 140), pl("mars", 5)], houses: houses12(10) };
    const { chart, trace } = buildMidpointChart(a, b, "standard");
    assert.deepEqual(chart.planets.map((p: any) => [p.key, p.absolute_degree, p.sign_key]), [["sun", 0, "aries"], ["moon", 120, "leo"]]);
    assert.equal(chart.planets[1].sign_degree, 0);
    assert.equal(chart.planets[0].house, 0);
    assert.equal(chart.houses.length, 12);
    assert.deepEqual(chart.houses[0], { house: 1, sign_key: "aries", sign_en: "Aries", sign_vi: "Bạch Dương", cusp_degree: 5 });
    assert.deepEqual(trace.map((t) => t.planet_key), ["sun", "moon"]);
    assert.deepEqual(chart.aspects.map((x: any) => [x.aspect, x.orb, x.left_tag]), [["Trine", 0, "composite"]]);
    assert.deepEqual(chart.big3.sun, { sign_key: "aries", sign_vi: "Bạch Dương", degree_dms: "0° 00'" });
    assert.equal(chart.big3.ascendant, null);
  });
});

describe("subject / return_location / ngày giờ", () => {
  it("parseSubject: mặc định + chuẩn hóa", () => {
    const s = parseSubject({ dob: "1990-05-17", time: "8:30", lat: "21.03", lng: 105.85 }, "subject_a");
    assert.deepEqual(s, { name: "Subject a", dob: "1990-05-17", year: 1990, month: 5, day: 17, hour: 8, minute: 30, lat: 21.03, lon: 105.85, tz: "Asia/Ho_Chi_Minh" });
    assert.equal(parseSubject({ dob: "1990-05-17", time: "bad", latitude: 1, longitude: 2, name: "An" }, "subject").hour, 12);
    assert.equal(parseSubject({ dob: "1990-05-17", time: "99:99", lat: 1, lon: 2 }, "subject").minute, 59);
  });
  it("parseSubject lỗi ⇒ 422 invalid_request + hint invalid_param", () => {
    for (const bad of [{}, { dob: "17/05/1990", lat: 1, lon: 2 }, { dob: "1990-02-30", lat: 1, lon: 2 }, { dob: "1990-05-17", lat: "x", lon: 2 }, { dob: "1990-05-17", lat: 91, lon: 2 }, { dob: "1990-05-17", lat: 1, lon: 2, tz: "Not/AZone" }]) {
      assert.deepEqual(code(() => parseSubject(bad, "subject_b")), [422, "invalid_request", "invalid_param"], JSON.stringify(bad));
    }
    assert.throws(() => parseSubject(null, "subject_a"));
  });
  it("parseReturnLocation: rỗng ⇒ nơi sinh; lỗi ⇒ 422", () => {
    const s = parseSubject({ dob: "1990-05-17", lat: 21, lon: 105, tz: "Asia/Bangkok" }, "subject");
    assert.deepEqual(parseReturnLocation(undefined, s), { lat: 21, lon: 105, tz: "Asia/Bangkok" });
    assert.deepEqual(parseReturnLocation({}, s), { lat: 21, lon: 105, tz: "Asia/Bangkok" });
    assert.deepEqual(parseReturnLocation({ lat: 40.7, lng: -74, tz: "America/New_York" }, s), { lat: 40.7, lon: -74, tz: "America/New_York" });
    assert.equal(code(() => parseReturnLocation({ lat: 40.7 }, s))[1], "invalid_request");
    assert.equal(code(() => parseReturnLocation({ lat: 40, lon: 1, tz: "Nope" }, s))[1], "invalid_request");
  });
  it("validTz · checkDate · localToInstant / instantToLocal (giờ treo tường ↔ UTC, DST New York)", () => {
    assert.ok(validTz("Asia/Ho_Chi_Minh") && validTz("UTC") && validTz("+07:00") && !validTz("") && !validTz("Mars/Olympus"));
    assert.ok(checkDate(2, 29, 2024) && !checkDate(2, 29, 2023) && !checkDate(13, 1, 2020));
    assert.equal(fmtUtc(localToInstant(2000, 1, 1, 12, 0, "Asia/Ho_Chi_Minh")), "2000-01-01 05:00:00");
    assert.equal(fmtUtc(localToInstant(1990, 7, 1, 12, 0, "America/New_York")), "1990-07-01 16:00:00");
    assert.equal(fmtUtc(localToInstant(1990, 1, 1, 12, 0, "America/New_York")), "1990-01-01 17:00:00");
    const w = instantToLocal(Date.UTC(2000, 0, 1, 20, 30), "Asia/Ho_Chi_Minh");
    assert.deepEqual(w, { y: 2000, mo: 1, d: 2, h: 3, mi: 30, s: 0 });
    assert.equal(fmtWall(w), "2000-01-02 03:30:00");
  });
  it("phpBool: false/0/''/'0'/null/[] là false, còn lại true", () => {
    for (const v of [false, 0, "", "0", null, undefined, []]) assert.equal(phpBool(v), false);
    for (const v of [true, 1, "false", "x", [0], {}]) assert.equal(phpBool(v), true);
  });
});

describe("dịch giờ hiệu chỉnh", () => {
  it("Mặt Trời: lệch 0.985647° ⇒ +1 ngày; kẹp ±search_days; Mặt Trăng kẹp ±720 phút", () => {
    assert.equal(solarShiftMinutes(10.985647, 10, 8), 1440);
    assert.equal(solarShiftMinutes(30, 10, 2), 2880);
    assert.equal(solarShiftMinutes(10, 30, 2), -2880);
    assert.equal(solarShiftMinutes(10, 10, 8), 0);
    assert.equal(lunarShiftMinutes(113.1764, 100), 720);
    assert.equal(lunarShiftMinutes(100, 106.5882), -720);
  });
});

describe("chuẩn hóa Vedic FAA2", () => {
  const indexed = { "0": { name: "Sun", fullDegree: 100.123456, normDegree: 10.123456, isRetro: "False", current_sign: 4 }, "1": { name: "Moon", fullDegree: 200.5, normDegree: 20.5, isRetro: "True", current_sign: 7 }, "2": { name: "ayanamsa", value: 24.1 } };
  const named = { Ascendant: { fullDegree: 15, normDegree: 15, isRetro: "False", current_sign: 1 }, Sun: { fullDegree: 100.12, normDegree: 10.12, isRetro: "False", current_sign: 4 }, Moon: { fullDegree: 200.5, normDegree: 20.5, isRetro: "True", current_sign: 7 }, debug: { x: 1 } };
  it("planets: ưu tiên phần tử [1] (map có tên, bỏ khoá lạ như debug), sign_en từ số cung", () => {
    const r = faa2VedicPlanets([indexed, named]) as any[];
    assert.deepEqual(r.map((p) => p.name), ["Ascendant", "Sun", "Moon"]);
    assert.deepEqual(r[2], { name: "Moon", key: "moon", sign_num: 7, sign_en: "Libra", full_degree: 200.5, norm_degree: 20.5, retrograde: true, house_number: 0, system: "vedic" });
    assert.equal(r[1].full_degree, 100.12);
  });
  it("planets: chỉ dạng chỉ số ⇒ lấy [0]; `ayanamsa` thành _ayanamsa (object như PHP trộn khoá)", () => {
    const r = faa2VedicPlanets([indexed]) as any;
    assert.equal(r._ayanamsa, 24.1);
    assert.deepEqual([r["0"].name, r["0"].full_degree, r["1"].name], ["Sun", 100.1235, "Moon"]);
  });
  it("planets: output rỗng / sai kiểu ⇒ []", () => {
    assert.deepEqual(faa2VedicPlanets(undefined), []);
    assert.deepEqual(faa2VedicPlanets("x"), []);
    assert.deepEqual(faa2VedicPlanets([]), []);
  });
  it("extended: map TÊN → nakshatra / chủ cung / nhà; khoá số bị bỏ", () => {
    const r = faa2VedicExtended({ Sun: { current_sign: 4, zodiac_sign_name: "Cancer", zodiac_sign_lord: "Moon", house_number: 10, fullDegree: 100.123456, normDegree: 10.123456, degrees: 10, minutes: 7, seconds: 24.444, isRetro: "False", nakshatra_number: 8, nakshatra_name: "Pushya", nakshatra_pada: 2, nakshatra_vimsottari_lord: "Saturn" }, "0": { x: 1 } });
    assert.deepEqual(Object.keys(r), ["Sun"]);
    assert.deepEqual([r.Sun.sign_lord, r.Sun.house_number, r.Sun.seconds_dms, r.Sun.nakshatra_name, r.Sun.localized_name, r.Sun.retrograde], ["Moon", 10, 24.44, "Pushya", "Sun", false]);
  });
  it("navamsa: object chỉ số → mảng D9, bỏ phần tử không tên", () => {
    const r = faa2VedicNavamsa({ "0": { name: "Sun", current_sign: 5, house_number: 3, isRetro: "False" }, "1": { current_sign: 1 }, "2": { name: "Rahu", current_sign: 9, house_number: 7, isRetro: "True" } });
    assert.deepEqual(r.map((x) => [x.name, x.key, x.sign_en, x.chart, x.retrograde]), [["Sun", "sun", "Leo", "D9", false], ["Rahu", "rahu", "Sagittarius", "D9", true]]);
  });
  it("merge: nakshatra / nhà / chủ cung hợp vào hành tinh theo tên", () => {
    const planets = faa2VedicPlanets([indexed, named]);
    const ext = faa2VedicExtended({ Sun: { house_number: 10, nakshatra_name: "Pushya", nakshatra_pada: 2, nakshatra_number: 8, nakshatra_vimsottari_lord: "Saturn", zodiac_sign_lord: "Moon" } });
    const m = mergeVedicExtended(planets, ext) as any[];
    assert.deepEqual([m[1].house_number, m[1].nakshatra_name, m[1].sign_lord], [10, "Pushya", "Moon"]);
    assert.equal(m[0].nakshatra_name, undefined);
  });
});

describe("chuẩn hóa FAA vedic /calculate + Bát Tự", () => {
  it("vedic calculate: chart.planets / houses / lagna / vargas / dasha / yogas theo envelope V2", () => {
    const raw = {
      chart: { planets: [{ name: "Sun", sign: "Cancer", longitude: 100.5, house: 10, nakshatra: "Pushya", nakshatra_pada: 2, retrograde: false, speed: 0.95 }], houses: [{ house: 1, sign: "Aries", cusp: 5.5, planets: ["Sun"] }], ascendant: { sign: "Aries", longitude: 5.5 } },
      vargas: { vargas: { D9: { planets: [{ name: "Moon", sign: "Leo", longitude: 130 }], houses: [] } } },
      vimshottari_dasha: { current: { lord: "Venus" } },
      yogas: [{ en: "Gaja Kesari", vi: "Gaja", score: "7" }],
      ayanamsha: "lahiri",
      subject: { name: "X", tz_str: "Asia/Kolkata", lat: 28.6, lng: 77.2 },
    };
    const r = faaVedicCalculate(raw);
    assert.deepEqual([r.system, r.schema_version, r.raw_provider, r.raw_endpoint, r.ayanamsha], ["vedic", "2.0", "faa_vedic", "/api/v2/vedic/calculate", "lahiri"]);
    assert.deepEqual([r.planets[0].key, r.planets[0].sign_key, r.planets[0].sign_degree, r.planets[0].house, r.planets[0].degree_dms, r.planets[0].speed], ["sun", "cancer", 10.5, 10, "10° 30'", 0.95]);
    assert.deepEqual([r.houses[0].cusp, r.lagna.sign_key, r.lagna.absolute_degree], [5.5, "aries", 5.5]);
    assert.equal(r.vargas.D9.planets[0].sign_key, "leo");
    assert.deepEqual(r.dasha, { current: { lord: "Venus" } });
    assert.deepEqual([r.yogas[0].name, r.yogas[0].name_vi, r.yogas[0].score], ["Gaja Kesari", "Gaja", 7]);
    assert.equal(r.raw_hash.length, 32);
    assert.equal(faaVedicCalculate({}).lagna, null);
  });
  it("bazi: trụ theo vị trí, can chi + hành, ngũ hành, nhật chủ, đại vận", () => {
    const raw = {
      pillars: [
        { label: "Year", gan: "庚", zhi: "午", gan_info: { element: "metal", yin_yang: "yang", vi: "Canh" }, zhi_info: { element: "fire", animal: "Horse", vi: "Ngọ", hidden_stems: ["丁"] }, nayin: "路旁土", ten_gods: ["正官"] },
        { gan: "辛", zhi: "巳" }, { gan: "甲", zhi: "子" }, { gan: "乙", zhi: "丑" },
      ],
      elements: { wood: "2", fire: 3, earth: 1, metal: 1, water: 1 },
      day_master: { gan: "甲", element: "wood", yin_yang: "yang" },
      luck_cycle: { current_index: 1, pillars: [{ gan: "壬", zhi: "午", age_start: 3, year_start: 1993, gan_info: { element: "water" } }, { gan: "癸", zhi: "未", age_start: 13 }] },
      metadata: { gender: "male" },
    };
    const r = faaBazi(raw);
    assert.deepEqual(Object.keys(r.pillars), ["year", "month", "day", "hour"]);
    assert.deepEqual([r.pillars.year.stem_cn, r.pillars.year.stem_element, r.pillars.year.branch_animal, r.pillars.year.hidden_stems, r.pillars.month.label], ["庚", "metal", "Horse", ["丁"], "month"]);
    assert.deepEqual(r.five_elements, { wood: 2, fire: 3, earth: 1, metal: 1, water: 1 });
    assert.deepEqual([r.day_master, r.day_master_element, r.day_master_yin_yang, r.gender, r.calendar_type], ["甲", "wood", "yang", "male", "solar"]);
    assert.deepEqual(r.luck_pillars.map((x: any) => [x.index, x.stem_cn, x.is_current]), [[0, "壬", false], [1, "癸", true]]);
    assert.deepEqual([r.system, r.raw_endpoint], ["chinese", "/api/v1/chinese/bazi"]);
  });
});
