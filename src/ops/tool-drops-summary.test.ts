// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L3 — gộp tool_drops + tool-fit của nhiều lượt
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeDrops } from "./tool-drops-summary.js";
import { buildToolFit } from "./tool-fit.js";

test("summarizeDrops: đếm theo cổng, top tool bị scope/cap, tỉ lệ đạt; meta hỏng bị bỏ qua", () => {
  const fit = (called: { tool: string; ok: boolean; ms: number }[]) => buildToolFit({ ask: "Tạo nhắc hẹn lúc 19:30", role: "owner", isGroup: false, surface: "zalo_personal", called, dropped: [], reply: "ok" });
  const m = (o: object) => JSON.stringify(o);
  const r = summarizeDrops(
    [
      m({ tool_drops: [{ gate: "scope", n: 3, keys: ["place_order", "send_order_payment"] }, { gate: "no_zalo", n: 9, keys: ["x"] }], fit: fit([{ tool: "schedule_task", ok: true, ms: 1 }]) }),
      m({ tool_drops: [{ gate: "scope", n: 1, keys: ["place_order"] }], fit: fit([]) }),
      "không phải json",
      null,
    ],
    7,
  );
  assert.equal(r.turns, 2);
  assert.equal(r.by_gate.scope, 4);
  assert.deepEqual(r.top[0], { key: "place_order", gate: "scope", n: 2 });
  assert.ok(!r.top.some((x) => x.gate === "no_zalo"));
  assert.deepEqual(r.fit, { scored: 2, ok: 1, bad: 0, pct_ok: 50 });
});
