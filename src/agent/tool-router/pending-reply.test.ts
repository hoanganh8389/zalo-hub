import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { classifyPendingReply, numericPicks, parsePendingReply, PENDING_MARKER, resetPendingReplyBreaker, type PendingContext } from "./pending-reply.js";

// [2026-10-19 07:43 PM Johnny Chu - Chu Hoàng Anh] doc 122 §15 (R-PENDING-REPLY) — model `fast` đọc câu trả lời khi cell đang chờ; mã kiểm; regex là đường lùi
const J = (o: unknown) => JSON.stringify(o);
const CTX: PendingContext = { kind: "recipient_pick", question: "Anh muốn gửi cho ai (em tìm theo «anh»)?", options: ["Dương Nguyệt Anh", "Nguyễn Đức Anh", "Dr Thanh Ngọc"] };

beforeEach(() => resetPendingReplyBreaker());

describe("pending-reply@1", () => {
  it("P1 pure numbers are read by code, never by the model ('1', 'số 2', '1 và 3', '1,3 nhé'); out-of-range or words ⇒ not numeric", async () => {
    assert.deepEqual(numericPicks("1", 3), [1]);
    assert.deepEqual(numericPicks("số 2", 3), [2]);
    assert.deepEqual(numericPicks("1 và 3", 3), [1, 3]);
    assert.deepEqual(numericPicks("1,3 nhé", 3), [1, 3]);
    assert.equal(numericPicks("7", 3), null);
    assert.equal(numericPicks("bổ sung thực đơn mẫu nhé", 3), null);
    assert.equal(numericPicks("nhắc anh lúc 8 giờ", 3), null);
    let calls = 0;
    const r = await classifyPendingReply({ ctx: CTX, text: "2", llm: async () => (calls++, "{}") });
    assert.deepEqual([r?.relation, r?.picks, r?.source, calls], ["answer", [2], "numeric", 0]);
  });

  it("P2 the model's answer is validated: unknown relation ⇒ null; picks outside the real options dropped; 'answer' with nothing usable ⇒ new_request; low confidence ⇒ new_request", () => {
    assert.equal(parsePendingReply(J({ relation: "maybe" }), 3), null);
    assert.equal(parsePendingReply("không phải json", 3), null);
    assert.deepEqual(parsePendingReply(J({ relation: "answer", picks: [2, 9, 0], confidence: 0.9 }), 3)!.picks, [2]);
    assert.equal(parsePendingReply(J({ relation: "answer", picks: [9], confidence: 0.9 }), 3)!.relation, "new_request");
    assert.equal(parsePendingReply(J({ relation: "answer", picks: [1], confidence: 0.3 }), 3)!.relation, "new_request");
    assert.deepEqual(parsePendingReply(J({ relation: "answer", picks: [], value: "Lan", confidence: 0.8 }), 3)!.value, "Lan");
    const open = parsePendingReply(J({ relation: "answer", picks: [], value: null, confidence: 0.9 }), 0)!;
    assert.equal(open.relation, "answer", "câu hỏi mở (không lựa chọn): 'có / ok' là answer");
  });

  it("P3 the live sentences of 19/10 17:15–17:17 are what the model sees, with the question and the numbered options", async () => {
    let sys = "";
    let user = "";
    const r = await classifyPendingReply({
      ctx: CTX,
      text: "bổ sung thực đơn mẫu nhé",
      recent: ["Người dùng: em làm được thêm gì"],
      llm: async (s, u) => ((sys = s), (user = u), J({ relation: "new_request", picks: [], value: null, self_reference: false, confidence: 0.92 })),
    });
    assert.equal(r?.relation, "new_request");
    assert.equal(r?.source, "model");
    assert.ok(sys.includes(PENDING_MARKER));
    assert.match(user, /TRỢ LÝ VỪA HỎI \(recipient_pick\): «Anh muốn gửi cho ai/);
    assert.match(user, /1\. Dương Nguyệt Anh\n2\. Nguyễn Đức Anh\n3\. Dr Thanh Ngọc/);
    assert.match(user, /TIN MỚI CỦA NGƯỜI DÙNG:\nbổ sung thực đơn mẫu nhé/);
  });

  it("P4 no model / model error / garbage ⇒ null (caller falls back to regex); 3 failures in a row open the breaker (no more calls for 10 minutes)", async () => {
    assert.equal(await classifyPendingReply({ ctx: CTX, text: "bổ sung thực đơn" }), null);
    let calls = 0;
    const boom = async () => {
      calls++;
      throw new Error("timeout");
    };
    for (let i = 0; i < 3; i++) assert.equal(await classifyPendingReply({ ctx: CTX, text: "nói chuyện khác nhé", llm: boom }), null);
    const before = calls;
    assert.equal(await classifyPendingReply({ ctx: CTX, text: "nói chuyện khác nhé", llm: boom }), null);
    assert.equal(calls, before, "cầu chì mở ⇒ không gọi model");
    assert.equal((await classifyPendingReply({ ctx: CTX, text: "1", llm: boom }))?.picks[0], 1, "số thuần vẫn đọc được khi cầu chì mở");
  });
});
