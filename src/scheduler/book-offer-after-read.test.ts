/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B15 / B16 — the offer after read: one card per (merged) offer, remembered + marked on the site only when it went out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { bizcityOfferAfterRead, bizcityOfferSuffix, bizcityIntentsOf } = await import("./book-offer-after-read.js");
const { clipDoc } = await import("../brain-api/doc-meta.js");
const { runDocGates } = await import("../brain-api/doc-gates.js");
type EntryMetaResult = import("../brain-api/entry-meta-extract.js").EntryMetaResult;

const NOW = new Date("2026-10-25T12:00:00Z");
const bill = (ref: string, total: number): EntryMetaResult => ({ status: "done", ref, about: `Bill ${total}`, media: "image", doc: runDocGates(clipDoc({ type: "bill", title: `Bill ${ref}`, date: "2026-10-25", fields: { total } })!, NOW).doc });
const CTX = { scope: { keyId: 7, accountId: "100001", principalHash: "a".repeat(64), turnId: "sb-1" }, accountId: "100001", threadId: "u1", senderRole: "owner" as const, today: "2026-10-25" };
const deps = (log: string[]) => ({
  generate: async () => JSON.stringify({ direction: "out", family: "cashbook" }),
  findDuplicate: async () => null,
  remember: async (i: { ref: string; lines: unknown[] }) => void log.push(`remember:${i.ref}:${i.lines.length}`),
  markSite: async (i: { ref: string }) => void log.push(`site:${i.ref}`),
});

test("three bills of one receipt ⇒ ONE merged card (3 lines), remembered once, site marked", async () => {
  const log: string[] = [];
  const sent: string[] = [];
  const n = await bizcityOfferAfterRead([bill("TL-1", 30000), bill("TL-2", 45000), bill("TL-3", 120000)], CTX, async (t) => (sent.push(t), true), async () => undefined, deps(log));
  assert.equal(n, 1);
  assert.match(sent[0]!, /1\) CHI 30\.000 đ/);
  assert.match(sent[0]!, /3\) CHI 120\.000 đ/);
  assert.match(sent[0]!, /1\. Ghi cả 3 dòng vào Sổ thu chi \(em đề xuất\)/);
  assert.deepEqual(log, ["remember:TL-1:3", "site:TL-1"]);
});

test("a photo / a failed read / a customer sender ⇒ no card; a send that fails ⇒ nothing remembered", async () => {
  const log: string[] = [];
  const photo: EntryMetaResult = { status: "done", ref: "TL-9", doc: clipDoc({ type: "photo" })! };
  const failed: EntryMetaResult = { status: "failed", ref: "TL-8", code: "vision_failed" };
  assert.equal(await bizcityOfferAfterRead([photo, failed], CTX, async () => true, async () => undefined, deps(log)), 0);
  assert.equal(await bizcityOfferAfterRead([bill("TL-1", 1000)], { ...CTX, senderRole: "other" }, async () => true, async () => undefined, deps(log)), 0);
  assert.equal(await bizcityOfferAfterRead([bill("TL-1", 1000)], CTX, async () => false, async () => undefined, deps(log)), 0);
  assert.deepEqual(log, []);
});

test("suffix = the question part only (for the end of a 📝 summary)", async () => {
  const [card] = await bizcityIntentsOf([bill("TL-5", 50000)], CTX, deps([]));
  const s = bizcityOfferSuffix(card!);
  assert.match(s, /^Ghi vào Sổ thu chi không Boss\?/);
  assert.doesNotMatch(s, /📄/);
});
