import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEGENERATE_REPLY_NOTICE, guardDegenerateReply, isDegenerateReply } from "./degenerate-reply.js";

// [2026-10-18 03:48 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-W4 — the real Zalo message of 15:44: "첫DE" then 17 × "DE"
describe("PHASE-0.117 degenerate reply guard", () => {
  const REAL = ["첫DE", ...Array(17).fill("DE")].join("\n");

  it("G1 the real junk message is recognised and replaced by an apology", () => {
    assert.equal(isDegenerateReply(REAL), true);
    const g = guardDegenerateReply(REAL);
    assert.equal(g.replaced, true);
    assert.equal(g.text, DEGENERATE_REPLY_NOTICE);
  });

  it("G2 ordinary answers are never touched: a list, a table, a short repeated word, a long reply, empty", () => {
    for (const t of [
      "Dạ vâng ạ.",
      "1. Thu 5.000.000 ₫\n2. Chi 800.000 ₫\n3. Chi 200.000 ₫\n4. Thu 1.000.000 ₫\n5. Thu 300.000 ₫\n6. Chi 90.000 ₫\n7. Chi 20.000 ₫\n8. Thu 40.000 ₫",
      ["ok", "ok", "ok"].join("\n"),
      ["-", "-", "-", "-", "-", "-", "-", "-", "Ghi chú: xong", "Hết"].join("\n").replace(/-/g, "—"),
      "",
    ]) assert.equal(guardDegenerateReply(t).replaced, false, t.slice(0, 30));
  });

  it("G3 a long line repeated is NOT 'one short token': only short lines (≤ 24 chars) count", () => {
    const longLine = "Em đã ghi xong khoản thu này cho anh rồi ạ.";
    assert.equal(isDegenerateReply(Array(10).fill(longLine).join("\n")), false);
  });

  it("G4 fewer than 8 lines is never degenerate", () => {
    assert.equal(isDegenerateReply(Array(7).fill("DE").join("\n")), false);
    assert.equal(isDegenerateReply(Array(8).fill("DE").join("\n")), true);
  });
});
