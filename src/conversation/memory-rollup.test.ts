/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-08 02:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-MEM-3/4/5 — prompt theo tầng, cuộn lên L1, cuộn gọn thay vì xoá trắng, dấu vết người
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let rollup: typeof import("./memory-rollup.js");
let store: typeof import("./memory-ladder-store.js");
let threads: typeof import("./thread-store.js");
let summarizer: typeof import("./thread-summarizer.js");
let retention: typeof import("./history-retention.js");
let database: typeof import("./database.js");
let db: typeof import("../db/index.js");
const ACC = "1711111111111";

before(async () => {
  dataDir = setupTestEnv({ HISTORY_RETENTION_DAYS: "14" });
  rollup = await import("./memory-rollup.js");
  store = await import("./memory-ladder-store.js");
  threads = await import("./thread-store.js");
  summarizer = await import("./thread-summarizer.js");
  retention = await import("./history-retention.js");
  database = await import("./database.js");
  db = await import("../db/index.js");
  await db.getDb().run("INSERT INTO accounts (id, label, agent_id, tenant_id, created_at) VALUES (?, ?, ?, ?, ?)", [ACC, "Số thử", "t123:default", 123, new Date().toISOString()]);
  const reg = await import("../tenant/tenant-registry.js");
  await reg.loadTenantRegistry();
});
after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("prompt theo tầng (S94-MEM-3, D94-33)", () => {
  const backlog = [{ id: 1, role: "user", sender_name: "Lan", content: "nhóm mình mở cửa mấy giờ?" }];
  it("prompt nhóm nói về mục đích nhóm, ai hỏi gì, không ghi SĐT; prompt 1-1 giữ như cũ", () => {
    const g = summarizer.buildSummaryPrompt("", backlog, "group");
    assert.match(g, /NHÓM chat Zalo/);
    assert.match(g, /mục đích nhóm · ai hay hỏi gì/);
    assert.match(g, /KHÔNG ghi số điện thoại, email, địa chỉ/);
    const d = summarizer.buildSummaryPrompt("", backlog);
    assert.match(d, /cuộc hội thoại Zalo dài/);
    assert.ok(!d.includes("NHÓM"));
  });
  it("prompt kênh gộp L1 cũ + các tóm tắt đổi, không liệt kê tên khách", () => {
    const p = summarizer.buildChannelSummaryPrompt("Số bán hàng chính.", [{ kind: "dm", name: "Khách A", summary: "hỏi size M" }, { kind: "group", name: "Nhóm CSKH", summary: "quyết định mở 8h" }]);
    assert.match(p, /TÓM TẮT KÊNH HIỆN TẠI:\nSố bán hàng chính\./);
    assert.match(p, /1\. \[chat riêng · Khách A\] hỏi size M/);
    assert.match(p, /2\. \[nhóm · Nhóm CSKH\] quyết định mở 8h/);
    assert.match(p, /Không ghi tên riêng của khách/);
    assert.match(summarizer.buildCompactSummaryPrompt("x", "group"), /nhóm chat.*400 ký tự/);
  });
});

