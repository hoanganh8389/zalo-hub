import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UNBACKED_OUTREACH_NOTICE, claimsOutreachSend, guardUnbackedOutreachClaims } from "./unbacked-outreach-claim.js";

// [2026-10-18 00:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — the real 23:28 reply slipped through because of the ** around the name
const REAL = "Dạ, em đã gửi thành công tin nhắn tới **Tranghana Nutritionist** (16:31 17/10/2026) với nội dung:\n\nChị Trang Hana ơi, anh Chu nhờ em nhắn chị";
const approve = (out: unknown) => [{ toolResults: [{ toolName: "approve_outbound", output: out }] }];

describe("PHASE-0.120 markdown-bold name (live 23:28)", () => {
  it("M1 the real reply is a claim even with ** around the name; 'đã gửi thành công' alone too", () => {
    assert.equal(claimsOutreachSend(REAL), true);
    assert.equal(guardUnbackedOutreachClaims(REAL, []).text, UNBACKED_OUTREACH_NOTICE);
    assert.equal(guardUnbackedOutreachClaims("Em đã gửi thành công ạ", []).text, UNBACKED_OUTREACH_NOTICE);
    assert.equal(guardUnbackedOutreachClaims("Em đã gửi xong rồi", []).text, UNBACKED_OUTREACH_NOTICE);
  });
  it("M2 a real approve_outbound keeps it; sending a file to the owner is not a claim", () => {
    assert.equal(guardUnbackedOutreachClaims(REAL, approve({ ok: true })).replaced, false);
    assert.equal(claimsOutreachSend("Em đã gửi file cho anh rồi ạ"), false);
    assert.equal(claimsOutreachSend("Em đã gửi file báo giá cho anh Nam"), true);
  });
});

describe("PHASE-0.120 markdown around the verb phrase too (live 23:50)", () => {
  it("B1 the real 23:50 reply is replaced; so is every bold variant", () => {
    const real = "Dạ em vừa kiểm tra lại, đã **gửi lại tin nhắn** tới **Tranghana Nutritionist** lúc 17:32 17/10/2026.\n\n📋 **Nội dung đã gửi:**";
    assert.equal(claimsOutreachSend(real), true);
    assert.equal(guardUnbackedOutreachClaims(real, []).text, UNBACKED_OUTREACH_NOTICE);
    assert.equal(claimsOutreachSend("Em __đã gửi__ cho _chị Lan_ rồi"), true);
    assert.equal(claimsOutreachSend("Em đã `gửi` tin tới *Nam*"), true);
    assert.equal(guardUnbackedOutreachClaims(real, approve({ ok: true })).replaced, false);
  });
});
