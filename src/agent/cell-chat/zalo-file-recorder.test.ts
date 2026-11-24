import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";

// [2026-10-13 02:30 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.106 S106-B4 (Q106-5) — files an owner/staff Zalo turn BUILT are listed; forwards and failures never change the send.
let dataDir: string;
let rec: typeof import("./zalo-file-recorder.js");
let tmp: typeof import("../../shared/temp-file-store.js");
let store: typeof import("./cell-chat-media-store.js");
let out: typeof import("./cell-output.js");

before(async () => {
  dataDir = setupTestEnv();
  rec = await import("./zalo-file-recorder.js");
  tmp = await import("../../shared/temp-file-store.js");
  store = await import("./cell-chat-media-store.js");
  out = await import("./cell-output.js");
});
after(() => cleanupTestEnv(dataDir));

const ctx = { tenantId: 7, accountId: "100001", ownerHash: "ab".repeat(32), sessionId: "zalo1_100001", traceId: "t1" };

describe("recordingZaloApi", () => {
  it("copies a tool-built attachment BEFORE the send (the tool deletes it right after), then sends unchanged", async () => {
    const sent: unknown[][] = [];
    const api = { sendMessage: async (...a: unknown[]) => (sent.push(a), { ok: true }), other: () => "kept" } as never;
    const made: import("./cell-output.js").CellOutput[] = [];
    const wrapped = rec.recordingZaloApi(api, ctx, made);
    await tmp.withNamedTempFile("danh-sach.xlsx", Buffer.from("PK-fake"), async (p) => {
      const r = await (wrapped as any).sendMessage({ msg: "File đây ạ", attachments: [p] }, "thread", 0);
      assert.deepEqual(r, { ok: true });
      assert.deepEqual(sent[0]![0], { msg: "File đây ạ", attachments: [p] }, "the real send gets the exact same message");
    });
    assert.equal(made.length, 1);
    assert.deepEqual([made[0]!.name, made[0]!.kind, made[0]!.via, made[0]!.session_id, made[0]!.bytes], ["danh-sach.xlsx", "spreadsheet", "zalo", "zalo1_100001", 7]);
    const got = store.getCellChatMedia(7, made[0]!.media_id);
    assert.equal(got.status, "ok");
    if (got.status === "ok") assert.equal(fs.readFileSync(got.file, "utf8"), "PK-fake");
    assert.equal((wrapped as any).other(), "kept", "every other method is the real one");
  });

  it("ignores text-only messages, forwarded files outside the tool temp store, and a failed copy; the send still happens", async () => {
    const sent: unknown[] = [];
    const api = { sendMessage: async (m: unknown) => (sent.push(m), 1) } as never;
    const made: import("./cell-output.js").CellOutput[] = [];
    const wrapped = rec.recordingZaloApi(api, ctx, made, async () => { throw new Error("disk full"); });
    await (wrapped as any).sendMessage({ msg: "Đang vẽ ảnh…" }, "t", 0);
    await (wrapped as any).sendMessage({ msg: "x", attachments: ["/srv/shared-files/bang-gia.pdf"] }, "t", 0);
    await tmp.withNamedTempFile("a.png", Buffer.from("png"), async (p) => { await (wrapped as any).sendMessage({ msg: "y", attachments: [p] }, "t", 0); });
    assert.equal(sent.length, 3, "all three sends went out");
    assert.equal(made.length, 0);
  });

  it("isToolTempFile: only files under the tmp store; and the session id fits the site column", () => {
    assert.equal(tmp.isToolTempFile("/srv/shared-files/x.pdf"), false);
    assert.equal(tmp.isToolTempFile("../../etc/passwd"), false);
    assert.equal(rec.zaloSessionId("100001"), "zalo1_100001");
    assert.ok(rec.zaloSessionId("9".repeat(100)).length <= 64);
    assert.match(out.toCellOutput({ mediaId: "cm_" + "b".repeat(24), name: "a.mp3", mime: "audio/mpeg", bytes: 1, expiresAt: 0 }, { traceId: "t", sessionId: "s", via: "zalo" }).kind, /audio/);
  });
});
