// [2026-10-24 09:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-23 — files still being built for a chat (case 14114/14115)
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { clearFilePending, markFilePending, pendingFilesOf, PENDING_FILE_TTL_MS, resetPendingFiles } from "./pending-files.js";

describe("pending-files — a file still being built after the answer", () => {
  beforeEach(() => resetPendingFiles());

  it("mark ⇒ visible with seconds since start; clear on done ⇒ gone", () => {
    markFilePending("100006", "g-zeus", { format: "XLSX", startedAt: 1_000, label: "Kế hoạch thử nghiệm" }, 1_000);
    assert.deepEqual(pendingFilesOf("100006", "g-zeus", 31_000), [{ format: "xlsx", since_s: 30, label: "Kế hoạch thử nghiệm" }]);
    clearFilePending("100006", "g-zeus", "xlsx");
    assert.deepEqual(pendingFilesOf("100006", "g-zeus", 32_000), []);
  });

  it("per account + thread; one entry per format; clear without format clears the chat", () => {
    markFilePending("a", "t1", { format: "xlsx", startedAt: 0 }, 0);
    markFilePending("a", "t1", { format: "docx", startedAt: 5_000 }, 5_000);
    markFilePending("a", "t1", { format: "xlsx", startedAt: 9_000 }, 9_000); // the same format again restarts its clock
    markFilePending("a", "t2", { format: "pdf", startedAt: 0 }, 0);
    assert.deepEqual(pendingFilesOf("a", "t1", 10_000).map((p) => [p.format, p.since_s]), [["docx", 5], ["xlsx", 1]]);
    assert.equal(pendingFilesOf("b", "t1", 10_000).length, 0);
    clearFilePending("a", "t1");
    assert.equal(pendingFilesOf("a", "t1", 10_000).length, 0);
    assert.equal(pendingFilesOf("a", "t2", 10_000).length, 1);
  });

  it("an entry expires by itself after 10 minutes (a crash never leaves a ghost); empty ids are ignored", () => {
    markFilePending("a", "t", { format: "xlsx", startedAt: 0 }, 0);
    assert.equal(pendingFilesOf("a", "t", PENDING_FILE_TTL_MS - 1).length, 1);
    assert.equal(pendingFilesOf("a", "t", PENDING_FILE_TTL_MS).length, 0);
    markFilePending("", "t", { format: "xlsx", startedAt: 0 }, 0);
    assert.equal(pendingFilesOf("", "t", 1).length, 0);
  });
});