describe("cuộn lên L1 + cuộn gọn + dấu vết người (S94-MEM-4/5)", () => {
  it("rollup: không có thread đổi ⇒ không gọi model; có ⇒ 1 lời gọi, L1 có as_of; lần hai trong ngày (ít thread) ⇒ không gọi", async () => {
    let calls = 0;
    const gen = async (prompt: string) => {
      calls++;
      return prompt.includes("KÊNH") ? "Kênh bán hàng: khách hỏi size và lịch giao." : "x";
    };
    assert.deepEqual(await rollup.bizcityRollupChannel(ACC, gen), { rolled: false, parts: 0 });
    assert.equal(calls, 0);
    await threads.recordThreadActivity({ accountId: ACC, threadId: "8123456789", threadType: 0, displayName: "Khách A", lastSenderName: "Khách A" });
    await threads.setThreadSummary(ACC, "8123456789", "Khách A hỏi size M.", 5);
    const r = await rollup.bizcityRollupChannel(ACC, gen);
    assert.deepEqual(r, { rolled: true, parts: 1 });
    assert.equal(calls, 1);
    const l1 = await store.bizcityGetSummary(ACC, "channel", ACC);
    assert.equal(l1?.summary, "Kênh bán hàng: khách hỏi size và lịch giao.");
    assert.ok(l1?.asOf);
    await threads.recordThreadActivity({ accountId: ACC, threadId: "8123456780", threadType: 0, displayName: "Khách B", lastSenderName: "Khách B" });
    await threads.setThreadSummary(ACC, "8123456780", "Khách B hỏi giá.", 5);
    const again = await rollup.bizcityRollupChannel(ACC, gen);
    assert.equal(again.rolled, false, "chưa tới ngày, chưa đủ 20 thread đổi");
    assert.equal(calls, 1);
    assert.equal((await rollup.bizcityRollupChannel(ACC, gen, { force: true })).rolled, true);
  });

  it("thread im lặng quá hạn: tóm tắt KHÔNG bị xoá trắng - cuộn gọn vào memory_summaries (as_of = lúc im), rồi mới dọn threads.summary (D94-32)", async () => {
    const old = new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString();
    await threads.recordThreadActivity({ accountId: ACC, threadId: "9123456789", threadType: 1, displayName: "Nhóm CSKH", lastSenderName: "Lan" });
    const longSummary = Array.from({ length: 30 }, (_, i) => `Việc ${i} của nhóm đã bàn.`).join(" ");
    await threads.setThreadSummary(ACC, "9123456789", longSummary, 9);
    await db.getDb().run("UPDATE threads SET last_message_at = ? WHERE account_id = ? AND thread_id = ?", [old, ACC, "9123456789"]);
    const r = await retention.pruneExpiredTenantHistory(Date.now(), async () => "Nhóm CSKH: còn việc 28, 29 chờ.");
    assert.ok(r.summaries >= 1);
    const live = await threads.getThreadSummary(ACC, "9123456789");
    assert.equal(live.summary, "", "cửa sổ đã dọn");
    const kept = await store.bizcityGetSummary(ACC, "group", "9123456789");
    assert.equal(kept?.summary, "Nhóm CSKH: còn việc 28, 29 chờ.");
    assert.equal(kept?.asOf, old);
    // không generator ⇒ cắt theo câu, vẫn giữ
    await threads.recordThreadActivity({ accountId: ACC, threadId: "8123456700", threadType: 0, displayName: "Khách C", lastSenderName: "Khách C" });
    await threads.setThreadSummary(ACC, "8123456700", longSummary, 9);
    await db.getDb().run("UPDATE threads SET last_message_at = ? WHERE account_id = ? AND thread_id = ?", [old, ACC, "8123456700"]);
    await retention.pruneExpiredTenantHistory(Date.now());
    const c = await store.bizcityGetSummary(ACC, "thread", "8123456700");
    assert.ok(c && c.summary.length > 0 && [...c.summary].length <= 400);
  });

  it("dấu vết người: tên gọi · vai · kênh đã gặp gộp dần · không LLM; không đổi ⇒ không ghi lại", async () => {
    await rollup.bizcityPutPersonTrace(ACC, "zalo:8123456789", { name: "Khách A", role: "customer", platform: "web", now: new Date("2026-10-01T00:00:00Z") });
    await rollup.bizcityPutPersonTrace(ACC, "zalo:8123456789", { role: "customer", platform: "zalo", now: new Date("2026-10-07T00:00:00Z") });
    const p = await store.bizcityGetSummary(ACC, "person", "zalo:8123456789");
    assert.equal(p?.summary, "Tên gọi: Khách A · vai: khách · kênh đã gặp: web, zalo · lần cuối: 2026-10-07");
    assert.ok([...p!.summary].length <= 300);
    const before = p!.updatedAt;
    await rollup.bizcityPutPersonTrace(ACC, "zalo:8123456789", { name: "Khách A", role: "customer", platform: "zalo", now: new Date("2026-10-07T00:00:00Z") });
    assert.equal((await store.bizcityGetSummary(ACC, "person", "zalo:8123456789"))?.updatedAt, before, "không đổi ⇒ không ghi");
    await rollup.bizcityPutPersonTrace(ACC, "", { role: "owner", platform: "zalo" });
  });

  // [2026-10-08 07:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-G-12 (Q94-8) — thành viên nhóm: chỉ tên gọi + vai, không SĐT (CRM tự xin số sau)
  it("G-12: tên hiển thị kèm số điện thoại ⇒ L4 chỉ giữ tên, không còn dãy số", async () => {
    assert.equal(rollup.bizcityNameWithoutPhone("Lan 0901 234 567"), "Lan");
    assert.equal(rollup.bizcityNameWithoutPhone("+84 901.234.567 - Chị Hoa"), "Chị Hoa");
    assert.equal(rollup.bizcityNameWithoutPhone("Shop 24h"), "Shop 24h", "số ngắn không phải SĐT thì giữ");
    assert.equal(rollup.bizcityNameWithoutPhone("0901234567"), "");
    await rollup.bizcityPutPersonTrace(ACC, "zalo:8999999999", { name: "Anh Ba (0912-345-678)", role: "customer", platform: "zalo", now: new Date("2026-10-08T00:00:00Z") });
    const p = await store.bizcityGetSummary(ACC, "person", "zalo:8999999999");
    assert.equal(p?.summary, "Tên gọi: Anh Ba · vai: khách · kênh đã gặp: zalo · lần cuối: 2026-10-08");
    assert.doesNotMatch(p!.summary, /\d{3}[\s.\-]?\d{3}/);
  });
});
