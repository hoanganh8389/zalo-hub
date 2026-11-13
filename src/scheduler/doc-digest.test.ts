/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:33 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B21 — the 20:00 note: only when cards wait, one merged card re-armed on the owner's thread, once a day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { bizcityDigestOf, bizcityRunDocDigest, readCountLine } = await import("./doc-digest.js");

const intent = (ref: string, amount: number) => ({ contract: "book-intent@1", ref, offer: true, family: "cashbook", lines: [{ date: "2026-10-25", amount, direction: "out", text: `Bill ${ref}` }], customer: null, deal: null, confidence: 0.8, why: "", uncertain: [], dedupe: null, gate: null });
const row = (id: number, ref: string, amount: number) => ({ id, tenantId: 7, accountId: "100001", threadId: "u1", subjectRef: ref, docType: "bill", bookIntent: intent(ref, amount) });

test("count line + merged card text", () => {
  assert.equal(readCountLine({ invoice: 5, contract: 2, photo: 6, drawing: 1 }), "📄 Hôm nay em đọc 14 tệp: 6 ảnh thường · 5 hoá đơn · 2 hợp đồng / phụ lục · 1 bản vẽ kỹ thuật.");
  const dg = bizcityDigestOf({ bill: 2 }, [row(1, "TL-1", 1_320_000), row(2, "TL-2", 450_000)])!;
  assert.match(dg.text, /Còn 2 thẻ chưa ghi sổ:/);
  assert.match(dg.text, /2\) CHI 450\.000 đ — Bill TL-2 \(TL-2\)/);
  assert.match(dg.text, /1\. Ghi cả 2 dòng vào Sổ thu chi \(em đề xuất\)/);
  assert.equal(dg.card.lines.length, 2);
  assert.equal(bizcityDigestOf({ bill: 1 }, []), null);
});

test("before 20:00 nothing; at 20:10 one note per number, card re-armed on the owner thread; a failed send re-arms nothing", async () => {
  const sent: string[] = [];
  const rearmed: string[] = [];
  const deps = {
    waitingAccounts: async () => [{ tenantId: 7, accountId: "100001" }],
    rowsOf: async () => [row(1, "TL-1", 1000), row(2, "TL-2", 2000)],
    byTypeOf: async () => ({ bill: 2 }),
    ownerThreadOf: async () => "owner-uid",
    rearm: async (r: { id: number }, card: { lines: unknown[] }, owner: string) => void rearmed.push(`${r.id}:${card.lines.length}:${owner}`),
    send: async (_t: number, _a: string, text: string, key: string) => (sent.push(key), text ? "sent" : "x"),
  };
  assert.deepEqual(await bizcityRunDocDigest({ ...deps, now: () => new Date("2026-10-25T12:00:00Z") }), [], "19:00 VN");
  assert.deepEqual(await bizcityRunDocDigest({ ...deps, now: () => new Date("2026-10-25T13:10:00Z") }), ["100001"]);
  assert.deepEqual(sent, ["doc-digest:100001:2026-10-25"]);
  assert.deepEqual(rearmed, ["1:2:owner-uid"]);
  rearmed.length = 0;
  assert.deepEqual(await bizcityRunDocDigest({ ...deps, send: async () => "in_progress", now: () => new Date("2026-10-25T13:20:00Z") }), []);
  assert.deepEqual(rearmed, []);
});
