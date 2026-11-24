/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 10:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B19 — video intake: read ≤ 3 min into the turn, honest lines otherwise, customers never billed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { bizcityReadBatchVideos } = await import("./video-intake.js");
const SCOPE = { tenantId: 7 } as never;
const ID = { tenantId: 7, accountId: "100001", threadId: "u1" };
const base = { download: async () => ({ data: Buffer.from("mp4"), fileName: "v.mp4" }), persist: () => undefined };
const vr = (o: Record<string, unknown>) => async () => ({ status: "full", durationSec: 62, timeline: [], markdown: "## Nội dung\n\n[0:01] (lời) Giá combo 99k", units: { video_minute: 2, ocr_page: 3 }, frames: 3, ...o }) as never;

test("a short video ⇒ caption + timeline in the turn text", async () => {
  const m = [{ videoUrl: "https://z/v.mp4", text: "xem giúp anh", msgId: "m1", threadId: "u1" }];
  assert.equal(await bizcityReadBatchVideos(SCOPE, m, ID, { allow: true, ...base, read: vr({}) }), 1);
  assert.match(m[0]!.text, /^xem giúp anh\n\[Video 1:02 - em đã xem: lời nói \+ 3 khung hình\]\n## Nội dung/);
});

test("long ⇒ the 'đọc video' line; too long ⇒ cut-and-resend line; failed ⇒ honest line", async () => {
  const a = [{ videoUrl: "u", text: "" }];
  await bizcityReadBatchVideos(SCOPE, a, ID, { allow: true, ...base, read: vr({ status: "skipped", reason: "needs_confirm", durationSec: 600, markdown: "" }) });
  assert.match(a[0]!.text, /Video dài 10:00 - em chưa đọc \(dài hơn 3 phút\)/);
  const b = [{ videoUrl: "u", text: "" }];
  await bizcityReadBatchVideos(SCOPE, b, ID, { allow: true, ...base, read: vr({ status: "skipped", reason: "too_long", durationSec: 2400, markdown: "" }) });
  assert.match(b[0]!.text, /quá 30 phút/);
  const c = [{ videoUrl: "u", text: "cap" }];
  await bizcityReadBatchVideos(SCOPE, c, ID, { allow: true, ...base, read: vr({ status: "failed", reason: "probe_failed", markdown: "" }) });
  assert.equal(c[0]!.text, "cap\n[Video - em chưa đọc được nội dung (probe_failed)]");
});

test("customer (allow false) ⇒ a one-line description, no download; own messages skipped", async () => {
  let dl = 0;
  const m = [{ videoUrl: "u", text: "", videoDurationSec: 30 }, { videoUrl: "u", text: "x", isSelf: true }];
  assert.equal(await bizcityReadBatchVideos(SCOPE, m, ID, { allow: false, download: async () => (dl++, null), read: vr({}) }), 1);
  assert.equal(m[0]!.text, "[Video - 0:30]");
  assert.equal(dl, 0);
});
