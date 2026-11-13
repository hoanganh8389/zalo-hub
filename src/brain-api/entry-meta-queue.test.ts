/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 — the read-at-save queue: ≤ 3 at once, one job per key (24 h), daily cap per number per kind,
// ENTRY_META_DAILY_MAX parsing (0 = off), a throwing job never stops the queue; and the receipt ⇒ items mapping (TL- only, image vs document hint).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupTestEnv } from "../shared/test-env-setup.js";

// [2026-10-25] the queue reads ENTRY_META_DAILY_MAX from the dashboard tuning (config/env) ⇒ test env first, import after
setupTestEnv();
const { createEntryMetaQueue, entryMetaDailyMax, ENTRY_META_CONCURRENCY } = await import("./entry-meta-queue.js");

setupTestEnv();
const { entryMetaItemsOf, bizcityQueueEntryMeta, resetEntryMetaQueueForTest } = await import("./entry-meta-receipt.js");

const deferred = () => {
  let release!: () => void;
  const p = new Promise<void>((r) => (release = r));
  return { p, release };
};

describe("entry-meta queue", () => {
  it("never more than 3 jobs at once; the rest wait and all finish", async () => {
    let running = 0;
    let peak = 0;
    const gates: (() => void)[] = [];
    const q = createEntryMetaQueue<number>(async () => {
      running++;
      peak = Math.max(peak, running);
      const d = deferred();
      gates.push(d.release);
      await d.p;
      running--;
    }, { dailyMax: () => 100 });
    for (let i = 0; i < 7; i++) assert.equal(q.push(`k${i}`, "acc|image", i), "queued");
    assert.equal(q.stats().running, ENTRY_META_CONCURRENCY);
    assert.equal(q.stats().waiting, 4);
    while (gates.length || q.stats().running) {
      const g = gates.shift();
      if (g) g();
      await new Promise((r) => setImmediate(r));
    }
    await q.idle();
    assert.equal(peak, 3);
  });

  it("same key within 24 h ⇒ duplicate; after 24 h ⇒ queued again", async () => {
    let t = Date.parse("2026-10-24T08:00:00Z");
    const q = createEntryMetaQueue<number>(async () => {}, { dailyMax: () => 100, now: () => new Date(t) });
    assert.equal(q.push("7|TL-1", "acc|image", 1), "queued");
    assert.equal(q.push("7|TL-1", "acc|image", 1), "duplicate");
    t += 25 * 3600_000;
    assert.equal(q.push("7|TL-1", "acc|image", 1), "queued");
    await q.idle();
  });

  it("daily cap per number per kind; a new day resets it; 0 ⇒ off; a throwing job does not stop the queue", async () => {
    let t = new Date(2026, 9, 24, 9, 0, 0).getTime();
    let ran = 0;
    const q = createEntryMetaQueue<number>(async (n) => {
      ran++;
      if (n === 0) throw new Error("boom");
    }, { dailyMax: () => 2, now: () => new Date(t) });
    assert.equal(q.push("a", "acc|image", 0), "queued");
    assert.equal(q.push("b", "acc|image", 1), "queued");
    assert.equal(q.push("c", "acc|image", 2), "capped");
    assert.equal(q.push("d", "acc|document", 3), "queued", "documents have their own cap");
    assert.equal(q.push("e", "acc2|image", 4), "queued", "another number has its own cap");
    t += 24 * 3600_000;
    assert.equal(q.push("c", "acc|image", 2), "queued");
    await q.idle();
    assert.equal(ran, 5);
    const off = createEntryMetaQueue<number>(async () => {}, { dailyMax: () => 0 });
    assert.equal(off.push("x", "acc|image", 1), "off");
  });

  it("ENTRY_META_DAILY_MAX: unset / bad ⇒ 200, 0 ⇒ off, capped at 5000", () => {
    assert.equal(entryMetaDailyMax(undefined), 200);
    assert.equal(entryMetaDailyMax(""), 200);
    assert.equal(entryMetaDailyMax("abc"), 200);
    assert.equal(entryMetaDailyMax("-1"), 200);
    assert.equal(entryMetaDailyMax("0"), 0);
    assert.equal(entryMetaDailyMax("50"), 50);
    assert.equal(entryMetaDailyMax("99999"), 5000);
  });
});

