// @axis twin-agent-axis@1 seam SEAM-7
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

/** 2026-10-01: a file the cell could not queue must never be confirmed as "đã lưu" to the owner */
let dataDir: string;
let oc: typeof import("./owner-capture.js");

before(async () => {
  dataDir = setupTestEnv();
  oc = await import("./owner-capture.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const doc = { msgId: "m1", isSelf: false, images: [], documentUrl: "https://file.example/no/abc", documentFileName: "Ke hoach.doc" } as unknown as ParsedMessage;

describe("owner-capture · outcome", () => {
  it("legacy .doc without extension in the URL is still an attachment item", () => {
    const a = oc.attachmentsOf([doc]);
    assert.equal(a.length, 1);
    assert.deepEqual(a[0]!.item, { kind: "file", url: "https://file.example/no/abc", file_name: "Ke hoach.doc", msg_id: "m1" });
  });

  it("tenant unknown (cannot queue) ⇒ reported as failed, not queued", async () => {
    const r = await oc.captureOwnerFilesDetailed({ tenantId: 0, accountId: "acc", userHash: "h", traceId: "t" }, [doc]);
    assert.deepEqual(r, { queued: 0, duplicate: 0, failed: 1 });
    assert.equal(await oc.captureOwnerFiles({ tenantId: 0, accountId: "acc", userHash: "h", traceId: "t" }, [doc]), 0);
  });

  it("failed-note forbids saying 'đã lưu'", () => {
    assert.match(oc.captureFailedNoteLine(1), /CHƯA được gửi đi lưu/);
    assert.match(oc.captureFailedNoteLine(1), /không nói "đã lưu"/);
  });

  it("captureOwnerCard: hub sink off (tenantId<=0) ⇒ unavailable", async () => {
    const r = await oc.captureOwnerCard({ tenantId: 0, accountId: "acc", userHash: "h", traceId: "t" }, { msgId: "m1", index: 0, card: { kind: "nutri.meal", title: "x", tags: [], fields: {}, confidence: 0.8 } });
    assert.equal(r, "unavailable");
  });
});

// [2026-10-18 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — a file sent while a meeting is open carries the meeting card; otherwise the payload is unchanged
describe("fileCaptureEvent meeting tag (S121-M3)", () => {
  it("meetingTag ⇒ item.card = tags only; none ⇒ no card key at all (1.0.0 bytes unchanged)", () => {
    const doc = { msgId: "m1", isSelf: false, images: [], text: "", documentUrl: "https://x/a.pdf", documentFileName: "a.pdf" } as unknown as ParsedMessage;
    const [a] = oc.attachmentsOf([doc]);
    const base = { tenantId: 7, accountId: "acc", userHash: "h", traceId: "t" };
    const tagged = oc.fileCaptureEvent({ ...base, meetingTag: "hop-20261018-kho-ab12" }, a!, new Date("2026-10-18T00:00:00Z"));
    assert.deepEqual((tagged.items[0] as { card?: unknown }).card, { kind: "", title: "", tags: ["hop-20261018-kho-ab12"], fields: {}, confidence: 0 });
    const plain = oc.fileCaptureEvent(base, a!, new Date("2026-10-18T00:00:00Z"));
    assert.equal("card" in (plain.items[0] as object), false);
    assert.equal(plain.contract, "owner-capture@1.0.0");
  });
});
