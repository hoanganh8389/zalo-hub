/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-17 11:17 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 CT1 — new file: kho hợp đồng mẫu của một số Zalo (file gốc .docx + danh sách trường), không hết hạn.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { compactName } from "../agent/tools/owner-tools/read-file-tool.js";
import type { TemplateField } from "./compose.js";

const log = createLogger("contract-templates");

/**
 * PHASE-0.120 doc 70 §6 / D120-23 - mỗi hợp đồng mẫu là MỘT thư mục `data/contract-templates/<số>/<mã mẫu>/` gồm `original.docx` (file gốc, để thay chữ đúng định dạng)
 * và `template.json` (tên, trường, ngày lưu). KHÔNG bảng DB mới (R-LEAN-4). KHÔNG hết hạn theo `MEDIA_RETENTION_DAYS`: mẫu là tài sản kinh doanh; chỉ chủ xoá.
 * Giới hạn: ≤ 20 mẫu / số, ≤ 20 MB / mẫu. Mọi đường dẫn đi qua `seg()` nên tên do người dùng đặt không thoát được thư mục.
 */

export const MAX_TEMPLATES_PER_ACCOUNT = 20;
export const MAX_TEMPLATE_BYTES = 20 * 1024 * 1024;

export type TemplateRecord = {
  id: string;
  name: string;
  fileName: string;
  savedAt: string;
  fields: TemplateField[];
  /** sha256 của file gốc: biết mẫu có bị thay không, và để nhận ra cùng một file lưu hai lần */
  fileSha256: string;
};

const root = (): string => path.join(dataDir, "contract-templates");
const seg = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, "_") || "x";
const accountDir = (accountId: string): string => path.join(root(), seg(accountId));

/** "Hợp đồng Phương Nam (tour)" → "hop-dong-phuong-nam-tour" (không dấu, gạch ngang, ≤ 40) */
export function slugify(name: string): string {
  const s = name
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || "mau";
}

export type SaveResult =
  | { ok: true; record: TemplateRecord; replaced: boolean }
  | { ok: false; reason: "exists" | "limit" | "too_big" | "not_docx" | "io"; message: string };

export function saveTemplate(
  accountId: string,
  input: { name: string; fileName: string; data: Buffer; fields: TemplateField[] },
  opts: { replace?: boolean; now?: () => Date } = {},
): SaveResult {
  if (input.data.length > MAX_TEMPLATE_BYTES) return { ok: false, reason: "too_big", message: `File quá lớn (> ${MAX_TEMPLATE_BYTES / 1024 / 1024} MB).` };
  if (input.data.subarray(0, 2).toString("latin1") !== "PK") return { ok: false, reason: "not_docx", message: "Chỉ nhận mẫu .docx (file Word hiện đại)." };
  const id = slugify(input.name);
  const dir = path.join(accountDir(accountId), id);
  const existing = fs.existsSync(path.join(dir, "template.json"));
  if (existing && !opts.replace) return { ok: false, reason: "exists", message: `Đã có mẫu tên "${id}". Muốn thay bằng file mới thì lưu lại với replace_existing=true, hoặc đặt tên khác.` };
  if (!existing && listTemplates(accountId).length >= MAX_TEMPLATES_PER_ACCOUNT) return { ok: false, reason: "limit", message: `Số này đã có ${MAX_TEMPLATES_PER_ACCOUNT} mẫu (tối đa). Xoá bớt một mẫu cũ trước.` };
  const record: TemplateRecord = {
    id,
    name: input.name.trim(),
    fileName: input.fileName,
    savedAt: (opts.now?.() ?? new Date()).toISOString(),
    fields: input.fields,
    fileSha256: crypto.createHash("sha256").update(input.data).digest("hex"),
  };
  try {
    fs.mkdirSync(dir, { recursive: true });
    // ghi file gốc trước, bản ghi sau: bản ghi có mặt ⇒ file gốc chắc chắn đã có
    fs.writeFileSync(path.join(dir, "original.docx"), input.data);
    fs.writeFileSync(path.join(dir, "template.json"), JSON.stringify(record, null, 2));
  } catch (err) {
    log.warn({ accountId, err: err instanceof Error ? err.message : String(err) }, "Không lưu được hợp đồng mẫu");
    return { ok: false, reason: "io", message: "Không ghi được mẫu xuống đĩa của cell." };
  }
  return { ok: true, record, replaced: existing };
}

function readRecord(dir: string): TemplateRecord | null {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, "template.json"), "utf8")) as TemplateRecord;
    return r && typeof r.id === "string" && Array.isArray(r.fields) ? r : null;
  } catch {
    return null;
  }
}

/** Mới lưu nhất trước */
export function listTemplates(accountId: string): TemplateRecord[] {
  let names: string[];
  try {
    names = fs.readdirSync(accountDir(accountId), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  const out: TemplateRecord[] = [];
  for (const n of names) {
    const r = readRecord(path.join(accountDir(accountId), n));
    if (r && r.id === n) out.push(r);
  }
  return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/**
 * Tìm mẫu theo mã đúng, hoặc mọi từ của `query` đều nằm trong tên (không dấu). Một mẫu duy nhất khớp ⇒ trả mẫu đó; nhiều mẫu khớp mà không có mã đúng ⇒ `ambiguous`
 * (người gọi liệt kê cho chủ chọn, không tự chọn); không có ⇒ `none`.
 */
export function findTemplate(accountId: string, query: string): { kind: "one"; record: TemplateRecord } | { kind: "ambiguous"; candidates: TemplateRecord[] } | { kind: "none" } {
  const all = listTemplates(accountId);
  if (all.length === 0) return { kind: "none" };
  const q = query.trim();
  const exact = all.find((t) => t.id === q || t.id === slugify(q));
  if (exact) return { kind: "one", record: exact };
  const toks = q.normalize("NFD").replace(/\p{M}+/gu, "").replace(/đ/gi, "d").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (toks.length === 0) return all.length === 1 ? { kind: "one", record: all[0]! } : { kind: "ambiguous", candidates: all };
  const hit = all.filter((t) => {
    const c = compactName(t.name);
    return toks.every((tok) => c.includes(tok));
  });
  if (hit.length === 1) return { kind: "one", record: hit[0]! };
  return hit.length > 1 ? { kind: "ambiguous", candidates: hit } : { kind: "none" };
}

export function readTemplateFile(accountId: string, id: string): Buffer | null {
  try {
    const dir = path.join(accountDir(accountId), seg(id));
    if (!path.resolve(dir).startsWith(path.resolve(accountDir(accountId)) + path.sep)) return null;
    return fs.readFileSync(path.join(dir, "original.docx"));
  } catch {
    return null;
  }
}

export function deleteTemplate(accountId: string, id: string): boolean {
  const dir = path.join(accountDir(accountId), seg(id));
  if (!path.resolve(dir).startsWith(path.resolve(accountDir(accountId)) + path.sep) || !fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}
