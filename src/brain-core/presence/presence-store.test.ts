import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let presence: typeof import("./presence-store.js");
let accounts: typeof import("../../config/account-store.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  presence = await import("./presence-store.js");
  accounts = await import("../../config/account-store.js");
  database = await import("../../conversation/database.js");
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("presence-store (Z5)", () => {
  it("markPresence: mở khoảng mới, cùng trạng thái lần 2 ⇒ vẫn 1 khoảng (không nhân đôi)", async () => {
    await presence.markPresence("acc-a", 0, "up", "2026-09-30T00:00:00Z");
    await presence.markPresence("acc-a", 0, "up", "2026-09-30T00:05:00Z");
    const rows = await presence.listPresenceIntervals("acc-a", "2026-09-29T00:00:00Z", "2026-10-01T00:00:00Z");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.until, null);
  });

  it("markPresence: đổi trạng thái ⇒ đóng khoảng cũ, mở khoảng mới", async () => {
    await presence.markPresence("acc-b", 0, "up", "2026-09-30T00:00:00Z");
    await presence.markPresence("acc-b", 0, "down", "2026-09-30T01:00:00Z");
    const rows = await presence.listPresenceIntervals("acc-b", "2026-09-29T00:00:00Z", "2026-10-01T00:00:00Z");
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.state, "up");
    assert.equal(rows[0]!.until, "2026-09-30T01:00:00Z");
    assert.equal(rows[1]!.state, "down");
    assert.equal(rows[1]!.until, null);
  });

  it("closeGapOnBoot: không có khoảng nào mở (chưa ai markPresence bao giờ) ⇒ không đổi gì, không lỗi", async () => {
    await presence.closeGapOnBoot("2026-09-30T00:30:00Z");
    const rows = await presence.listPresenceIntervals("acc-never-touched", "2020-01-01T00:00:00Z", "2030-01-01T00:00:00Z");
    assert.deepEqual(rows, []);
  });

  // PHẢI chạy TRƯỚC test ghi heartbeat bên dưới - `presence_heartbeat_at` là khoá cấu hình
  // TOÀN CELL (runtime_settings), không theo account, nên thứ tự test quyết định "đã từng
  // có heartbeat chưa" trong toàn bộ file này.
  it("closeGapOnBoot: chưa có heartbeat nào (lần đầu) ⇒ chỉ đóng tại since, không chèn unknown", async () => {
    await presence.markPresence("acc-d", 0, "down", "2026-09-30T00:00:00Z");
    await presence.closeGapOnBoot("2026-09-30T00:30:00Z");
    const rows = await presence.listPresenceIntervals("acc-d", "2026-09-29T00:00:00Z", "2026-10-01T00:00:00Z");
    assert.equal(rows.length, 1, "không chèn khoảng unknown khi chưa từng có heartbeat");
    assert.equal(rows[0]!.until, "2026-09-30T00:00:00Z");
  });

  it("closeGapOnBoot: khoảng mở từ lần chạy trước bị đóng tại heartbeat cuối, chèn khoảng unknown tới now", async () => {
    await presence.markPresence("acc-c", 0, "up", "2026-09-30T00:00:00Z");
    await presence.recordPresenceHeartbeat("2026-09-30T00:10:00Z");
    // Giả lập crash: không có markPresence "down" nào - khoảng "up" vẫn còn mở khi boot lại
    await presence.closeGapOnBoot("2026-09-30T00:30:00Z");
    const rows = await presence.listPresenceIntervals("acc-c", "2026-09-29T00:00:00Z", "2026-10-01T00:00:00Z");
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.state, "up");
    assert.equal(rows[0]!.until, "2026-09-30T00:10:00Z", "đóng tại heartbeat cuối, không phải tại lúc boot");
    assert.equal(rows[1]!.state, "unknown");
    assert.equal(rows[1]!.since, "2026-09-30T00:10:00Z");
    assert.equal(rows[1]!.until, "2026-09-30T00:30:00Z");
  });

  it("móc setAccountStatus (account-store.ts): connected ⇒ up, mọi trạng thái khác ⇒ down", async () => {
    await accounts.createAccount({ id: "acc-hook", label: "Hook", tenantId: 0 });
    await accounts.setAccountStatus("acc-hook", "pending_qr");
    await accounts.setAccountStatus("acc-hook", "connected", "zalo-uid-1");
    await accounts.setAccountStatus("acc-hook", "expired");
    const rows = await presence.listPresenceIntervals("acc-hook", "2020-01-01T00:00:00Z", "2030-01-01T00:00:00Z");
    assert.deepEqual(rows.map((r) => r.state), ["down", "up", "down"]);
  });

  it("listPresenceIntervals cắt đúng cửa sổ (không kéo khoảng ngoài phạm vi)", async () => {
    await presence.markPresence("acc-f", 0, "up", "2026-01-01T00:00:00Z");
    await presence.markPresence("acc-f", 0, "down", "2026-06-01T00:00:00Z");
    const rows = await presence.listPresenceIntervals("acc-f", "2026-09-01T00:00:00Z", "2026-10-01T00:00:00Z");
    assert.equal(rows.length, 1, "chỉ khoảng down (đang mở, phủ tới cửa sổ) mới nằm trong 09/2026");
    assert.equal(rows[0]!.state, "down");
  });

  it("markPresence ghi đúng tenant_id truyền vào (đi cùng markPresence, không đọc lại DB)", async () => {
    await presence.markPresence("acc-tenant", 42, "up", "2026-09-30T00:00:00Z");
    const rows = await presence.listPresenceIntervals("acc-tenant", "2026-09-29T00:00:00Z", "2026-10-01T00:00:00Z");
    assert.equal(rows[0]!.tenantId, 42);
  });
});
