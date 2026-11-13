/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 09:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-B20 — đổi Office cũ bằng soffice giả: đúng lệnh, đúng đuôi, một lần một lúc, lỗi ⇒ null, dọn tạm
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { bizcityConvertLegacyOffice, bizcityIsLegacyOfficeExt, type SofficeRun } from "./legacy-office.js";

const ZIP = Buffer.from("PK\x03\x04fake-office-zip", "binary");

/** soffice giả: ghi <outdir>/in.<to> như LibreOffice thật */
function fakeSoffice(o: { out?: Buffer; delayMs?: number; fail?: Error } = {}) {
  const calls: { args: string[]; cwd: string }[] = [];
  let active = 0;
  let maxActive = 0;
  const run: SofficeRun = async (args, opts) => {
    calls.push({ args, cwd: opts.cwd });
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
      if (o.fail) throw o.fail;
      const to = args[args.indexOf("--convert-to") + 1]!;
      const outDir = args[args.indexOf("--outdir") + 1]!;
      await mkdir(outDir, { recursive: true });
      if (o.out !== undefined) await writeFile(path.join(outDir, `in.${to}`), o.out);
    } finally {
      active--;
    }
  };
  return { run, calls, maxActive: () => maxActive };
}

describe("bizcityConvertLegacyOffice", () => {
  it("doc/xls/ppt/rtf ⇒ docx/xlsx/pptx/docx, đúng cờ headless + hồ sơ riêng + outdir", async () => {
    const cases = [
      ["doc", "docx"],
      ["xls", "xlsx"],
      ["ppt", "pptx"],
      ["rtf", "docx"],
    ] as const;
    for (const [from, to] of cases) {
      const f = fakeSoffice({ out: ZIP });
      const r = await bizcityConvertLegacyOffice(Buffer.from("old"), from, { run: f.run });
      assert.ok(r, from);
      assert.equal(r.ext, to);
      assert.deepEqual(r.data, ZIP);
      const a = f.calls[0]!.args;
      assert.ok(a.includes("--headless"));
      assert.equal(a[a.indexOf("--convert-to") + 1], to);
      assert.ok(a.some((x) => x.startsWith("-env:UserInstallation=file:")));
      assert.ok(a[a.length - 1]!.endsWith(`in.${from}`));
    }
  });

  it("một lần đổi một lúc (khoá trong tiến trình), lần lỗi không chặn lần sau", async () => {
    const f = fakeSoffice({ out: ZIP, delayMs: 30 });
    const bad = fakeSoffice({ fail: new Error("boom"), delayMs: 10 });
    const rs = await Promise.all([
      bizcityConvertLegacyOffice(Buffer.from("a"), "doc", { run: f.run }),
      bizcityConvertLegacyOffice(Buffer.from("b"), "xls", { run: bad.run }),
      bizcityConvertLegacyOffice(Buffer.from("c"), "ppt", { run: f.run }),
    ]);
    assert.equal(f.maxActive(), 1);
    assert.equal(rs[0]?.ext, "docx");
    assert.equal(rs[1], null);
    assert.equal(rs[2]?.ext, "pptx");
  });

  it("lỗi ⇒ null: soffice lỗi / không có / quá giờ / không ra tệp / ra tệp không phải zip / rỗng / đuôi lạ", async () => {
    assert.equal(await bizcityConvertLegacyOffice(Buffer.from("x"), "doc", { run: fakeSoffice({ fail: new Error("exit 1") }).run }), null);
    const enoent = Object.assign(new Error("spawn soffice ENOENT"), { code: "ENOENT" });
    assert.equal(await bizcityConvertLegacyOffice(Buffer.from("x"), "doc", { run: fakeSoffice({ fail: enoent }).run }), null);
    assert.equal(await bizcityConvertLegacyOffice(Buffer.from("x"), "doc", { run: fakeSoffice({ fail: new Error("timeout 60000 ms") }).run }), null);
    assert.equal(await bizcityConvertLegacyOffice(Buffer.from("x"), "doc", { run: fakeSoffice({}).run }), null);
    assert.equal(await bizcityConvertLegacyOffice(Buffer.from("x"), "doc", { run: fakeSoffice({ out: Buffer.from("not zip") }).run }), null);
    assert.equal(await bizcityConvertLegacyOffice(Buffer.alloc(0), "doc", { run: fakeSoffice({ out: ZIP }).run }), null);
    assert.equal(await bizcityConvertLegacyOffice(Buffer.from("x"), "pdf" as never, { run: fakeSoffice({ out: ZIP }).run }), null);
  });

  it("thư mục tạm luôn dọn (thành công lẫn lỗi)", async () => {
    const ok = fakeSoffice({ out: ZIP });
    await bizcityConvertLegacyOffice(Buffer.from("x"), "doc", { run: ok.run });
    const bad = fakeSoffice({ fail: new Error("x") });
    await bizcityConvertLegacyOffice(Buffer.from("x"), "xls", { run: bad.run });
    for (const c of [...ok.calls, ...bad.calls]) assert.equal(existsSync(c.cwd), false);
  });

  it("bizcityIsLegacyOfficeExt", () => {
    assert.equal(bizcityIsLegacyOfficeExt("DOC"), true);
    assert.equal(bizcityIsLegacyOfficeExt("rtf"), true);
    assert.equal(bizcityIsLegacyOfficeExt("docx"), false);
    assert.equal(bizcityIsLegacyOfficeExt("toString"), false);
  });
});
