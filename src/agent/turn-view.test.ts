/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 01:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-S3b — "xem như khách": the router's `view` is parsed strictly, the chat keeps it (sliding 30 min), "self" clears it,
// agent-loop skips the Quản gia while the chat is in that view and writes the router's word on meta.door.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseIntent } from "./tool-router/intent.js";
import { noteRouterView, resetThreadViews, threadViewOf, VIEW_TTL_MS } from "./turn-view.js";

const J = (o: object) => JSON.stringify(o);

describe("turn-view (S136-S3b)", () => {
  it("parseIntent keeps view only when it is as_customer / self; anything else is dropped, never guessed", () => {
    assert.equal(parseIntent(J({ kind: "chat", tasks: [], confidence: 0.9, view: "as_customer" }))?.view, "as_customer");
    assert.equal(parseIntent(J({ kind: "chat", tasks: [], confidence: 0.9, view: "self" }))?.view, "self");
    for (const v of ["customer", "as_customer|self", "", null, 1]) assert.equal("view" in (parseIntent(J({ kind: "chat", tasks: [], confidence: 0.9, view: v })) ?? {}), false, String(v));
    assert.equal("view" in (parseIntent(J({ kind: "do", tasks: [], confidence: 0.9 })) ?? {}), false);
  });

  it("the chat keeps as_customer, sliding; self clears it; idle past the TTL ⇒ back to the Quản gia", () => {
    resetThreadViews();
    const t0 = 1_000_000;
    assert.equal(threadViewOf("100001", "th1", t0), null);
    assert.equal(noteRouterView("100001", "th1", "as_customer", t0), "as_customer");
    assert.equal(threadViewOf("100001", "th2", t0), null, "another chat is not touched");
    assert.equal(threadViewOf("100001", "th1", t0 + VIEW_TTL_MS - 1), "as_customer", "a turn inside the window slides it");
    assert.equal(threadViewOf("100001", "th1", t0 + 2 * VIEW_TTL_MS - 2), "as_customer");
    assert.equal(noteRouterView("100001", "th1", undefined, t0 + 2 * VIEW_TTL_MS), "as_customer", "no word from the router keeps the mode");
    assert.equal(noteRouterView("100001", "th1", "self", t0 + 2 * VIEW_TTL_MS), null);
    assert.equal(threadViewOf("100001", "th1", t0 + 2 * VIEW_TTL_MS), null);
    noteRouterView("100001", "th1", "as_customer", t0);
    assert.equal(threadViewOf("100001", "th1", t0 + VIEW_TTL_MS + 1), null, "idle past the TTL");
  });

  it("agent-loop: the chat's view skips the Quản gia; the router's word is noted 1-1 only and lands on meta.door.view", () => {
    const src = readFileSync(new URL("./agent-loop.ts", import.meta.url), "utf8");
    assert.ok(src.includes('const quanGiaId = threadAgentId || viewLuot === "as_customer" ? null : await ownerGuruAgentIdOf('));
    assert.ok(src.includes('!isolated && !laBuoc && !latest.isGroup && (axis?.role === "owner" || axis?.role === "staff") ? threadViewOf(account.id, latest.threadId) : null'));
    assert.ok(src.includes("if (intentRes?.view && !latest.isGroup) {"));
    assert.ok(src.includes("...(intentRes?.view ? { view: intentRes.view } : {})"));
    // the message that flips the mode says so in one line (web-76 review)
    assert.ok(src.includes('[CHẾ ĐỘ "XEM NHƯ KHÁCH" VỪA BẬT') && src.includes('[CHẾ ĐỘ "XEM NHƯ KHÁCH" VỪA TẮT'));
    // the Guru of the turn is picked before the router runs: the mode starts from the NEXT message (owner choice "giữ chế độ theo thread")
    assert.ok(src.indexOf("threadViewOf(account.id, latest.threadId)") < src.indexOf("noteRouterView(account.id, latest.threadId, intentRes.view)"));
  });
});
