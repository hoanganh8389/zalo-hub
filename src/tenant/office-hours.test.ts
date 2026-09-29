import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isWithinOfficeHours } from "./office-hours.js";
import type { OfficeHours } from "../config/account-store.js";

// Module thuần (luxon + type) - import tĩnh, không cần env.
const VN = "Asia/Ho_Chi_Minh";
/** Thứ Hai 2026-09-28 09:30 giờ VN (= 02:30Z) */
const monVn = (hhmm: string) => new Date(`2026-09-28T${hhmm}:00+07:00`);
const dayVn = (isoDate: string, hhmm: string) => new Date(`${isoDate}T${hhmm}:00+07:00`);

describe("isWithinOfficeHours", () => {
  it("không cấu hình hoặc enabled=false ⇒ luôn trực", () => {
    assert.equal(isWithinOfficeHours(null, monVn("03:00"), VN), true);
    assert.equal(isWithinOfficeHours(undefined, monVn("03:00"), VN), true);
    assert.equal(isWithinOfficeHours({ enabled: false, days: {} }, monVn("03:00"), VN), true);
  });

  it("enabled nhưng ngày không có khoảng ⇒ nghỉ cả ngày", () => {
    const oh: OfficeHours = { enabled: true, days: { tue: [["08:00", "17:00"]] } };
    assert.equal(isWithinOfficeHours(oh, monVn("10:00"), VN), false);
    assert.equal(isWithinOfficeHours({ enabled: true, days: {} }, monVn("10:00"), VN), false);
  });

  it("khoá ngày dạng số (0 = CN … 6 = T7) và tên (mon…sun, không phân biệt hoa thường, nhận 'Monday')", () => {
    const soo: OfficeHours = { enabled: true, days: { "1": [["08:00", "17:00"]] } };
    const ten: OfficeHours = { enabled: true, days: { MON: [["08:00", "17:00"]] } };
    const dai: OfficeHours = { enabled: true, days: { Monday: [["08:00", "17:00"]] } };
    for (const oh of [soo, ten, dai]) {
      assert.equal(isWithinOfficeHours(oh, monVn("08:00"), VN), true, "biên đầu tính vào");
      assert.equal(isWithinOfficeHours(oh, monVn("16:59"), VN), true);
      assert.equal(isWithinOfficeHours(oh, monVn("17:00"), VN), false, "biên cuối tính ra");
      assert.equal(isWithinOfficeHours(oh, monVn("07:59"), VN), false);
    }
    // Chủ nhật 2026-10-04 = 0 / sun
    const cn: OfficeHours = { enabled: true, days: { "0": [["09:00", "12:00"]], sun: [["14:00", "15:00"]] } };
    assert.equal(isWithinOfficeHours(cn, dayVn("2026-10-04", "10:00"), VN), true);
    assert.equal(isWithinOfficeHours(cn, dayVn("2026-10-04", "14:30"), VN), false, "khoá trùng ngày: lấy khoá đầu tiên khớp");
    assert.equal(isWithinOfficeHours({ enabled: true, days: { sat: [["09:00", "12:00"]] } }, dayVn("2026-10-03", "10:00"), VN), true);
  });

  it("nhiều khoảng trong ngày, giờ 1 chữ số, khoảng hỏng bị bỏ qua", () => {
    const oh: OfficeHours = { enabled: true, days: { mon: [["8:00", "11:30"], ["13:30", "17:00"], ["hong", "x"], ["25:00", "26:00"]] } };
    assert.equal(isWithinOfficeHours(oh, monVn("09:00"), VN), true);
    assert.equal(isWithinOfficeHours(oh, monVn("12:00"), VN), false);
    assert.equal(isWithinOfficeHours(oh, monVn("13:30"), VN), true);
    assert.equal(isWithinOfficeHours(oh, monVn("18:00"), VN), false);
    // days không phải mảng ⇒ bỏ qua
    assert.equal(isWithinOfficeHours({ enabled: true, days: { mon: "08:00-17:00" as never } }, monVn("09:00"), VN), false);
  });

  it("khoảng qua đêm 22:00–02:00: tối hôm đó và rạng sáng hôm sau đều trực", () => {
    const oh: OfficeHours = { enabled: true, days: { mon: [["22:00", "02:00"]] } };
    assert.equal(isWithinOfficeHours(oh, monVn("21:59"), VN), false);
    assert.equal(isWithinOfficeHours(oh, monVn("22:00"), VN), true);
    assert.equal(isWithinOfficeHours(oh, monVn("23:59"), VN), true);
    // Thứ Ba rạng sáng - hôm qua (T2) có khoảng qua đêm
    assert.equal(isWithinOfficeHours(oh, dayVn("2026-09-29", "01:59"), VN), true);
    assert.equal(isWithinOfficeHours(oh, dayVn("2026-09-29", "02:00"), VN), false);
    assert.equal(isWithinOfficeHours(oh, dayVn("2026-09-29", "22:30"), VN), false, "T3 không có khoảng riêng");
    // Chủ nhật → Thứ Hai (quay vòng tuần)
    const cn: OfficeHours = { enabled: true, days: { sun: [["23:00", "01:00"]] } };
    assert.equal(isWithinOfficeHours(cn, monVn("00:30"), VN), true);
  });

  it("timezone của cấu hình thắng defaultZone; zone hỏng ⇒ coi như trực", () => {
    const oh: OfficeHours = { enabled: true, days: { mon: [["08:00", "17:00"]] }, timezone: "Asia/Tokyo" };
    // 09:30 VN = 11:30 Tokyo ⇒ trực; 16:00 VN = 18:00 Tokyo ⇒ nghỉ
    assert.equal(isWithinOfficeHours(oh, monVn("09:30"), VN), true);
    assert.equal(isWithinOfficeHours(oh, monVn("16:00"), VN), false);
    // Không timezone ⇒ theo defaultZone: 16:00 VN = 09:00Z ⇒ với UTC vẫn trực, với Tokyo (18:00) nghỉ
    const khong: OfficeHours = { enabled: true, days: { mon: [["08:00", "17:00"]] } };
    assert.equal(isWithinOfficeHours(khong, monVn("16:00"), "UTC"), true);
    assert.equal(isWithinOfficeHours(khong, monVn("16:00"), "Asia/Tokyo"), false);
    // Đổi ngày theo zone: 2026-09-28 06:00 VN = CN 23:00Z ⇒ với UTC là Chủ nhật
    assert.equal(isWithinOfficeHours({ enabled: true, days: { sun: [["22:00", "23:59"]] } }, monVn("06:00"), "UTC"), true);
    assert.equal(isWithinOfficeHours({ enabled: true, days: { mon: [["08:00", "17:00"]] }, timezone: "Mars/Olympus" }, monVn("03:00"), VN), true);
  });
});
