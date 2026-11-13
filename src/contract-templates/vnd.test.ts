// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT2 — vnd: đọc số thành chữ (bảng giá trị), định dạng, parse, ngày theo kiểu mẫu.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dateLikeSample, formatVnd, moneyStyleOf, parseDate, parseVnd, vndToWords, wordsLikeSample } from "./vnd.js";

describe("vndToWords", () => {
  const cases: [number, string][] = [
    [0, "không"], [1, "một"], [4, "bốn"], [5, "năm"], [10, "mười"], [11, "mười một"], [14, "mười bốn"], [15, "mười lăm"], [20, "hai mươi"],
    [21, "hai mươi mốt"], [24, "hai mươi tư"], [25, "hai mươi lăm"], [99, "chín mươi chín"], [100, "một trăm"], [101, "một trăm linh một"],
    [104, "một trăm linh bốn"], [105, "một trăm linh năm"], [110, "một trăm mười"], [115, "một trăm mười lăm"], [120, "một trăm hai mươi"],
    [1000, "một nghìn"], [1001, "một nghìn không trăm linh một"], [1010, "một nghìn không trăm mười"], [1100, "một nghìn một trăm"],
    [2015, "hai nghìn không trăm mười lăm"], [12_000, "mười hai nghìn"], [100_000, "một trăm nghìn"],
    [1_200_000, "một triệu hai trăm nghìn"], [1_005_000, "một triệu không trăm linh năm nghìn"], [2_000_005, "hai triệu không trăm linh năm"],
    [12_500_000, "mười hai triệu năm trăm nghìn"], [36_000_000, "ba mươi sáu triệu"], [112_500_000, "một trăm mười hai triệu năm trăm nghìn"],
    [1_000_000_000, "một tỷ"], [1_500_000_000, "một tỷ năm trăm triệu"],
    [999_999_999_999, "chín trăm chín mươi chín tỷ chín trăm chín mươi chín triệu chín trăm chín mươi chín nghìn chín trăm chín mươi chín"],
  ];
  for (const [n, words] of cases) it(`${n} → ${words}`, () => assert.equal(vndToWords(n), words));

  it("ngoài khoảng / không phải số nguyên → null (không đoán)", () => {
    for (const bad of [-1, 1.5, 1_000_000_000_000, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(vndToWords(bad), null, String(bad));
  });
});

describe("formatVnd / moneyStyleOf / parseVnd", () => {
  it("định dạng ba kiểu", () => {
    assert.equal(formatVnd(36_000_000), "36.000.000");
    assert.equal(formatVnd(36_000_000, "comma"), "36,000,000");
    assert.equal(formatVnd(36_000_000, "plain"), "36000000");
    assert.equal(formatVnd(0), "0");
    assert.equal(formatVnd(999), "999");
    assert.equal(formatVnd(1000), "1.000");
  });
  it("nhận ra kiểu của đoạn mẫu", () => {
    assert.equal(moneyStyleOf("36.000.000 đồng"), "dot");
    assert.equal(moneyStyleOf("VND 36,000,000"), "comma");
    assert.equal(moneyStyleOf("36000000"), "plain");
    assert.equal(moneyStyleOf("500"), "plain");
  });
  it("parse: nhiều cách viết hợp lệ", () => {
    for (const s of ["1.200.000", "1,200,000", "1200000", "1.200.000 đồng", "1.200.000đ", "1 200 000", "VND 1200000", "1.200.000 VNĐ"]) assert.equal(parseVnd(s), 1_200_000, s);
    assert.equal(parseVnd(0), 0);
    assert.equal(parseVnd(500), 500);
  });
  it("parse: mơ hồ / sai → null để cell HỎI LẠI thay vì đoán", () => {
    for (const s of ["", "abc", "1.5", "12.34.567", "-5", "1,2 triệu", "1tr", "1.200.00", "1e6", "999.999.999.999.999"]) assert.equal(parseVnd(s), null, s || "(rỗng)");
    for (const n of [-1, 1.5, Number.NaN, 1e13]) assert.equal(parseVnd(n), null, String(n));
  });
});

describe("wordsLikeSample", () => {
  it("theo kiểu của mẫu: HOA đầu câu, đuôi 'đồng chẵn' / 'đồng' / không đuôi", () => {
    assert.equal(wordsLikeSample(112_500_000, "Ba mươi sáu triệu đồng chẵn"), "Một trăm mười hai triệu năm trăm nghìn đồng chẵn");
    assert.equal(wordsLikeSample(36_000_000, "ba mươi sáu triệu đồng"), "ba mươi sáu triệu đồng");
    assert.equal(wordsLikeSample(36_000_000, "Ba mươi sáu triệu"), "Ba mươi sáu triệu");
    assert.equal(wordsLikeSample(36_000_000, "ba mươi sáu triệu đồng chẵn)."), "ba mươi sáu triệu đồng chẵn).", "dấu câu cuối đoạn mẫu được giữ");
    assert.equal(wordsLikeSample(36_000_000, "Ba mươi sáu triệu đồng chẵn. "), "Ba mươi sáu triệu đồng chẵn. ");
  });
  it("số quá lớn → null", () => assert.equal(wordsLikeSample(1e13, "x"), null));
});

describe("parseDate / dateLikeSample", () => {
  it("parse các kiểu, từ chối ngày không có thật", () => {
    assert.deepEqual(parseDate("05/11/2026"), { y: 2026, m: 11, d: 5 });
    assert.deepEqual(parseDate("5/11/2026"), { y: 2026, m: 11, d: 5 });
    assert.deepEqual(parseDate("2026-11-05"), { y: 2026, m: 11, d: 5 });
    assert.deepEqual(parseDate("ngày 5 tháng 11 năm 2026"), { y: 2026, m: 11, d: 5 });
    assert.deepEqual(parseDate("29/02/2028"), { y: 2028, m: 2, d: 29 });
    for (const bad of ["30/02/2026", "29/02/2027", "32/01/2026", "1/13/2026", "hôm qua", "", "5/11/26"]) assert.equal(parseDate(bad), null, bad);
  });
  it("viết đúng kiểu của mẫu, giữ chữ xung quanh và độ rộng số", () => {
    const to = { y: 2026, m: 11, d: 5 };
    assert.equal(dateLikeSample("23/10/2026", to), "05/11/2026");
    assert.equal(dateLikeSample("3/9/2026", to), "5/11/2026");
    assert.equal(dateLikeSample("ngày 16 tháng 10 năm 2026", to), "ngày 5 tháng 11 năm 2026", "16 và 10 là hai chữ số tự nhiên, không phải đệm 0");
    assert.equal(dateLikeSample("ngày 06 tháng 01 năm 2026", to), "ngày 05 tháng 11 năm 2026", "mẫu có số 0 đứng đầu ⇒ giữ kiểu đệm 0");
    assert.equal(dateLikeSample("ngày 6 tháng 1 năm 2026, tại Hà Nội", to), "ngày 5 tháng 11 năm 2026, tại Hà Nội");
    assert.equal(dateLikeSample("16.10.2026", to), "05.11.2026");
    assert.equal(dateLikeSample("không có ngày", to), null);
  });
});
