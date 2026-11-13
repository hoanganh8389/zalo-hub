import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { BIZ_CENTRAL_BRAIN } from "./authorship.js";

/**
 * R-BIZ-CENTRAL-BRAIN R-BCB-6/7 (PHASE-0.90 S90-G2): the authorship stamp ships with the cell and the upstream MIT
 * notices stay. Fails if NOTICE.md, the LICENSE line, the Docker copy or the registration number go missing.
 */
const root = path.resolve(import.meta.dirname, "..", "..");
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

describe("Bizcity Central Brain stamp", () => {
  it("authorship.ts mang tên tác phẩm, tác giả, số đăng ký 8877/2026/QTG", () => {
    assert.equal(BIZ_CENTRAL_BRAIN.name, "Bizcity Central Brain");
    assert.match(BIZ_CENTRAL_BRAIN.author, /Chu Hoàng Anh/);
    assert.equal(BIZ_CENTRAL_BRAIN.registration.certificate_no, "8877/2026/QTG");
  });

  it("NOTICE.md + LICENSE có dấu tác giả; dòng MIT gốc còn nguyên", () => {
    const notice = read("NOTICE.md");
    assert.match(notice, /Bizcity Central Brain/);
    assert.match(notice, /8877\/2026\/QTG/);
    const license = read("LICENSE");
    assert.match(license, /Chu Hoàng Anh \(Johnny Chu\) - Bizcity Central Brain/);
    assert.match(license, /Copyright \(c\) 2026 Vu Van Hai/, "giữ bản quyền gốc (MIT)");
    assert.match(license, /Copyright \(c\) 2026 Minh Do/, "giữ bản quyền gốc (MIT)");
  });

  it("image Docker chứa LICENSE + NOTICE.md", () => {
    assert.match(read("Dockerfile"), /COPY LICENSE NOTICE\.md/);
  });
});
