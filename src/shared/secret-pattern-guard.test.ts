import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coDauHieuMaOtp } from "./secret-pattern-guard.js";

describe("coDauHieuMaOtp", () => {
  it("từ khóa OTP + chuỗi số 4-8 ký tự: có dấu hiệu", () => {
    assert.equal(coDauHieuMaOtp("Mã OTP của anh là 483920"), true);
  });

  it("bí danh tiếng Việt 'mã xác nhận' + số: có dấu hiệu", () => {
    assert.equal(coDauHieuMaOtp("mã xác nhận: 1234"), true);
  });

  it("verification code + số: có dấu hiệu", () => {
    assert.equal(coDauHieuMaOtp("Your verification code is 998877"), true);
  });

  it("chỉ có số, KHÔNG có từ khóa: không phải OTP (vd năm sinh, số điện thoại)", () => {
    assert.equal(coDauHieuMaOtp("Anh Hải sinh năm 1990"), false);
  });

  it("chỉ có từ khóa, KHÔNG có số: chưa có gì nhạy cảm để chặn", () => {
    assert.equal(coDauHieuMaOtp("Em gửi OTP giùm chị với"), false);
  });

  it("số quá ngắn (dưới 4 ký tự) cạnh từ khóa: không tính - không đủ giống OTP thật", () => {
    assert.equal(coDauHieuMaOtp("mã pin là 12"), false);
  });

  it("số quá dài (trên 8 ký tự) cạnh từ khóa: không tính - không đủ giống OTP thật", () => {
    assert.equal(coDauHieuMaOtp("mã bảo mật 123456789012"), false);
  });

  it("không có gì liên quan: không phải OTP", () => {
    assert.equal(coDauHieuMaOtp("Anh Hải thích cà phê đen, không đường"), false);
  });
});
