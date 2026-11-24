import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { answerHandEdit, askHandEdit, detectHandEdit, handEditStoreForTest } from "./version-hand-edit.js";
import { recordDelivered } from "./version-record.js";
import { createVersionStore } from "./version-store.js";
import { historyBlock } from "./version-text.js";
import { diffXlsx } from "./version-xlsx-diff.js";

// [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 — R-FILE-VERSION v1.1: so ô Excel (FV-6) + bản chủ sửa tay (FV-11)
const TZ = "Asia/Ho_Chi_Minh";
const AT = new Date("2026-10-18T11:16:00Z");
const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "fv11-"));

async function xlsx(rows: (string | number)[][], extraSheet = false): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Thu chi");
  for (const r of rows) ws.addRow(r);
  if (extraSheet) wb.addWorksheet("Tổng hợp").addRow(["Tổng", 1]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("FV-6 so hai bản Excel theo ô", () => {
  it("X1 changed cells are listed sheet!addr from → to; new rows and new sheets are 'added'; unchanged cells counted as kept", async () => {
    const a = await xlsx([["Ngày", "Khoản", "Số tiền"], ["18/10", "Cọc tour", 50_000_000], ["18/10", "Ăn trưa", 300_000]]);
    const b = await xlsx([["Ngày", "Khoản", "Số tiền"], ["18/10", "Cọc tour", 45_600_936], ["18/10", "Ăn trưa", 300_000], ["19/10", "Xe", 1_200_000]], true);
    const d = await diffXlsx(a, b);
    assert.deepEqual(d.changed, [{ label: "Thu chi!C2", from: "50000000", to: "45600936" }]);
    assert.ok(d.added.includes("Thu chi dòng 4"), JSON.stringify(d.added));
    assert.ok(d.added.some((x) => x.startsWith("sheet «Tổng hợp»")));
    assert.match(d.kept, /giữ 8 ô không đổi/);
  });
  it("X2 recordDelivered of a regenerated xlsx with the same name records the cell diff as the new version", async () => {
    const s = createVersionStore(tmp());
    const a = await xlsx([["Khoản", "Số tiền"], ["Cọc", 1]]);
    const b = await xlsx([["Khoản", "Số tiền"], ["Cọc", 2]]);
    const files: Record<string, Buffer> = { "so-thu-chi.xlsx": a };
    const base = { store: s, thread: "a:t", at: AT, origin: "tool" as const, request: "lập sổ", loadPrev: (n: string) => files[n] ?? null };
    await recordDelivered({ ...base, fileName: "so-thu-chi.xlsx", data: a });
    const v2 = (await recordDelivered({ ...base, fileName: "so-thu-chi.xlsx", data: b, request: "sửa cọc thành 2" }))!;
    assert.equal(v2.v, 2);
    assert.deepEqual(v2.changed, [{ label: "Thu chi!B2", from: "1", to: "2" }]);
  });
});

describe("FV-11 bản chủ sửa tay", () => {
  const start = () => {
    const s = createVersionStore(tmp());
    s.start({ root: "hop-dong-tour", ext: "docx", thread: "a:t", first: { parent_v: null, file_name: "hop-dong-tour - v2 sửa 20261018-1624.docx", sha: "known", at: AT.toISOString(), origin: "cell_flow", request: "đặt cọc 30%", changed: [], added: [], removed: [], kept: "", notes: [] } });
    return s;
  };
  it("H1 same root name + unknown bytes ⇒ one question; 'đúng' ⇒ next version 'owner_edit' and the history says 'chủ sửa tay'", async () => {
    const s = start();
    const pending = handEditStoreForTest();
    const fam = detectHandEdit(s, "a:t", "hop-dong-tour.docx", Buffer.from("tay"), AT.getTime())!;
    assert.ok(fam);
    const q = askHandEdit("a:t", "hop-dong-tour.docx", fam, TZ, AT.getTime(), pending);
    assert.match(q, /tự sửa từ v1/);
    const deps = { ownerKey: "a:t", store: s, thread: "a:t", now: AT, tz: TZ, loadByName: () => Buffer.from("tay"), pending };
    assert.equal(await answerHandEdit("ok", deps), undefined, "'ok' trơn không bị nuốt (có thể là câu duyệt nháp gửi thay)");
    const r = await answerHandEdit("đúng rồi", deps);
    assert.match(r!.reply, /là v2 của «hop-dong-tour» \(Boss sửa tay từ v1\)/);
    const f = s.read(fam.family)!;
    assert.deepEqual(f.versions.map((v) => [v.v, v.origin]), [[1, "cell_flow"], [2, "owner_edit"]]);
    assert.match(historyBlock(f, TZ), /v2 \(.*chủ sửa tay\)/);
    assert.equal(await answerHandEdit("đúng", deps), undefined, "đã trả lời ⇒ hết chờ");
  });
  it("H2 'không phải' ⇒ a new family v1; a known file (same bytes) or another name is never asked", async () => {
    const s = start();
    const pending = handEditStoreForTest();
    const fam = detectHandEdit(s, "a:t", "hop-dong-tour.docx", Buffer.from("khac"), AT.getTime())!;
    askHandEdit("a:t", "hop-dong-tour.docx", fam, TZ, AT.getTime(), pending);
    const r = await answerHandEdit("không phải", { ownerKey: "a:t", store: s, thread: "a:t", now: AT, tz: TZ, loadByName: () => Buffer.from("khac"), pending });
    assert.match(r!.reply, /tài liệu mới \(bản v1\)/);
    assert.equal(s.read(fam.family)!.versions.length, 1);
    assert.equal(detectHandEdit(s, "a:t", "bao-gia.docx", Buffer.from("x"), AT.getTime()), null);
  });
});
