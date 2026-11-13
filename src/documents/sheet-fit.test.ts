import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkSpreadsheetLimits, fitSpreadsheet } from "./document-limits.js";
import type { Sheet } from "./document-content-schema.js";
import { flushDeferredFiles } from "../agent/tools/deliver-generated-file.js";
import { requestedFileAction, requestedFilePrompt } from "../jobs/small-win.js";

// [2026-10-24 12:41 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-19…W6-21 — owner case 12:3x (group "demo + anh chu"): "công cụ tạo file từ chối bảng quá dài và hiện không còn lượt gọi
// công cụ để tạo lại" ⇒ no Excel at all. Now: the sheet is fitted, a refused call is not "made", and on a Zalo turn the file goes out right after the answer.

const text = (value: string) => ({ kind: "text" as const, value });
const bigSheet = (name: string, rows: number, cellChars: number): Sheet =>
  ({ name, headers: ["Đối thủ", "Phân tích"], rows: Array.from({ length: rows }, (_, i) => [text(`Trung tâm ${i + 1}`), text("x".repeat(cellChars))]) }) as Sheet;

describe("PHASE-0.130 W6-19 — an over-limit spreadsheet is fitted, not refused", () => {
  it("a 20-competitor sheet with long analysis cells (≈ 60 000 chars) fits under DOCUMENT_MAX_CHARS and passes the limit check", () => {
    const input = [bigSheet("20 Đối thủ chạy Ads", 20, 3000)];
    assert.equal(checkSpreadsheetLimits(input).ok, false, "before: refused");
    const fit = fitSpreadsheet(input);
    assert.equal(checkSpreadsheetLimits(fit.sheets).ok, true, "after: fits");
    assert.equal(fit.sheets[0]!.rows.length, 20, "every competitor row is kept");
    assert.equal(fit.cut?.cells, 20);
    assert.deepEqual([fit.cut?.sheets, fit.cut?.rows], [0, 0]);
    const cell = fit.sheets[0]!.rows[0]![1]!;
    assert.ok(cell.kind === "text" && cell.value.endsWith("…"));
  });

  it("too many rows / sheets ⇒ the first ones are kept and counted; a sheet already within limits is untouched (cut = null)", () => {
    const rows = fitSpreadsheet([bigSheet("A", 260, 5)]);
    assert.equal(rows.sheets[0]!.rows.length, 200);
    assert.equal(rows.cut?.rows, 60);
    const sheets = fitSpreadsheet(Array.from({ length: 12 }, (_, i) => bigSheet(`S${i}`, 1, 5)));
    assert.equal(sheets.sheets.length, 10);
    assert.equal(sheets.cut?.sheets, 2);
    const small = [bigSheet("ok", 3, 10)];
    assert.deepEqual(fitSpreadsheet(small), { sheets: small, cut: null });
  });
});

describe("PHASE-0.130 W6-21 — SW-5 counts only a file that was really made", () => {
  const refusedStep = { toolCalls: [{ toolName: "create_excel_file" }], toolResults: [{ toolName: "create_excel_file", output: { ok: false, loi: "Nội dung dài 61234 ký tự, vượt trần 20000." } }] };
  it("a refused create_excel_file ⇒ force again, with the reason in the wrap-up prompt", () => {
    const d = requestedFileAction("Excel", [{ toolCalls: [{ toolName: "web_search" }] }, refusedStep], () => true);
    assert.deepEqual([d.action, d.toolKey, d.refused], ["force", "create_excel_file", "Nội dung dài 61234 ký tự, vượt trần 20000."]);
    assert.match(requestedFilePrompt("Excel", "create_excel_file", d.refused), /Lần gọi trước bị từ chối: «Nội dung dài 61234 ký tự/);
  });
  it("a delivered file ⇒ made; a call without results (older callers) still counts as made", () => {
    const ok = { toolCalls: [{ toolName: "create_excel_file" }], toolResults: [{ toolName: "create_excel_file", output: "Đã tạo và GỬI file cho người dùng rồi." }] };
    assert.equal(requestedFileAction("Excel", [refusedStep, ok], () => true).action, "made");
    assert.equal(requestedFileAction("Excel", [{ toolCalls: [{ toolName: "create_excel_file" }] }], () => true).action, "made");
  });
});

describe("PHASE-0.130 W6-20 — files queued by a Zalo turn go out after the answer", () => {
  it("flushDeferredFiles sends in order, empties the queue, survives one failing send", async () => {
    const order: string[] = [];
    const queue = [async () => void order.push("file-1"), async () => { throw new Error("zalo down"); }, async () => void order.push("file-2")];
    order.push("answer");
    assert.equal(await flushDeferredFiles(queue), 2);
    assert.deepEqual(order, ["answer", "file-1", "file-2"]);
    assert.equal(queue.length, 0);
    assert.equal(await flushDeferredFiles(undefined), 0);
  });
});
