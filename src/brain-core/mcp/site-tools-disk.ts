/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
/**
 * [2026-10-10 12:30 AM Johnny Chu - Chu Hoàng Anh] R-AF-16 — danh sách công cụ TỐT gần nhất của một principal, giữ qua lần cell khởi
 * động lại. Ca thật 2026-10-09 20:04: cell vừa deploy (bộ nhớ trống) + tools/list của site 504 ⇒ lượt "đăng web" không có công cụ kịch
 * bản, bot nói "chưa có công cụ đăng lên website". Bản trong bộ nhớ (`lastGood` ở site-tools.ts) mất khi container đổi; bản này nằm
 * trong volume dữ liệu.
 *
 * File: `<DATA_DIR>/site-tools/<sha256(key)>.json` = { at, tools } — tên băm (key có hash của principal), nội dung chỉ là mô tả công cụ
 * của site (tên, schema, _meta), không có bí mật. Ghi nguyên tử (tmp + rename), chỉ khi danh sách đổi; bản cũ hơn 7 ngày bị bỏ qua.
 * Mọi lỗi I/O đều nuốt: đây là lưới an toàn, không bao giờ được làm hỏng lượt.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "../../config/env.js";

export const SITE_TOOLS_DISK_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const lastWritten = new Map<string, string>();

function dir(): string {
  return path.join(dataDir, "site-tools");
}

function fileOf(key: string): string {
  return path.join(dir(), createHash("sha256").update(key).digest("hex").slice(0, 32) + ".json");
}

/** Ghi (không chờ) khi danh sách khác lần ghi trước của cùng key */
export function bizcitySaveLastGoodTools<T>(key: string, tools: readonly T[], now = Date.now()): void {
  try {
    const body = JSON.stringify(tools);
    const sig = createHash("sha256").update(body).digest("hex");
    if (lastWritten.get(key) === sig) return;
    lastWritten.set(key, sig);
    fs.mkdirSync(dir(), { recursive: true });
    const f = fileOf(key);
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `{"at":${now},"tools":${body}}`);
    fs.renameSync(tmp, f);
  } catch {
    /* lưới an toàn - không bao giờ làm hỏng lượt */
  }
}

/** Đọc bản đã lưu; không có / hỏng / quá cũ ⇒ undefined */
export function bizcityLoadLastGoodTools<T>(key: string, now = Date.now()): T[] | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(key), "utf8")) as { at?: unknown; tools?: unknown };
    if (typeof raw.at !== "number" || !Array.isArray(raw.tools) || raw.tools.length === 0) return undefined;
    if (now - raw.at > SITE_TOOLS_DISK_MAX_AGE_MS) return undefined;
    return raw.tools as T[];
  } catch {
    return undefined;
  }
}

export function resetSiteToolsDiskForTest(): void {
  lastWritten.clear();
  try {
    fs.rmSync(dir(), { recursive: true, force: true });
  } catch {
    /* noop */
  }
}
