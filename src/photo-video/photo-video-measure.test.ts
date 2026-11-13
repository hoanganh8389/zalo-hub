// [2026-10-15 06:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.111 — bộ đo từng bước: dấu thời điểm → giây từng bước, không ghi đè dấu, bước vắng không có khoá
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { measureOf, withMark } from "./photo-video-measure.js";
import type { PhotoVideoJob } from "./photo-video-store.js";

const T0 = Date.parse("2026-10-15T10:00:00.000Z");
const base = (over: Partial<PhotoVideoJob> = {}, params: Partial<PhotoVideoJob["params"]> = {}) =>
  ({
    createdAt: new Date(T0).toISOString(),
    images: [{ relPath: "a", width: 1, height: 1 }, { relPath: "b", width: 1, height: 1 }, { relPath: "c", width: 1, height: 1 }],
    mpFiles: ["f1", "f2", "f3"],
    outputBytes: 5_000_000,
    params: { clipDuration: 5, voice: "female", aspect: "9:16", skippedNote: "", ...params },
    ...over,
  }) as Pick<PhotoVideoJob, "createdAt" | "images" | "mpFiles" | "outputBytes" | "params">;

describe("photo-video-measure (PHASE-0.111)", () => {
  it("withMark: đóng dấu một lần, dấu đã có không bị ghi đè (đường thử lại không làm sai số đo)", () => {
    const p0 = base().params;
    const p1 = withMark(p0, "uploaded", T0 + 10_000);
    assert.equal(p1.marks?.uploaded, T0 + 10_000);
    const p2 = withMark(p1, "uploaded", T0 + 99_000);
    assert.equal(p2.marks?.uploaded, T0 + 10_000);
    assert.equal(p2, p1, "không đổi ⇒ cùng tham chiếu");
  });

  it("slide: prep → render → fetch → deliver → total theo giây; không có khoá motion; đếm ảnh/cảnh/kích thước", () => {
    const m = measureOf(base({}, { marks: { uploaded: T0 + 20_000, render_start: T0 + 21_000, rendered: T0 + 21_000 + 540_000, fetched: T0 + 21_000 + 545_000, delivered: T0 + 21_000 + 551_000 } }));
    assert.deepEqual(m, { prep_s: 20, render_s: 540, fetch_s: 5, deliver_s: 6, total_s: 572, images: 3, scenes: 3, out_kb: 4883, mode: "slide" });
    assert.ok(!("motion_s" in m) && !("clips_ok" in m));
  });

  it("chuyển động AI: motion_s từ lúc tạo, prep_s tính từ hết chuyển động, đếm đoạn xong/tổng", () => {
    const m = measureOf(
      base({}, {
        motion: { model: "kling/v1-5/i2v-standard", done: true, clips: [{ idx: 0, seconds: 5, state: "done" }, { idx: 1, seconds: 5, state: "failed" }, { idx: 2, seconds: 10, state: "done" }] },
        marks: { motion_done: T0 + 300_000, uploaded: T0 + 330_000, render_start: T0 + 331_000, rendered: T0 + 631_000, fetched: T0 + 633_000, delivered: T0 + 636_000 },
      }),
    );
    assert.equal(m.motion_s, 300);
    assert.equal(m.prep_s, 30);
    assert.equal(m.render_s, 300);
    assert.equal(m.clips_total, 3);
    assert.equal(m.clips_ok, 2);
    assert.equal(m.mode, "motion");
    assert.equal(m.total_s, 636);
  });

  it("thiếu dấu ⇒ bước đó vắng, không NaN; chỉ số và chữ ngắn (không đường dẫn / tên)", () => {
    const m = measureOf(base({ outputBytes: 0 }));
    assert.deepEqual(m, { images: 3, scenes: 3, mode: "slide" });
    for (const v of Object.values(m)) assert.ok(typeof v === "number" ? Number.isFinite(v) : v.length <= 12);
  });
});
