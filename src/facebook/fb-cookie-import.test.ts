// [2026-11-26 Johnny Chu - Chu Hoàng Anh] chuẩn hoá cookie phiên Facebook người dùng dán.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chuanHoaCookieFb } from "./fb-cookie-import.js";

test("đủ c_user + xs ⇒ ok; giữ fr / datr, bỏ khoá lạ", () => {
  const r = chuanHoaCookieFb({ c_user: "100012345678901", xs: "12%3Aabc-DEF_ghi%3A2%3A1764000000%3A-1%3A1234", fr: "0abc.AWX", datr: "xyz_123", evil: "x" });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.uid, "100012345678901");
    assert.deepEqual(Object.keys(r.cookies).sort(), ["c_user", "datr", "fr", "xs"]);
  }
});

test("bỏ dấu nháy thẳng / cong và khoảng trắng hai đầu", () => {
  const r = chuanHoaCookieFb({ c_user: ' “100012345678901” ', xs: " 'abc123' " });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.cookies.xs, "abc123");
});

test("thiếu xs hoặc c_user ⇒ missing", () => {
  assert.equal(chuanHoaCookieFb({ c_user: "100012345678901" }).ok, false);
  const r = chuanHoaCookieFb({ xs: "abc" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "missing");
  assert.equal(chuanHoaCookieFb(null).ok, false);
  assert.equal(chuanHoaCookieFb([]).ok, false);
});

test("c_user không phải số ⇒ bad_uid (chép nhầm tên cột)", () => {
  const r = chuanHoaCookieFb({ c_user: "c_user", xs: "abc" });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "bad_uid");
});

test("giá trị có khoảng trắng giữa / ký tự lạ ⇒ bad_value, thông báo KHÔNG chứa giá trị", () => {
  const r = chuanHoaCookieFb({ c_user: "100012345678901", xs: "abc def<script>" });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.code, "bad_value");
    assert.ok(!r.message.includes("abc") && !r.message.includes("script"));
  }
});
