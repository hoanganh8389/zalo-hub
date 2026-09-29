import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

/**
 * Journal bền của hàng gộp tin (S3): ghi trước, xoá sau; restart giữa batch
 * nạp lại được. Kiểm ghi/đọc/xoá, dòng JSON hỏng tự bị loại, và hằng
 * MAX_REPLAY_AGE_MS = 15 phút (quá tuổi chỉ ghi history, không trả lời).
 */
let dataDir: string;
let bj: typeof import("../middleware/batch-journal.js");
let db: typeof import("./index.js");

function tin(over: Partial<ParsedMessage> = {}): ParsedMessage {
  return {
    accountId: "acc-j",
    threadId: "th-1",
    threadType: 0 as ParsedMessage["threadType"],
    isGroup: false,
    senderId: "u-1",
    senderName: "Khách",
    text: "xin chào",
    images: [],
    ...over,
  } as ParsedMessage;
}

before(async () => {
  dataDir = setupTestEnv();
  bj = await import("../middleware/batch-journal.js");
  db = await import("./index.js");
});

after(async () => {
  await db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("batch-journal", () => {
  it("MAX_REPLAY_AGE_MS = 15 phút", () => {
    assert.equal(bj.MAX_REPLAY_AGE_MS, 15 * 60_000);
  });

  it("journalMessage trả id tăng dần; loadJournal trả đúng nội dung theo thứ tự", async () => {
    const id1 = await bj.journalMessage(tin({ text: "một" }));
    const id2 = await bj.journalMessage(tin({ text: "hai", threadId: "th-2", threadType: 1 as ParsedMessage["threadType"], isGroup: true }));
    assert.ok(id1 > 0);
    assert.ok(id2 > id1);
    assert.equal(await bj.countJournal(), 2);

    const rows = await bj.loadJournal();
    assert.equal(rows.length, 2);
    assert.equal(rows[0]!.id, id1);
    assert.equal(rows[0]!.accountId, "acc-j");
    assert.equal(rows[0]!.threadId, "th-1");
    assert.equal(rows[0]!.threadType, 0);
    assert.equal(rows[0]!.message.text, "một");
    assert.equal(rows[0]!.message.senderName, "Khách");
    assert.match(rows[0]!.createdAt, /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.equal(rows[1]!.threadId, "th-2");
    assert.equal(rows[1]!.threadType, 1);
    assert.equal(rows[1]!.message.isGroup, true);

    // tenant_id ghi kèm (account lạ = 0)
    const raw = await db.getDb().get<{ tenant_id: number }>("SELECT tenant_id FROM batch_journal WHERE id = ?", [id1]);
    assert.equal(Number(raw?.tenant_id), 0);

    await bj.clearJournal([id1, id2]);
    assert.equal(await bj.countJournal(), 0);
  });

  it("clearJournal bỏ qua null/0/âm và không lỗi khi rỗng", async () => {
    const id = await bj.journalMessage(tin());
    await bj.clearJournal([]);
    await bj.clearJournal([null, 0, -5]);
    assert.equal(await bj.countJournal(), 1);
    await bj.clearJournal([null, id]);
    assert.equal(await bj.countJournal(), 0);
  });

  it("clearJournalOfThread xoá đúng thread, trả số dòng", async () => {
    await bj.journalMessage(tin({ threadId: "th-a" }));
    await bj.journalMessage(tin({ threadId: "th-a" }));
    await bj.journalMessage(tin({ threadId: "th-b" }));
    assert.equal(await bj.clearJournalOfThread("acc-j", "th-a"), 2);
    assert.equal(await bj.clearJournalOfThread("acc-j", "th-a"), 0);
    const rows = await bj.loadJournal();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.threadId, "th-b");
    await bj.clearJournalOfThread("acc-j", "th-b");
  });

  it("dòng JSON hỏng bị loại khỏi kết quả và xoá luôn khỏi bảng", async () => {
    await db.getDb().run(
      "INSERT INTO batch_journal (tenant_id, account_id, thread_id, thread_type, message_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [0, "acc-j", "th-hong", 0, "{khong phai json", db.nowIso()],
    );
    const idTot = await bj.journalMessage(tin({ threadId: "th-tot" }));
    const rows = await bj.loadJournal();
    assert.deepEqual(
      rows.map((r) => r.threadId),
      ["th-tot"],
    );
    assert.equal(await bj.countJournal(), 1);
    await bj.clearJournal([idTot]);
  });

  it("journal giữ nguyên ParsedMessage (kể cả trường tuỳ chọn) để replay dựng lại y hệt", async () => {
    const msg = tin({ voiceUrl: "https://example.invalid/v.aac", documentFileName: "bao-gia.pdf" });
    const id = await bj.journalMessage(msg);
    const [row] = await bj.loadJournal();
    assert.deepEqual(row!.message, msg);
    await bj.clearJournal([id]);
  });
});
