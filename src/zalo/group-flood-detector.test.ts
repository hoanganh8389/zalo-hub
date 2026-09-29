import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Thuần logic (không chạm mạng), nhưng `getTuning` chạm DB nên vẫn phải
 * `setupTestEnv()` trước rồi mới `await import()` động.
 *
 * Ngưỡng test: 3 tin/10 giây, cooldown 1 phút - đủ nhỏ để test đếm tay chính
 * xác mà không cần chờ thời gian thật (mọi `now` đều TRUYỀN TAY).
 */

let dataDir: string;
let detector: typeof import("./group-flood-detector.js");
let database: typeof import("../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv({
    GROUP_FLOOD_MSG_THRESHOLD: "3",
    GROUP_FLOOD_WINDOW_SECONDS: "10",
    GROUP_FLOOD_ALERT_COOLDOWN_MINUTES: "1",
  });
  detector = await import("./group-flood-detector.js");
  database = await import("../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  detector._resetGroupFloodState();
});

const KEY = { accountId: "acc-1", threadId: "t-1", senderId: "u-1" };
const T0 = 1_000_000;

describe("recordAndCheckFlood - ngưỡng nhịp gửi", () => {
  it("chưa đủ ngưỡng (2/3 tin) -> isFlood=false", async () => {
    detector.recordAndCheckFlood(KEY, "xin chào", T0);
    const ra = detector.recordAndCheckFlood(KEY, "khác 1 xíu", T0 + 100);
    assert.equal(ra.isFlood, false);
    assert.equal(ra.count, 2);
  });

  it("đủ ngưỡng (3/3 tin trong cửa sổ) -> isFlood=true", async () => {
    detector.recordAndCheckFlood(KEY, "a", T0);
    detector.recordAndCheckFlood(KEY, "b", T0 + 100);
    const ra = detector.recordAndCheckFlood(KEY, "c", T0 + 200);
    assert.equal(ra.isFlood, true);
    assert.equal(ra.count, 3);
  });

  it("cửa sổ trượt - tin cũ hơn 10s rơi khỏi cửa sổ, không cộng dồn vô hạn", async () => {
    detector.recordAndCheckFlood(KEY, "a", T0);
    detector.recordAndCheckFlood(KEY, "b", T0 + 1_000);
    // Tin thứ 3 tới sau 11 giây - 2 tin đầu đã rơi khỏi cửa sổ 10s
    const ra = detector.recordAndCheckFlood(KEY, "c", T0 + 11_000);
    assert.equal(ra.count, 1);
    assert.equal(ra.isFlood, false);
  });

  it("người KHÁC hoặc nhóm KHÁC không cộng chung bộ đếm", async () => {
    detector.recordAndCheckFlood(KEY, "a", T0);
    detector.recordAndCheckFlood(KEY, "b", T0 + 100);
    const raNguoiKhac = detector.recordAndCheckFlood({ ...KEY, senderId: "u-2" }, "c", T0 + 200);
    assert.equal(raNguoiKhac.count, 1, "sender khác phải có bộ đếm riêng");
  });
});

describe("recordAndCheckFlood - lặp nội dung (isRepeatingContent)", () => {
  it("nội dung khác nhau hoàn toàn -> isRepeatingContent=false dù đủ ngưỡng", async () => {
    detector.recordAndCheckFlood(KEY, "hôm nay trời đẹp quá", T0);
    detector.recordAndCheckFlood(KEY, "tôi vừa ăn cơm xong", T0 + 100);
    const ra = detector.recordAndCheckFlood(KEY, "ai muốn đi chơi không nhỉ", T0 + 200);
    assert.equal(ra.isFlood, true);
    assert.equal(ra.isRepeatingContent, false);
  });

  it("lặp NGUYÊN VĂN phần đầu, chỉ đổi đuôi (đúng kiểu bot rác thật) -> isRepeatingContent=true", async () => {
    detector.recordAndCheckFlood(KEY, "Đã ghi nhận tin nhắn: Xin chào 1", T0);
    detector.recordAndCheckFlood(KEY, "Đã ghi nhận tin nhắn: Xin chào 2", T0 + 100);
    const ra = detector.recordAndCheckFlood(KEY, "Đã ghi nhận tin nhắn: Xin chào 3", T0 + 200);
    assert.equal(ra.isRepeatingContent, true);
  });

  it("chỉ 1 tin trong cửa sổ (chưa có cặp để so) -> isRepeatingContent=false", async () => {
    const ra = detector.recordAndCheckFlood(KEY, "một mình", T0);
    assert.equal(ra.isRepeatingContent, false);
  });
});

describe("cooldown - markHandled", () => {
  it("chưa markHandled -> onCooldown luôn false", async () => {
    const ra = detector.recordAndCheckFlood(KEY, "a", T0);
    assert.equal(ra.onCooldown, false);
  });

  it("sau markHandled, tin tới trong vòng cooldown -> onCooldown=true", async () => {
    detector.markHandled(KEY, T0);
    const ra = detector.recordAndCheckFlood(KEY, "a", T0 + 1000); // 1 giây sau, cooldown 1 phút chưa hết
    assert.equal(ra.onCooldown, true);
  });

  it("hết cooldown (qua 1 phút) -> onCooldown=false trở lại", async () => {
    detector.markHandled(KEY, T0);
    const ra = detector.recordAndCheckFlood(KEY, "a", T0 + 61_000);
    assert.equal(ra.onCooldown, false);
  });

  it("cooldown chỉ áp cho ĐÚNG cặp (thread, sender) - người khác không bị vạ lây", async () => {
    detector.markHandled(KEY, T0);
    const ra = detector.recordAndCheckFlood({ ...KEY, senderId: "u-2" }, "a", T0 + 1000);
    assert.equal(ra.onCooldown, false);
  });
});
