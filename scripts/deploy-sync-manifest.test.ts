import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  buildManifest,
  checkAgainstManifest,
  exitCodeFor,
  formatCheckReport,
  listTrackedFiles,
  readManifestFile,
  writeManifestFile,
} from "./deploy-sync-manifest.js";

/** Cây thư mục nhỏ mô phỏng gốc zalo-hub/ (src/, web/src/, contracts/, scripts/) trong một thư mục
 * tạm - không đụng cây thật, để test write/check không cần shell ra chính script (logic lõi là hàm
 * thuần export được, import trực tiếp). */
let tmpRoot: string;

function write(rel: string, content: string): void {
  const abs = path.join(tmpRoot, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
}

before(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-sync-manifest-test-"));
  write("src/a.ts", "export const a = 1;\n");
  write("src/sub/b.ts", "export const b = 2;\n");
  write("src/a.test.ts", "// phải bị loại - đuôi .test.ts\n");
  write("web/src/c.tsx", "export const C = () => null;\n");
  write("web/dist/bundle.js", "// phải bị loại - web/dist là output build\n");
  write("contracts/fixtures/x.json", "{}\n");
  write("scripts/tool.ts", "// 1\n");
  write("node_modules/pkg/index.js", "// phải bị loại - node_modules\n");
  write("evals/case.json", "// phải bị loại - evals/\n");
});

after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("listTrackedFiles", () => {
  it("chỉ lấy src/**, web/src/**, contracts/**, scripts/**; loại node_modules, web/dist, *.test.ts, evals/", () => {
    const files = listTrackedFiles(tmpRoot);
    assert.deepEqual(files, ["contracts/fixtures/x.json", "scripts/tool.ts", "src/a.ts", "src/sub/b.ts", "web/src/c.tsx"]);
  });
});

describe("buildManifest / write / check", () => {
  it("--write sinh đúng hình dạng {generatedAt, files:{bytes, sha256}}", () => {
    const manifest = buildManifest(tmpRoot);
    assert.ok(typeof manifest.generatedAt === "string" && manifest.generatedAt.length > 0);
    assert.equal(Object.keys(manifest.files).length, 5);
    const a = manifest.files["src/a.ts"]!;
    assert.equal(a.bytes, Buffer.byteLength("export const a = 1;\n", "utf8"));
    assert.equal(a.sha256.length, 64);
  });

  it("--check trên cây KHÔNG đổi gì -> toàn OK, exit 0", () => {
    const manifest = buildManifest(tmpRoot);
    const manifestFile = path.join(tmpRoot, "deploy-manifest.json");
    writeManifestFile(manifest, manifestFile);
    const reread = readManifestFile(manifestFile);
    const rows = checkAgainstManifest(tmpRoot, reread);
    assert.ok(rows.every((r) => r.status === "OK"));
    assert.equal(exitCodeFor(rows), 0);
  });

  it("--check phát hiện MISMATCH khi nội dung file đổi (byte/hash khác)", () => {
    const manifest = buildManifest(tmpRoot);
    write("src/a.ts", "export const a = 999999;\n"); // đổi SAU khi chụp manifest
    const rows = checkAgainstManifest(tmpRoot, manifest);
    const row = rows.find((r) => r.file === "src/a.ts");
    assert.equal(row?.status, "MISMATCH");
    assert.notEqual(row?.manifest?.sha256, row?.actual?.sha256);
    assert.equal(exitCodeFor(rows), 1);
    // khôi phục cho test sau
    write("src/a.ts", "export const a = 1;\n");
  });

  it("--check phát hiện MISSING khi file bị xoá sau khi chụp manifest", () => {
    const manifest = buildManifest(tmpRoot);
    const removedPath = path.join(tmpRoot, "src/sub/b.ts");
    const backup = fs.readFileSync(removedPath, "utf8");
    fs.rmSync(removedPath);
    try {
      const rows = checkAgainstManifest(tmpRoot, manifest);
      const row = rows.find((r) => r.file === "src/sub/b.ts");
      assert.equal(row?.status, "MISSING");
      assert.equal(exitCodeFor(rows), 1);
    } finally {
      write("src/sub/b.ts", backup);
    }
  });

  it("--check báo EXTRA cho file mới không có trong manifest nhưng KHÔNG chặn exit", () => {
    const manifest = buildManifest(tmpRoot);
    write("src/new-file.ts", "export const n = 1;\n");
    try {
      const rows = checkAgainstManifest(tmpRoot, manifest);
      const row = rows.find((r) => r.file === "src/new-file.ts");
      assert.equal(row?.status, "EXTRA");
      // EXTRA một mình không nâng exit code lên 1
      const onlyExtra = rows.filter((r) => r.status !== "OK");
      assert.ok(onlyExtra.every((r) => r.status === "EXTRA"));
      assert.equal(exitCodeFor(rows), 0);
    } finally {
      fs.rmSync(path.join(tmpRoot, "src/new-file.ts"));
    }
  });

  it("formatCheckReport in được dạng dòng thuần (không bảng) kèm dòng TONG", () => {
    const manifest = buildManifest(tmpRoot);
    write("src/a.ts", "export const a = 2;\n");
    try {
      const rows = checkAgainstManifest(tmpRoot, manifest);
      const text = formatCheckReport(rows);
      assert.ok(text.includes("MISMATCH src/a.ts"));
      assert.ok(/TONG: OK=\d+ MISMATCH=\d+ MISSING=\d+ EXTRA=\d+/.test(text));
    } finally {
      write("src/a.ts", "export const a = 1;\n");
    }
  });
});
