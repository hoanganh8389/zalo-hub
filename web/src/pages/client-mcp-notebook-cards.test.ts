// [2026-10-12 01:20 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.99 S99-P32 — "Xem mẫu" notebook_meta hiện thẻ sổ
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { notebookCardsText } from "./client-mcp-labels";

describe("notebookCardsText", () => {
  it("đếm trạng thái skeleton và liệt kê chủ đề + tags", () => {
    const t = notebookCardsText([
      { notebook_id: 1, title: "Zalo · 01/10", topic: "Dinh dưỡng của bé", tags: ["bé", "còi xương"], skeleton_status: "ready" },
      { notebook_id: 2, title: "Zalo · 02/10", skeleton_status: "pending" },
      { notebook_id: 3, title: "Zalo · 03/10" },
    ]);
    assert.match(t, /1 ready · 1 pending · 1 chưa có thẻ/);
    assert.match(t, /#1 Zalo · 01\/10 — «Dinh dưỡng của bé» · tags: bé, còi xương/);
    assert.match(t, /#3 Zalo · 03\/10 — chưa có chủ đề/);
  });
});
