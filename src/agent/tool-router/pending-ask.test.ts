// [2026-10-22 10:37 PM Johnny Chu - Chu Hoàng Anh] HOTFIX-QUEST-PENDING-ASK — a stale router question must not block a NEW multi-step request (turn 13682).
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { askBlocksNewRequest, clearAsks, looksLikeAnswer, peekAsk, rememberAsk } from "./pending-ask.js";

const KEY = "100001:8872247607042412101";
const NOW = 1_792_680_000_000;

describe("pending-ask · looksLikeAnswer / askBlocksNewRequest", () => {
  beforeEach(() => clearAsks());

  it("short replies and 'ok / có / số' look like answers; a long fresh request does not", () => {
    for (const a of ["ok", "có", "Ừ được", "1", "2", "đồng ý", "soạn đi", "", "   "]) assert.equal(looksLikeAnswer(a), true, JSON.stringify(a));
    assert.equal(looksLikeAnswer("tìm 5 nghiên cứu mới về dinh dưỡng cho người bệnh gan rồi làm file Word tổng hợp gửi anh"), false);
    assert.equal(looksLikeAnswer("tạo khoản thu 2 triệu của khách Nguyễn Xuân B hôm nay"), false);
  });

  it("a pending question blocks only an answer; the new long request goes through (the case of turn 13682)", () => {
    rememberAsk(KEY, { tool: "send_document", args: {}, question: "Anh muốn gửi file nào?" }, NOW);
    assert.equal(askBlocksNewRequest(KEY, "ok", NOW + 1000), true);
    assert.equal(askBlocksNewRequest(KEY, "tìm 5 nghiên cứu mới về dinh dưỡng cho người bệnh gan rồi làm file Word tổng hợp gửi anh", NOW + 1000), false);
    assert.ok(peekAsk(KEY, NOW + 1000), "the question itself is NOT dropped (a later 'ok' still answers it)");
  });

  it("no pending question, or an expired one (15 min) ⇒ never blocks", () => {
    assert.equal(askBlocksNewRequest(KEY, "ok", NOW), false);
    rememberAsk(KEY, { tool: "t", args: {}, question: "q" }, NOW);
    assert.equal(askBlocksNewRequest(KEY, "ok", NOW + 16 * 60_000), false);
  });
});
