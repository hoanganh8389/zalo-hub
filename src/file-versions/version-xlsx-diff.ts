/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1.1, FV-6) — so hai bản Excel theo Ô: ô nào đổi giá trị, sheet / dòng thêm hoặc bỏ.

/**
 * Đọc giá trị HIỂN THỊ của ô (công thức ⇒ kết quả, ngày, liên kết) bằng cùng `cellText` của bộ đọc file, nên "đổi" nghĩa là chủ thấy khác.
 * Giới hạn để sổ phiên bản nhỏ: ≤ 20 ô đổi được liệt kê (kèm tổng số), ≤ 10 dòng thêm/bỏ; bảng > 20 000 ô mỗi sheet chỉ đếm, không liệt kê.
 * File hỏng ⇒ ném lỗi cho người gọi (version-record bắt và ghi "chưa so chi tiết").
 */
import ExcelJS from "exceljs";
import { cellText } from "../documents/cell-text.js";
import type { VersionChange } from "./version-store.js";

type Grid = Map<string, Map<string, string>>; // sheet → "B3" → text
const MAX_CELLS = 20_000;

async function gridOf(data: Buffer): Promise<Grid> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const g: Grid = new Map();
  wb.eachSheet((sheet) => {
    const cells = new Map<string, string>();
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (cells.size >= MAX_CELLS) return;
        const t = cellText(cell.value).replace(/\s+/g, " ").trim();
        if (t) cells.set(cell.address, t);
      });
    });
    g.set(sheet.name, cells);
  });
  return g;
}

const rowOf = (addr: string): number => Number(/\d+$/.exec(addr)?.[0] ?? 0);

export async function diffXlsx(prev: Buffer, next: Buffer): Promise<{ changed: VersionChange[]; added: string[]; removed: string[]; kept: string; total: number }> {
  const [a, b] = await Promise.all([gridOf(prev), gridOf(next)]);
  const changed: VersionChange[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  let total = 0;
  let same = 0;
  for (const [name, cellsB] of b) {
    const cellsA = a.get(name);
    if (!cellsA) {
      added.push(`sheet «${name}» (${cellsB.size} ô)`);
      continue;
    }
    const rowsA = new Set([...cellsA.keys()].map(rowOf));
    const newRows = new Set<number>();
    for (const [addr, vb] of cellsB) {
      const va = cellsA.get(addr);
      if (va === vb) same++;
      else if (va === undefined && !rowsA.has(rowOf(addr))) newRows.add(rowOf(addr));
      else {
        total++;
        if (changed.length < 20) changed.push({ label: `${name}!${addr}`, from: va ?? "(trống)", to: vb });
      }
    }
    for (const r of [...newRows].sort((x, y) => x - y).slice(0, 10)) added.push(`${name} dòng ${r}`);
    const rowsB = new Set([...cellsB.keys()].map(rowOf));
    const goneRows = new Set<number>();
    for (const [addr, va] of cellsA) {
      if (cellsB.has(addr)) continue;
      if (!rowsB.has(rowOf(addr))) goneRows.add(rowOf(addr));
      else {
        total++;
        if (changed.length < 20) changed.push({ label: `${name}!${addr}`, from: va, to: "(trống)" });
      }
    }
    for (const r of [...goneRows].sort((x, y) => x - y).slice(0, 10)) removed.push(`${name} dòng ${r}`);
  }
  for (const name of a.keys()) if (!b.has(name)) removed.push(`sheet «${name}»`);
  return { changed, added, removed, total, kept: `giữ ${same} ô không đổi${total > changed.length ? `; ${total} ô đổi (liệt kê ${changed.length})` : ""}` };
}
