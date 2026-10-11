import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let counters: typeof import("./counters.js");
let database: typeof import("../../conversation/database.js");

const TZ = "Asia/Ho_Chi_Minh";
const NOW = new Date("2026-09-30T09:00:00Z");

before(async () => {
  dataDir = setupTestEnv();
  counters = await import("./counters.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("tenant usage counters (Z3, bền qua restart)", () => {
  it("UPSERT cộng dồn units/requests/errors, không GHI ĐÈ", async () => {
    await counters.addUnits({ tenantId: 1, tool: "create_image", units: 1, isError: false, now: NOW, tz: TZ });
    await counters.addUnits({ tenantId: 1, tool: "create_image", units: 1, isError: false, now: NOW, tz: TZ });
    await counters.addUnits({ tenantId: 1, tool: "create_image", units: 0, isError: true, now: NOW, tz: TZ });
    const used = await counters.unitsToday(1, "create_image", NOW, TZ);
    assert.equal(used, 2, "2 lần units=1 cộng dồn, lần lỗi units=0 không cộng thêm");
  });

  it("giả lập restart (đóng/mở lại DB) vẫn đọc đúng - dữ liệu ở DB, không phải RAM", async () => {
    await counters.addUnits({ tenantId: 2, tool: "stt", units: 5.5, isError: false, now: NOW, tz: TZ });
    await counters.addUnits({ tenantId: 2, tool: "stt", units: 3.25, isError: false, now: NOW, tz: TZ });
    counters.resetUnitsCache(); // mô phỏng tiến trình mới - RAM trống, chỉ còn DB
    const used = await counters.unitsToday(2, "stt", NOW, TZ);
    assert.equal(used, 8.75);
  });

  it("khác tool hoặc khác tenant thì đếm riêng, không lẫn", async () => {
    await counters.addUnits({ tenantId: 3, tool: "web_search", units: 10, isError: false, now: NOW, tz: TZ });
    await counters.addUnits({ tenantId: 3, tool: "create_voice", units: 4, isError: false, now: NOW, tz: TZ });
    await counters.addUnits({ tenantId: 4, tool: "web_search", units: 1, isError: false, now: NOW, tz: TZ });
    assert.equal(await counters.unitsToday(3, "web_search", NOW, TZ), 10);
    assert.equal(await counters.unitsToday(3, "create_voice", NOW, TZ), 4);
    assert.equal(await counters.unitsToday(4, "web_search", NOW, TZ), 1);
  });

  it("chưa có dòng nào ⇒ 0, không lỗi", async () => {
    assert.equal(await counters.unitsToday(999, "create_image", NOW, TZ), 0);
  });

  it("ngày khác nhau (theo tz) đếm riêng - qua nửa đêm VN là ngày mới", async () => {
    const beforeMidnight = new Date("2026-09-29T16:59:00Z"); // 23:59 VN 29/9
    const afterMidnight = new Date("2026-09-29T17:01:00Z"); // 00:01 VN 30/9
    await counters.addUnits({ tenantId: 5, tool: "create_image", units: 1, isError: false, now: beforeMidnight, tz: TZ });
    await counters.addUnits({ tenantId: 5, tool: "create_image", units: 1, isError: false, now: afterMidnight, tz: TZ });
    assert.equal(await counters.unitsToday(5, "create_image", beforeMidnight, TZ), 1);
    assert.equal(await counters.unitsToday(5, "create_image", afterMidnight, TZ), 1);
  });
});
