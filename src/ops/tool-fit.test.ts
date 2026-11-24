// [2026-10-26 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-B17 / T141-15 — 4 ca sai ngày 26/10 phải ra điểm < 50 đúng lý do; sau sửa phải ≥ 80
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildToolFit, expectOf, maskAsk, withFollowup } from "./tool-fit.js";

const base = { role: "owner", isGroup: false, surface: "zalo_personal", dropped: [] as { keys: string[] }[] };

test("ca 19:23 'chỉ trả lời trong chat, không tạo file' mà ra file ⇒ file_against_no_file", () => {
  const f = buildToolFit({ ...base, ask: "Tìm bảng công nợ. Chỉ trả lời trong chat, không tạo file.", called: [{ tool: "create_excel_file", ok: true, ms: 10 }], reply: "Đã tạo file" });
  assert.equal(f.expect.no_file, true);
  assert.deepEqual(f.why, ["file_against_no_file"]);
  assert.equal(f.score, 60);
  assert.equal(f.files, 1);
});

test("ca 19:25 nhắc hẹn mà hỏi 'file dạng gì' và không gọi schedule_task ⇒ < 50", () => {
  const f = buildToolFit({ ...base, ask: "TEST CÔNG NỢ 2 — TẠO NHẮC HẸN THẬT. Tạo đúng một nhắc hẹn lúc 19:30 ngày 26/10/2026", called: [], reply: "Để làm đúng, anh cho em biết file ra dạng gì ạ? 1. Word · 2. Excel · 3. PDF · 0. thôi" });
  assert.equal(f.expect.domain, "schedule");
  assert.ok(f.score !== null && f.score < 50, String(f.score));
  assert.ok(f.why.includes("expected_tool_missing") && f.why.includes("asked_instead"));
});

test("ca 22:19 schedule_task gọi nhưng lỗi ⇒ expected_tool_failed", () => {
  const f = buildToolFit({ ...base, ask: "Hàng ngày vào lúc 8h00 và 13h00 tìm cho tôi các tin nóng về công nghệ", called: [{ tool: "schedule_task", ok: false, ms: 5 }, { tool: "schedule_task", ok: false, ms: 5 }], reply: "Em chưa đặt được lịch." });
  assert.deepEqual(f.why, ["expected_tool_failed"]);
  assert.equal(f.score, 65);
});

test("sau sửa: schedule_task ok ⇒ 100, tin sau 'sai rồi' ⇒ −30", () => {
  const f = buildToolFit({ ...base, ask: "Tạo nhắc hẹn lúc 19:30 ngày 26/10 gọi khách", called: [{ tool: "schedule_task", ok: true, ms: 200 }], reply: "Đã tạo lịch." });
  assert.equal(f.score, 100);
  const g = withFollowup(f, "sai rồi, không phải thế");
  assert.equal(g?.followup, "correction");
  assert.equal(g?.score, 70);
  assert.equal(withFollowup(g!, "sai rồi"), null);
});

test("không biết mong đợi ⇒ không chấm; ask che số dài", () => {
  assert.equal(expectOf("chào em").src, "none");
  const f = buildToolFit({ ...base, ask: "chào em", called: [], reply: "Chào anh" });
  assert.equal(f.score, null);
  assert.equal(maskAsk("chuyển 0912345678 và STK 1234567890123"), "chuyển … và STK …");
});

test("tạo file thật khi được yêu cầu Excel ⇒ đạt", () => {
  const f = buildToolFit({ ...base, ask: "xuất ra file Excel doanh thu tháng này", called: [{ tool: "create_excel_file", ok: true, ms: 9 }], reply: "xong" });
  assert.equal(f.expect.domain, "document");
  assert.equal(f.score, 100);
});
