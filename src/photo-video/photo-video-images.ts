/**
 * Bizcity Central Brain - gom ảnh của MỘT thread từ đĩa cell cho việc "video từ ảnh" (PHASE-0.110 S110-B4, doc 20 §1-§3, D110-2).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 *
 * Ảnh Zalo đã được `persistBatchImages` tải về `DATA_DIR/media/<account>/<thread>/<msgId>-<i>.<ext>` (giữ MEDIA_RETENTION_DAYS ngày).
 * Tool KHÔNG nhận đường dẫn từ model (G110-12): ở đây tự đọc thư mục của thread. Đường dẫn trả ra luôn tương đối DATA_DIR và được kiểm
 * nằm trong `DATA_DIR/media` trước khi đọc/ upload (chống `..`).
 */
// [2026-10-14 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 — new file.

import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../config/env.js";
import { threadMediaRelDir } from "../conversation/media-store.js";
import { readImageSize } from "../zalo/zalo-image-variant.js";
import type { PhotoCandidate } from "./photo-video-plan.js";

/** Tuyệt đối an toàn của một đường dẫn tương đối: phải nằm dưới `<root>/media/`. null nếu không. */
export function resolveMediaPath(relPath: string, root: string = dataDir): string | null {
  const mediaRoot = path.join(root, "media") + path.sep;
  const abs = path.resolve(root, relPath);
  return abs.startsWith(mediaRoot) ? abs : null;
}

/**
 * Liệt kê ảnh của thread (chưa lọc theo thời gian/kích thước — `selectPhotos` làm việc đó). `readSize` tiêm được để test không cần ảnh thật.
 * Không ném lỗi: thư mục chưa tồn tại ⇒ [].
 */
export function listThreadPhotos(
  accountId: string,
  threadId: string,
  opts: { root?: string; readSize?: (data: Buffer) => { width: number; height: number } | null } = {},
): PhotoCandidate[] {
  const root = opts.root ?? dataDir;
  const readSize = opts.readSize ?? readImageSize;
  const rel = threadMediaRelDir(accountId, threadId);
  const dir = path.join(root, rel);
  let names: string[];
  try {
    names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
  const out: PhotoCandidate[] = [];
  for (const name of names) {
    const relPath = `${rel}/${name}`;
    const abs = path.join(root, relPath);
    try {
      const st = fs.statSync(abs);
      let width: number | null = null;
      let height: number | null = null;
      // webp/gif không có bộ đọc kích thước của cell ⇒ null; `selectPhotos` loại chúng theo ĐUÔI trước khi xét kích thước
      const size = readSize(fs.readFileSync(abs));
      if (size) {
        width = size.width;
        height = size.height;
      }
      out.push({ relPath, mtimeMs: st.mtimeMs, width, height });
    } catch {
      out.push({ relPath, mtimeMs: 0, width: null, height: null });
    }
  }
  return out;
}
