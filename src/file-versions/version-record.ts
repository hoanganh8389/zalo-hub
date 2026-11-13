/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-18 05:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 (R-FILE-VERSION v1, FV-1/FV-6) — ghi một phiên bản cho MỌI file cell giao cho người dùng.
// [2026-10-18 06:16 PM Johnny Chu - Chu Hoàng Anh] v1.1 — async: bảng tính so theo ô (version-xlsx-diff); `diffAgainst` dùng chung cho bản chủ sửa tay (FV-11).

/**
 * Hai đường, một sổ:
 *   - luồng có hiểu biết (soạn hợp đồng) tự ghi phiên bản ĐẦY ĐỦ (đổi gì, thêm gì, giữ gì, ghi chú) TRƯỚC khi giao file;
 *   - mọi file khác do tool tạo đi qua `deliverFile` ⇒ `recordDelivered`: file đã có trong sổ (cùng byte) ⇒ bỏ qua; cùng tên gốc trong cùng cuộc trò chuyện ⇒ bản
 *     tiếp theo của họ đó (.docx so đoạn, .xlsx so ô); khác ⇒ họ mới v1. Tên file do tool chọn KHÔNG bị đổi (an toàn cho mọi luồng cũ).
 * Không bao giờ throw.
 */
import crypto from "node:crypto";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { docxParagraphTexts } from "../documents/docx-insert.js";
import { rootOf } from "./version-name.js";
import { createVersionStore, type VersionChange, type VersionEntry, type VersionOrigin, type VersionStore } from "./version-store.js";
import { diffParagraphs } from "./version-text.js";
import { diffXlsx } from "./version-xlsx-diff.js";

const seg = (s: string): string => s.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "x";
const cache = new Map<string, VersionStore>();

/** sổ phiên bản của một số Zalo (account) — dưới `data/` nên theo hạn dọn đĩa và sao lưu của cell */
export function versionStoreFor(accountId: string): VersionStore {
  const key = seg(accountId);
  let s = cache.get(key);
  if (!s) {
    s = createVersionStore(path.join(dataDir, "file-versions", key));
    cache.set(key, s);
  }
  return s;
}

export const shaOf = (data: Buffer): string => crypto.createHash("sha256").update(data).digest("hex");

export type Diff = { changed: VersionChange[]; added: string[]; removed: string[]; kept: string };

/** so bản mới với bản trước theo loại tệp: .docx so đoạn, .xlsx so ô; khác ⇒ chỉ ghi "tạo lại". Không throw. */
export async function diffAgainst(ext: string, prev: Buffer | null, next: Buffer, prevV: number): Promise<Diff> {
  const plain: Diff = { changed: [], added: [], removed: [], kept: `tạo lại từ v${prevV} (chưa so chi tiết ${ext || "tệp"})` };
  if (!prev) return plain;
  try {
    if (ext === "docx") {
      const d = diffParagraphs(docxParagraphTexts(prev), docxParagraphTexts(next));
      return { changed: [], added: d.added, removed: d.removed, kept: `giữ ${d.kept} đoạn của v${prevV}` };
    }
    if (ext === "xlsx") {
      const d = await diffXlsx(prev, next);
      return { changed: d.changed, added: d.added, removed: d.removed, kept: `${d.kept} so với v${prevV}` };
    }
  } catch {
    /* file hỏng: chỉ mất phần so chi tiết */
  }
  return plain;
}

export type RecordInput = {
  store: VersionStore;
  thread: string;
  fileName: string;
  data: Buffer;
  at: Date;
  origin: VersionOrigin;
  request: string;
  /** bản trước (để so đoạn / so ô) */
  loadPrev?: (fileName: string) => Buffer | null;
};

export async function recordDelivered(i: RecordInput): Promise<VersionEntry | null> {
  try {
    const sha = shaOf(i.data);
    const known = i.store.bySha(sha);
    if (known) return i.store.read(known.family)?.versions.find((e) => e.v === known.v) ?? null;
    const { root, ext } = rootOf(i.fileName);
    const same = i.store.findRoot(i.thread, root, ext, i.at.getTime());
    const base = { file_name: i.fileName, sha, at: i.at.toISOString(), origin: i.origin, request: i.request, notes: [] as string[] };
    if (!same) return i.store.start({ root, ext, thread: i.thread, first: { ...base, parent_v: null, changed: [], added: [], removed: [], kept: "bản đầu" } })?.versions[0] ?? null;
    const prev = same.versions[same.versions.length - 1]!;
    const diff = await diffAgainst(ext, i.loadPrev?.(prev.file_name) ?? null, i.data, prev.v);
    return i.store.append(same.family, { ...base, parent_v: prev.v, ...diff });
  } catch {
    return null;
  }
}
