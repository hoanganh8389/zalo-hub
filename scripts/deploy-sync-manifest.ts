// Bằng chứng "đúng mã đã lên chưa" THAY cho việc tự chọn vài file rồi `wc -c` tay (bài học
// 2026-10-02 ở .github/instructions/zalo-hub-vps-deployment.local.instructions.md §"Kiểm 'đúng mã
// đã lên chưa'"): `web/src/dashboard-api-client.ts` lệch ~3,6 KB mà không ai phát hiện vì bước kiểm
// chỉ chọn 8/9 file đại diện. Công cụ này duyệt TOÀN BỘ cây nguồn, không rút gọn danh sách.
//
// Dùng (end-to-end, một đợt deploy):
//   1. Trên máy dev, NGAY SAU khi sửa xong một đợt code:
//        corepack pnpm deploy:manifest:write          # ghi deploy-manifest.json ở gốc zalo-hub/
//   2. Upload `deploy-manifest.json` CÙNG LÚC với source lên VPS (cùng bước tar/scp/FileZilla,
//      không phải một bước riêng dễ quên).
//   3. Trên VPS, TRƯỚC khi build (`docker compose build`):
//        cd /home/vibeyeuc/zalo-hub && corepack pnpm deploy:manifest:check
//      Phải thấy "0 MISMATCH · 0 MISSING" trước khi build tiếp. MISMATCH/MISSING ⇒ upload lại
//      đúng file đó rồi chạy lại bước 3; EXTRA chỉ là thông tin (file mới trên VPS chưa có trong
//      manifest - không chặn build).
//
// CLI:
//   tsx scripts/deploy-sync-manifest.ts --write [outFile]   (mặc định deploy-manifest.json ở gốc)
//   tsx scripts/deploy-sync-manifest.ts --check [manifestFile]
//
// Quét: src/**, web/src/**, contracts/**, scripts/** - loại `node_modules`, `dist`, `web/dist`,
// `*.test.ts`, và bất kỳ thứ gì dưới `evals/`. Băm sha256 RAW (không chuẩn hoá CRLF→LF như
// `contracts/checksum.ts`): mục đích ở đây là so khớp BYTE THẬT giữa hai máy, không phải so hợp
// đồng xuyên nền tảng.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type FileRecord = { bytes: number; sha256: string };
export type Manifest = { generatedAt: string; files: Record<string, FileRecord> };

export type CheckStatus = "OK" | "MISSING" | "EXTRA" | "MISMATCH";
export type CheckRow = {
  status: CheckStatus;
  file: string;
  manifest?: FileRecord;
  actual?: FileRecord;
};

