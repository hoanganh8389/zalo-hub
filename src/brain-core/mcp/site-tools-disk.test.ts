/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

let dataDir: string;
let disk: typeof import("./site-tools-disk.js");

before(async () => {
  dataDir = setupTestEnv({});
  disk = await import("./site-tools-disk.js");
});
after(() => cleanupTestEnv(dataDir));
beforeEach(() => disk.resetSiteToolsDiskForTest());

describe("site-tools-disk", () => {
  it("lưu rồi đọc lại; tên file là băm, không lộ key", () => {
    disk.bizcitySaveLastGoodTools("7|100001|abcd", [{ name: "automation.run_scenario" }], 1000);
    assert.deepEqual(disk.bizcityLoadLastGoodTools("7|100001|abcd", 2000), [{ name: "automation.run_scenario" }]);
    const files = fs.readdirSync(path.join(dataDir, "site-tools"));
    assert.equal(files.length, 1);
    assert.ok(!files[0]!.includes("100001"));
  });
  it("quá 7 ngày ⇒ bỏ qua", () => {
    disk.bizcitySaveLastGoodTools("k", [{ name: "a" }], 0);
    assert.equal(disk.bizcityLoadLastGoodTools("k", disk.SITE_TOOLS_DISK_MAX_AGE_MS + 1), undefined);
  });
  it("chưa có / hỏng ⇒ undefined, không ném", () => {
    assert.equal(disk.bizcityLoadLastGoodTools("none", 0), undefined);
    disk.bizcitySaveLastGoodTools("bad", [{ name: "a" }], 0);
    const f = fs.readdirSync(path.join(dataDir, "site-tools"))[0]!;
    fs.writeFileSync(path.join(dataDir, "site-tools", f), "{not json");
    assert.equal(disk.bizcityLoadLastGoodTools("bad", 0), undefined);
  });
});
