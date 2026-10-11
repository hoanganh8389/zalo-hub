import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let spend: typeof import("./spend-counter.js");
let database: typeof import("../../conversation/database.js");

const SNAP_AT = "2026-09-30T08:00:00Z";

before(async () => {
  dataDir = setupTestEnv();
  spend = await import("./spend-counter.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(() => {
  spend.resetSpendCounters();
});

/** DB nhỏ - đợi ghi nền kịp trước khi đọc lại (persist() không await được từ addSpend/resetSpend đồng bộ) */
const tick = () => new Promise((r) => setTimeout(r, 20));

describe("spend-counter (Z3, bền qua restart)", () => {
  it("addSpend cộng dồn trong RAM ngay lập tức (đồng bộ)", () => {
    spend.resetSpend(1, SNAP_AT);
    spend.addSpend(1, 0.5);
    spend.addSpend(1, 0.25);
    assert.equal(spend.spentSince(1, SNAP_AT), 0.75);
  });

  it("khởi động lại (reset RAM + cache 'đã nạp') vẫn đọc đúng chi tiêu từ DB", async () => {
    spend.resetSpend(2, SNAP_AT);
    spend.addSpend(2, 1.2);
    await tick(); // đợi ghi nền vào tenant_spend
    spend.resetSpendCounters(); // mô phỏng restart - RAM trống, chưa "nạp" tenant nào
    const restored = await spend.hydrateSpend(2, SNAP_AT);
    assert.equal(restored, 1.2);
    assert.equal(spend.spentSince(2, SNAP_AT), 1.2, "spentSince đồng bộ đọc đúng sau hydrateSpend");
  });

  it("hydrateSpend chỉ đọc DB LẦN ĐẦU cho mỗi tenant trong tiến trình - lần sau đọc RAM", async () => {
    spend.resetSpend(3, SNAP_AT);
    spend.addSpend(3, 2.0);
    await tick();
    const first = await spend.hydrateSpend(3, SNAP_AT);
    assert.equal(first, 2.0);
    // Cộng thêm SAU khi đã "nạp" - hydrateSpend lần 2 phải thấy giá trị RAM mới nhất, không phải bản DB cũ tại thời điểm nạp
    spend.addSpend(3, 0.5);
    const second = await spend.hydrateSpend(3, SNAP_AT);
    assert.equal(second, 2.5);
  });

  it("snapshot đổi (updated_at khác) ⇒ đếm lại từ 0, bản cũ không lẫn vào bản mới", () => {
    spend.resetSpend(4, SNAP_AT);
    spend.addSpend(4, 3.0);
    assert.equal(spend.spentSince(4, SNAP_AT), 3.0);
    const nextSnapAt = "2026-10-01T08:00:00Z";
    spend.resetSpend(4, nextSnapAt);
    assert.equal(spend.spentSince(4, nextSnapAt), 0);
    assert.equal(spend.spentSince(4, SNAP_AT), 0, "hỏi theo updated_at cũ sau khi đã reset sang bản mới ⇒ 0, không phải giá trị cũ");
  });

  it("tenant chưa từng addSpend/resetSpend ⇒ spentSince 0, không lỗi", () => {
    assert.equal(spend.spentSince(999, SNAP_AT), 0);
  });

  it("hydrateSpend cho tenant chưa từng ghi gì ⇒ 0", async () => {
    assert.equal(await spend.hydrateSpend(998, SNAP_AT), 0);
  });
});
