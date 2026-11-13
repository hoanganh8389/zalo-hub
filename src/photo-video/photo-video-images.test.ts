// [2026-10-14 09:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B4 — gom ảnh thread từ đĩa: thư mục đúng phép chuẩn hoá, bộ đọc kích thước tiêm, chống thoát khỏi media/
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let images: typeof import("./photo-video-images.js");
let tmp: string;

before(async () => {
  dataDir = setupTestEnv();
  images = await import("./photo-video-images.js");
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pv-img-"));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  cleanupTestEnv(dataDir);
});

describe("photo-video-images (S110-B4)", () => {
  it("liệt kê ảnh của đúng thread (account/thread đã chuẩn hoá), kèm kích thước từ bộ đọc tiêm", () => {
    const dir = path.join(tmp, "media", "100001", "u_1");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "11-0.jpg"), "a");
    fs.writeFileSync(path.join(dir, "12-0.png"), "b");
    fs.mkdirSync(path.join(tmp, "media", "100001", "khac"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "media", "100001", "khac", "99-0.jpg"), "c");
    const sizes = new Map<string, { width: number; height: number }>([["a", { width: 1000, height: 1600 }], ["b", { width: 600, height: 400 }]]);
    const r = images.listThreadPhotos("100001", "u 1", { root: tmp, readSize: (buf) => sizes.get(buf.toString()) ?? null });
    assert.deepEqual(r.map((c) => c.relPath).sort(), ["media/100001/u_1/11-0.jpg", "media/100001/u_1/12-0.png"], "chuẩn hoá 'u 1' ⇒ 'u_1' như đường ghi; thread khác không lẫn vào");
    assert.deepEqual(r.find((c) => c.relPath.endsWith("11-0.jpg"))!.width, 1000);
    assert.ok(r.every((c) => c.mtimeMs > 0));
  });

  it("thư mục chưa có ⇒ rỗng, không ném", () => {
    assert.deepEqual(images.listThreadPhotos("999", "nobody", { root: tmp }), []);
  });

  it("không đọc được kích thước ⇒ width/height null (selectPhotos sẽ loại 'unreadable')", () => {
    const dir = path.join(tmp, "media", "100002", "u2");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "5-0.webp"), "w");
    const r = images.listThreadPhotos("100002", "u2", { root: tmp, readSize: () => null });
    assert.equal(r.length, 1);
    assert.equal(r[0]!.width, null);
  });

  it("resolveMediaPath chỉ chấp nhận đường dẫn dưới media/ (chặn ..)", () => {
    assert.equal(images.resolveMediaPath("media/a/b/1-0.jpg", tmp), path.join(tmp, "media", "a", "b", "1-0.jpg"));
    assert.equal(images.resolveMediaPath("media/../config/secret.txt", tmp), null);
    assert.equal(images.resolveMediaPath("../x.jpg", tmp), null);
    assert.equal(images.resolveMediaPath("cell-chat-media/0/cm_x.bin", tmp), null);
  });
});
