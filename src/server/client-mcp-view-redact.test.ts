// [2026-10-12 Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P32 — tenant-redact giữ `skeleton_status` (nhãn trạng thái, không phải nội dung) để thẻ "Thẻ sổ (skeleton)" đếm được; chủ đề/tags vẫn bị che.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bizcityRedactPackItem } from "./client-mcp-view.js";

describe("bizcityRedactPackItem: notebook_meta", () => {
  const card = { notebook_id: 7, title: "Zalo · 01/10", topic: "Dinh dưỡng của bé", tags: ["bé", "còi xương"], skeleton_status: "ready" };
  it("tenant ẩn: giữ notebook_id + skeleton_status, che title/topic/tags", () => {
    const out = bizcityRedactPackItem("notebook_meta", card, true) as Record<string, unknown>;
    assert.equal(out.notebook_id, 7);
    assert.equal(out.skeleton_status, "ready");
    for (const k of ["title", "topic", "tags"]) assert.notEqual(out[k], card[k as keyof typeof card]);
    assert.ok(!JSON.stringify(out).includes("Dinh dưỡng"));
  });
  it("không ẩn: giữ nguyên", () => {
    assert.deepEqual(bizcityRedactPackItem("notebook_meta", card, false), card);
  });
});
