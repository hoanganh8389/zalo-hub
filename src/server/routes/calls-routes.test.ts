// [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U4 — hàm thuần của "Lượt & công cụ": dòng từ agent_turns.meta.fit, bộ lọc, thẻ tổng
import { test } from "node:test";
import assert from "node:assert/strict";
import { callMatches, callRowOf, callSummary } from "./calls-routes.js";
import { buildToolFit } from "../../ops/tool-fit.js";

const fit = (ask: string, called: { tool: string; ok: boolean; ms: number }[], reply = "xong") => buildToolFit({ ask, role: "owner", isGroup: false, surface: "zalo_personal", called, dropped: [], reply });
const turn = (id: number, f: unknown) => ({ id, account_id: "acc", thread_id: "t-secret-1", created_at: "2026-10-26T12:00:00.000Z", meta: JSON.stringify({ fit: f }) });

test("callRowOf: có fit ⇒ dòng, thread chỉ còn băm 6 ký tự; không fit / meta hỏng ⇒ null", () => {
  const r = callRowOf(turn(5, fit("Tạo nhắc hẹn lúc 19:30", [{ tool: "schedule_task", ok: true, ms: 3 }])));
  assert.equal(r?.turn_id, 5);
  assert.equal(r?.score, 100);
  assert.match(r!.thread, /^[0-9a-f]{6}$/);
  assert.ok(!JSON.stringify(r).includes("t-secret-1"));
  assert.equal(callRowOf({ id: 1, account_id: "a", thread_id: "t", created_at: "x", meta: "{}" }), null);
  assert.equal(callRowOf({ id: 1, account_id: "a", thread_id: "t", created_at: "x", meta: "không phải json" }), null);
});

test("bộ lọc + thẻ tổng: điểm < 50 và lý do hàng đầu", () => {
  const rows = [
    callRowOf(turn(3, fit("Tạo nhắc hẹn lúc 19:30", [{ tool: "schedule_task", ok: true, ms: 3 }])))!,
    callRowOf(turn(2, fit("Chỉ trả lời trong chat, không tạo file", [{ tool: "create_excel_file", ok: true, ms: 3 }])))!,
    callRowOf(turn(1, fit("TẠO NHẮC HẸN lúc 8h", [], "Anh muốn file dạng gì? 1. Word · 2. Excel")))!,
    callRowOf(turn(0, fit("chào em", [])))!,
  ];
  assert.deepEqual(rows.filter((r) => callMatches(r, { maxScore: 49 })).map((r) => r.turn_id), [1]);
  assert.deepEqual(rows.filter((r) => callMatches(r, { why: "file_against_no_file" })).map((r) => r.turn_id), [2]);
  const s = callSummary(rows);
  assert.equal(s.total, 4);
  assert.equal(s.scored, 3);
  assert.equal(s.ok, 1);
  assert.equal(s.bad, 1);
  assert.equal(s.review, 1);
  assert.equal(s.pct_ok, 33);
  assert.ok(s.top_why.some((x) => x.why === "expected_tool_missing"));
});
