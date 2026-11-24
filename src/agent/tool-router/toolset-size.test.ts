// [2026-11-12 11:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 T001-3 — số tool gửi model theo ba chế độ, trần theo vai
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toolsetSizeOf } from "./toolset-size.js";

const keys = Array.from({ length: 40 }, (_, i) => `t${i}`);

describe("toolset.size", () => {
  it("cả danh mục: lượt khách 40 tool ⇒ vượt trần 20", () => {
    assert.deepEqual(toolsetSizeOf({ schemaKeys: keys, lean: null, active: null, role: "customer" }), { schema: 40, offered: 40, mode: "full", cap: 20, over: true });
  });

  it("bộ tool theo vòng: chỉ đếm tool có thật trong schema", () => {
    const r = toolsetSizeOf({ schemaKeys: keys, lean: null, active: new Set(["t1", "t2", "khong_co"]), role: "owner" });
    assert.deepEqual(r, { schema: 40, offered: 2, mode: "ring", cap: 30, over: false });
  });

  it("lượt gọn: schema chỉ còn tool của lượt gọn; nhân sự dùng trần của chủ", () => {
    const r = toolsetSizeOf({ schemaKeys: keys, lean: new Set(["t0", "t9"]), active: new Set(["t1"]), role: "staff" });
    assert.deepEqual(r, { schema: 2, offered: 2, mode: "lean", cap: 30, over: false });
  });

  it("không rõ vai ⇒ trần của khách", () => {
    assert.equal(toolsetSizeOf({ schemaKeys: keys.slice(0, 21), lean: null, active: null, role: undefined }).over, true);
  });
});