describe("receipt ⇒ read-at-save items", () => {
  it("TL- codes only, de-duplicated, image by kind label or extension, register rows first", () => {
    const items = entryMetaItemsOf({
      register_rows: [
        { doc_code: "TL-10", file_name: "IMG_001.jpg", kind_label: "Ảnh" },
        { doc_code: "tl-11", file_name: "hop-dong.pdf", kind_label: "Hợp đồng" },
        { doc_code: "JE-3", file_name: "x.txt" },
        { doc_code: "TL-10", file_name: "IMG_001.jpg" },
      ],
      summarize: [{ doc_code: "TL-11", title: "hop-dong.pdf" }, { doc_code: "TL-12", title: "ghi-chu.docx" }],
    });
    assert.deepEqual(items, [
      { ref: "TL-10", title: "IMG_001.jpg", kind: "image" },
      { ref: "TL-11", title: "hop-dong.pdf", kind: "document" },
      { ref: "TL-12", title: "ghi-chu.docx", kind: "document" },
    ]);
  });

  it("the hook queues one job per code (tenant + ref key, number + kind cap) and does nothing without MCP", async () => {
    const seen: string[] = [];
    const q = createEntryMetaQueue<{ ref: string; scope: { turnId: string } }>(async (j) => void seen.push(`${j.ref}:${j.scope.turnId}`), { dailyMax: () => 1 });
    resetEntryMetaQueueForTest({}, q as never, () => true);
    const scope = { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "sb-1" };
    const res = bizcityQueueEntryMeta({ register_rows: [{ doc_code: "TL-1", file_name: "a.png" }, { doc_code: "TL-2", file_name: "b.png" }, { doc_code: "TL-3", file_name: "c.pdf" }] }, scope, { accountId: "100001", threadId: "u1" });
    assert.deepEqual(res, { "TL-1": "queued", "TL-2": "capped", "TL-3": "queued" });
    await q.idle();
    assert.deepEqual(seen.sort(), ["TL-1:em-TL-1", "TL-3:em-TL-3"], "each job has its own turn id (its own MCP idempotency key)");
    resetEntryMetaQueueForTest(null, null, () => false);
    assert.deepEqual(bizcityQueueEntryMeta({ register_rows: [{ doc_code: "TL-9" }] }, scope, { accountId: "100001", threadId: "u1" }), {});
    resetEntryMetaQueueForTest();
  });
});

// [2026-10-26 01:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 — a FAILED read is asked again after an hour (it used to stay "duplicate" for 24 h: rows sat "đang đọc" for hours); a finished / skipped one keeps its 24 h hold
describe("retryAfter (failed reads)", () => {
  it("key held 24 h ⇒ after retryAfter(1 h) it is accepted again only once the hour has passed", async () => {
    let clock = new Date("2026-10-26T01:00:00Z").getTime();
    const q = createEntryMetaQueue<number>(async () => undefined, { dailyMax: () => 100, now: () => new Date(clock) });
    assert.equal(q.push("k", "zalo:1|document", 1), "queued");
    await q.idle();
    assert.equal(q.push("k", "zalo:1|document", 1), "duplicate");
    q.retryAfter("k", 60 * 60_000);
    clock += 30 * 60_000;
    assert.equal(q.push("k", "zalo:1|document", 1), "duplicate", "half an hour later: still held");
    clock += 31 * 60_000;
    assert.equal(q.push("k", "zalo:1|document", 1), "queued", "over an hour later: asked again");
    assert.doesNotThrow(() => q.retryAfter("unknown", 1000));
  });
});
