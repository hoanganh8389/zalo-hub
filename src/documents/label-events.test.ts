/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:02 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B31 — label-event@1 (DR-2): diff theo trường, bỏ chữ tự do, không ném, giữ 400 ngày.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let E: typeof import("./label-events.js");
let Db: typeof import("../db/index.js");

before(async () => {
  dataDir = setupTestEnv();
  Db = await import("../db/index.js");
  E = await import("./label-events.js");
});
after(async () => {
  await Db.closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("PHASE-0.140 S140-B31 — cell_label_events", () => {
  it("cleanLabelDiff: giữ số / chuỗi ngắn / mảng ngắn / object phẳng; bỏ chuỗi > 300, object lồng, mục không phải cặp", () => {
    const d = E.bizcityCleanLabelDiff({
      amount: { before: 1320000, after: 1230000 },
      doc_type: { before: "bill", after: "invoice" },
      refs: { before: [], after: ["TC-1"] },
      party: { before: { name: "A", tax: "01" }, after: { name: "B", tax: "01" } },
      note: { before: "x".repeat(301), after: "ngắn" },
      deep: { before: { a: { b: 1 } }, after: null },
      junk: 5,
    });
    assert.deepEqual(Object.keys(d).sort(), ["amount", "doc_type", "party", "refs"]);
    assert.deepEqual(d.amount, { before: 1320000, after: 1230000 });
  });

  it("ghi rồi đọc lại theo tenant + subject (cũ trước); outcome lạ ⇒ không ghi, không ném", async () => {
    await E.bizcityRecordLabelEvent({ tenantId: 5, accountId: "a5", subjectRef: "TL-9", contract: "book-intent@1", outcome: "edit", diff: { amount: { before: 1, after: 2 }, memo: { before: "y".repeat(400), after: "z" } }, actorRole: "owner", model: "m", promptVersion: "deadbeef" });
    await E.bizcityRecordLabelEvent({ tenantId: 5, accountId: "a5", subjectRef: "TL-9", contract: "entry-meta@1.1", outcome: "ok", diff: {}, actorRole: "staff", model: "m", promptVersion: "deadbeef", at: "2026-10-25T10:00:00.000Z" });
    await E.bizcityRecordLabelEvent({ tenantId: 5, accountId: "a5", subjectRef: "TL-9", contract: "x", outcome: "maybe" as never, diff: {}, actorRole: "owner", model: "", promptVersion: "" });
    const list = await E.bizcityLabelEventsOf(5, "TL-9");
    assert.equal(list.length, 2);
    assert.equal(list[0]?.contract, "book-intent@1");
    assert.deepEqual(list[0]?.diff, { amount: { before: 1, after: 2 } });
    assert.equal(list[1]?.actorRole, "staff");
    assert.equal(list[1]?.at, "2026-10-25T10:00:00.000Z");
    assert.deepEqual(await E.bizcityLabelEventsOf(6, "TL-9"), []);
  });

  it("dọn: quá 400 ngày bị xoá", async () => {
    await E.bizcityRecordLabelEvent({ tenantId: 5, accountId: "a5", subjectRef: "TL-old", contract: "book-intent@1", outcome: "expire", diff: {}, actorRole: "owner", model: "", promptVersion: "", at: new Date(Date.now() - 401 * 86_400_000).toISOString() });
    assert.equal(await E.bizcityPruneLabelEvents(), 1);
    assert.equal((await E.bizcityLabelEventsOf(5, "TL-9")).length, 2);
  });
});