export function repoRoot(): string {
  // scripts/ nằm ngay dưới gốc zalo-hub/
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

const DEFAULT_ROOTS = ["src", "web/src", "contracts", "scripts"];

const EXCLUDE_DIR_NAMES = new Set(["node_modules", "dist", ".git"]);

/** `web/dist` loại theo đường dẫn tương đối gốc repo, không chỉ theo tên thư mục (tránh loại nhầm `src/dist-something/`). */
function isExcludedRelPath(relPath: string): boolean {
  const norm = relPath.split(path.sep).join("/");
  if (norm.startsWith("web/dist/") || norm === "web/dist") return true;
  if (norm.startsWith("evals/") || norm === "evals") return true;
  if (norm.endsWith(".test.ts") || norm.endsWith(".test.tsx")) return true;
  return false;
}

function walk(absDir: string, root: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch {
    return; // thư mục gốc (vd contracts/) có thể không tồn tại ở một cây rút gọn (test) - bỏ qua, không lỗi
  }
  for (const e of entries) {
    if (e.isDirectory() && EXCLUDE_DIR_NAMES.has(e.name)) continue;
    const abs = path.join(absDir, e.name);
    const rel = path.relative(root, abs);
    if (isExcludedRelPath(rel)) continue;
    if (e.isDirectory()) {
      walk(abs, root, out);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
}

/** Danh sách đường dẫn tương đối (dùng "/" trên mọi OS) của mọi file cần theo dõi, đã sắp xếp ổn định. */
export function listTrackedFiles(root: string, roots: string[] = DEFAULT_ROOTS): string[] {
  const out: string[] = [];
  for (const r of roots) walk(path.join(root, r), root, out);
  return out.map((p) => p.split(path.sep).join("/")).sort();
}

export function hashFile(absPath: string): FileRecord {
  const buf = fs.readFileSync(absPath);
  return { bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") };
}

export function buildManifest(root: string, roots: string[] = DEFAULT_ROOTS): Manifest {
  const files: Record<string, FileRecord> = {};
  for (const rel of listTrackedFiles(root, roots)) {
    files[rel] = hashFile(path.join(root, rel));
  }
  return { generatedAt: new Date().toISOString(), files };
}

export function writeManifestFile(manifest: Manifest, outFile: string): void {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

export function readManifestFile(manifestFile: string): Manifest {
  return JSON.parse(fs.readFileSync(manifestFile, "utf8")) as Manifest;
}

/** So cây hiện tại với một manifest đã ghi trước đó. Không đọc/ghi gì ngoài quét + băm. */
export function checkAgainstManifest(root: string, manifest: Manifest, roots: string[] = DEFAULT_ROOTS): CheckRow[] {
  const current = new Set(listTrackedFiles(root, roots));
  const manifestFiles = new Set(Object.keys(manifest.files));
  const rows: CheckRow[] = [];

  for (const file of [...manifestFiles].sort()) {
    if (!current.has(file)) {
      rows.push({ status: "MISSING", file, manifest: manifest.files[file] });
      continue;
    }
    const actual = hashFile(path.join(root, file));
    const expected = manifest.files[file]!;
    if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
      rows.push({ status: "MISMATCH", file, manifest: expected, actual });
    } else {
      rows.push({ status: "OK", file, manifest: expected, actual });
    }
  }
  for (const file of [...current].sort()) {
    if (!manifestFiles.has(file)) rows.push({ status: "EXTRA", file, actual: hashFile(path.join(root, file)) });
  }
  return rows;
}

/** Dòng in được qua SSH thuần (không bảng, không màu) - MISMATCH trước, rồi MISSING, rồi EXTRA, rồi tóm tắt. */
export function formatCheckReport(rows: CheckRow[]): string {
  const lines: string[] = [];
  const byStatus = (s: CheckStatus) => rows.filter((r) => r.status === s);
  for (const r of byStatus("MISMATCH")) {
    lines.push(
      `MISMATCH ${r.file}  manifest=${r.manifest!.bytes}B/${r.manifest!.sha256.slice(0, 8)}  actual=${r.actual!.bytes}B/${r.actual!.sha256.slice(0, 8)}`,
    );
  }
  for (const r of byStatus("MISSING")) {
    lines.push(`MISSING  ${r.file}  manifest=${r.manifest!.bytes}B/${r.manifest!.sha256.slice(0, 8)}`);
  }
  for (const r of byStatus("EXTRA")) {
    lines.push(`EXTRA    ${r.file}  actual=${r.actual!.bytes}B/${r.actual!.sha256.slice(0, 8)}`);
  }
  const ok = byStatus("OK").length;
  const mismatch = byStatus("MISMATCH").length;
  const missing = byStatus("MISSING").length;
  const extra = byStatus("EXTRA").length;
  lines.push(`TONG: OK=${ok} MISMATCH=${mismatch} MISSING=${missing} EXTRA=${extra}`);
  return lines.join("\n");
}

/** exit 1 nếu có MISMATCH hoặc MISSING; EXTRA/OK không chặn */
export function exitCodeFor(rows: CheckRow[]): 0 | 1 {
  return rows.some((r) => r.status === "MISMATCH" || r.status === "MISSING") ? 1 : 0;
}

function parseArgs(argv: string[]): { mode: "write" | "check" | null; file?: string } {
  if (argv.includes("--write")) {
    const i = argv.indexOf("--write");
    return { mode: "write", file: argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[i + 1] : undefined };
  }
  if (argv.includes("--check")) {
    const i = argv.indexOf("--check");
    return { mode: "check", file: argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[i + 1] : undefined };
  }
  return { mode: null };
}

async function main(): Promise<number> {
  const { mode, file } = parseArgs(process.argv.slice(2));
  const root = repoRoot();
  const defaultFile = path.join(root, "deploy-manifest.json");

  if (mode === "write") {
    const outFile = file ? path.resolve(root, file) : defaultFile;
    const manifest = buildManifest(root);
    writeManifestFile(manifest, outFile);
    console.log(`đã ghi ${outFile} (${Object.keys(manifest.files).length} file)`);
    return 0;
  }
  if (mode === "check") {
    const manifestFile = file ? path.resolve(root, file) : defaultFile;
    if (!fs.existsSync(manifestFile)) {
      console.error(`Không thấy manifest ${manifestFile} - chạy "pnpm deploy:manifest:write" trên máy dev rồi upload file này lên trước.`);
      return 1;
    }
    const manifest = readManifestFile(manifestFile);
    const rows = checkAgainstManifest(root, manifest);
    console.log(formatCheckReport(rows));
    return exitCodeFor(rows);
  }
  console.error("Dùng: tsx scripts/deploy-sync-manifest.ts --write [outFile] | --check [manifestFile]");
  return 2;
}

const chayTrucTiep = process.argv[1]
  ? import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").replace(/^.*\//, ""))
  : false;
if (chayTrucTiep) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("deploy-sync-manifest thất bại:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
