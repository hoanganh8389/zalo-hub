// [2026-10-17 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.118 S118-B3 (Q118-6) — dựng landing = nhãn "landing", đăng trang = nhãn "trang", cùng 3 điểm; xem trước / hỏng / gọi lại không tính.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activityClassOfTool, TASK_TOOLS } from "./meter-registry.js";
import { taskLabelOf } from "./activity-day.js";
import { taskPointsOf, TASK_POINTS } from "./job-points.js";

describe("điểm cho landing / trang (Q118-6)", () => {
  it("hai tool site là việc (task), đúng nhãn, đúng 3 điểm", () => {
    for (const [tool, label] of [["wp.landing.draft", "landing"], ["wp.page.publish", "trang"]] as const) {
      assert.ok(TASK_TOOLS.has(tool), tool);
      assert.equal(activityClassOfTool(tool), "task");
      assert.equal(taskLabelOf(tool), label);
      assert.equal(taskPointsOf(label), 3);
      assert.equal(TASK_POINTS[label], 3);
    }
  });
  it("bản xem trước (tên .preview), tool cf7 và các tool đọc KHÔNG phải việc", () => {
    for (const t of ["wp.page.publish.preview", "cf7.form.create", "wp.content.list", "wp.site.info"]) assert.equal(activityClassOfTool(t), "none", t);
  });
});
