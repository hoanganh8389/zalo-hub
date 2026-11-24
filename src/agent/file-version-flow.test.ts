import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createVersionStore } from "../file-versions/version-store.js";
import { runVersionFlow, type VersionFlowDeps } from "./file-version-flow.js";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §13 FV-8 — lệnh phiên bản (mọi loại file)
const NOW = new Date("2026-10-18T09:30:00Z");

function setup(withFamily = true) {
  const store = createVersionStore(fs.mkdtempSync(path.join(os.tmpdir(), "fvf-")));
  if (withFamily) {
    const fam = store.start({ root: "bao-cao", ext: "xlsx", thread: "a:t", first: { parent_v: null, file_name: "bao-cao.xlsx", sha: "b1", at: NOW.toISOString(), origin: "tool", request: "lập báo cáo", changed: [], added: [], removed: [], kept: "", notes: [] } })!;
    store.append(fam.family, { parent_v: 1, file_name: "bao-cao - v2 sửa 20261018-1630.xlsx", sha: "b2", at: NOW.toISOString(), origin: "tool", request: "thêm cột", changed: [], added: [], removed: [], kept: "", notes: [] });
  }
  const delivered: string[] = [];
  const deps: VersionFlowDeps = {
    store,
    thread: "a:t",
    now: NOW,
    tz: "Asia/Ho_Chi_Minh",
    chatDocs: () => [{ relPath: "media/a/t/doc-gen1--bao-cao.xlsx", fileName: "bao-cao.xlsx", savedAt: NOW.getTime() - 60_000 }],
    loadDoc: () => Buffer.from("x"),
    deliver: async (name) => (delivered.push(name), "ok"),
  };
  return { deps, delivered };
}

describe("runVersionFlow", () => {
  it("F1 'lịch sử sửa' lists v1…vn; nothing yet ⇒ said plainly; not a command ⇒ untouched", async () => {
    const s = setup();
    assert.match((await runVersionFlow("lịch sử sửa", s.deps))!.reply, /Lịch sử sửa «bao-cao» \(2 bản\)/);
    assert.match((await runVersionFlow("lịch sử sửa", setup(false).deps))!.reply, /chưa có lịch sử phiên bản/);
    assert.equal(await runVersionFlow("báo cáo tuần này thế nào", s.deps), undefined);
  });
  it("F2 'gửi bản v1' re-delivers that file; a version whose file expired points to the web register; an unknown v lists what exists", async () => {
    const s = setup();
    assert.match((await runVersionFlow("gửi lại bản v1", s.deps))!.reply, /Em gửi lại bản v1/);
    assert.deepEqual(s.delivered, ["bao-cao.xlsx"]);
    assert.match((await runVersionFlow("gửi bản v2", s.deps))!.reply, /quá hạn lưu .* Zalo Second Brain/);
    assert.match((await runVersionFlow("gửi bản v9", s.deps))!.reply, /chỉ có các bản v1, v2/);
  });
  it("F3 'sửa từ bản v1, thêm cột quý' re-delivers v1 and hands the edit on (followUp)", async () => {
    const s = setup();
    const r = await runVersionFlow("sửa từ bản v1, thêm cột quý", s.deps);
    assert.equal(r!.followUp, "sửa lại thêm cột quý");
    assert.deepEqual(s.delivered, ["bao-cao.xlsx"]);
  });
});
