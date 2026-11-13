/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B20 — tệp Office CŨ (.doc/.xls/.ppt/.rtf) ⇒ .docx/.xlsx/.pptx qua LibreOffice headless (D140-19, F17)
//
// Trước đây các đuôi này bị từ chối kèm gợi ý "lưu lại thành .docx". Giờ cell đổi định dạng bằng `soffice --headless --convert-to` rồi để
// đường đọc .docx/.xlsx/.pptx có sẵn làm phần còn lại (móc vào `extract-document-text.ts` do chủ file đó thêm - file này chỉ export hàm).
// - MỘT lần đổi một lúc (khoá trong tiến trình): soffice ăn RAM/CPU, hai phiên cùng hồ sơ người dùng sẽ khoá nhau.
// - Mỗi lần một thư mục tạm riêng + hồ sơ LibreOffice riêng (`-env:UserInstallation`) ⇒ không đụng $HOME, không kẹt khoá hồ sơ cũ.
// - Trần 60 s; quá giờ ⇒ giết cả nhóm tiến trình (soffice là script ⇒ oosplash ⇒ soffice.bin), không để soffice.bin mồ côi.
// - Lỗi bất kỳ ⇒ null + log warn có `reason` (không throw). Thư mục tạm luôn dọn.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createLogger } from "../shared/logger.js";

const log = createLogger("legacy-office");

export type LegacyOfficeExt = "doc" | "xls" | "ppt" | "rtf";
export type ModernOfficeExt = "docx" | "xlsx" | "pptx";

export const LEGACY_OFFICE_TIMEOUT_MS = 60_000;

/** đuôi cũ ⇒ đuôi mới (rtf mở bằng Writer ⇒ docx) */
export const LEGACY_OFFICE_TARGET: Readonly<Record<LegacyOfficeExt, ModernOfficeExt>> = { doc: "docx", xls: "xlsx", ppt: "pptx", rtf: "docx" };

export function bizcityIsLegacyOfficeExt(ext: string): ext is LegacyOfficeExt {
  return Object.prototype.hasOwnProperty.call(LEGACY_OFFICE_TARGET, ext.toLowerCase());
}

/** chạy soffice; lỗi / quá giờ ⇒ throw */
export type SofficeRun = (args: string[], opts: { timeoutMs: number; cwd: string }) => Promise<void>;

export type LegacyOfficeDeps = { run?: SofficeRun; timeoutMs?: number };

const defaultRun: SofficeRun = (args, opts) =>
  new Promise((resolve, reject) => {
    // detached ⇒ soffice đứng đầu một nhóm tiến trình riêng, quá giờ giết cả nhóm (-pid)
    const child = spawn("soffice", args, { cwd: opts.cwd, detached: process.platform !== "win32", stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < 2000) stderr += d.toString();
    });
    const timer = setTimeout(() => {
      try {
        if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        /* đã thoát */
      }
      reject(new Error(`timeout ${opts.timeoutMs} ms`));
    }, opts.timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`soffice exit ${code}: ${stderr.slice(0, 300)}`));
    });
  });

// khoá trong tiến trình: chuỗi promise, mỗi lần đổi chờ lần trước xong (lỗi hay không)
let queue: Promise<unknown> = Promise.resolve();
function bizcityWithOfficeLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

/**
 * Đổi một tệp Office cũ sang định dạng mới bằng LibreOffice headless. null = không đổi được (không có soffice, tệp hỏng, quá 60 s…).
 */
export async function bizcityConvertLegacyOffice(
  data: Buffer,
  ext: LegacyOfficeExt,
  deps: LegacyOfficeDeps = {},
): Promise<{ data: Buffer; ext: ModernOfficeExt } | null> {
  const from = String(ext).toLowerCase();
  if (!bizcityIsLegacyOfficeExt(from)) {
    log.warn({ reason: "unsupported_ext", ext }, "Đuôi không phải Office cũ - bỏ qua");
    return null;
  }
  if (!data || data.length === 0) {
    log.warn({ reason: "empty_input", ext: from }, "Tệp Office cũ rỗng");
    return null;
  }
  const to = LEGACY_OFFICE_TARGET[from];
  return bizcityWithOfficeLock(async () => {
    let dir: string | undefined;
    const startedAt = Date.now();
    try {
      dir = await mkdtemp(path.join(tmpdir(), "lo-"));
      const inFile = path.join(dir, `in.${from}`);
      const outDir = path.join(dir, "out");
      await writeFile(inFile, data);
      const profile = pathToFileURL(path.join(dir, "profile")).href;
      await (deps.run ?? defaultRun)(
        [`-env:UserInstallation=${profile}`, "--headless", "--norestore", "--nolockcheck", "--nodefault", "--nofirststartwizard", "--convert-to", to, "--outdir", outDir, inFile],
        { timeoutMs: deps.timeoutMs ?? LEGACY_OFFICE_TIMEOUT_MS, cwd: dir },
      );
      const out = await readFile(path.join(outDir, `in.${to}`)).catch(() => null);
      if (!out || out.length === 0) {
        log.warn({ reason: "no_output", from, to }, "LibreOffice không tạo ra tệp mới");
        return null;
      }
      // docx/xlsx/pptx là zip ⇒ phải mở bằng "PK"
      if (out[0] !== 0x50 || out[1] !== 0x4b) {
        log.warn({ reason: "bad_output", from, to }, "Tệp LibreOffice tạo ra không phải Office mới (không phải zip)");
        return null;
      }
      log.info({ from, to, inBytes: data.length, outBytes: out.length, ms: Date.now() - startedAt }, "Đã đổi tệp Office cũ bằng LibreOffice");
      return { data: out, ext: to };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const reason = /ENOENT/.test(msg) ? "soffice_missing" : /timeout/i.test(msg) ? "timeout" : "convert_failed";
      log.warn({ reason, from, to, error: msg.slice(0, 300) }, "Không đổi được tệp Office cũ");
      return null;
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}
