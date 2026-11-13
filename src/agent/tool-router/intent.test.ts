import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { INTENT_MARKER, intentWorthAsking, parseIntent, runIntent } from "./intent.js";

// [2026-10-19 03:19 PM Johnny Chu - Chu Hoàng Anh] doc 122 W2 — lớp Ý ĐỊNH intent@1: mã kiểm mọi trường, lỗi ⇒ null (lượt chạy như cũ)
const J = (o: unknown): string => JSON.stringify(o);

describe("intent@1", () => {
  it("I1 a well-formed answer is parsed; unknown groups are dropped, `after` must point to an earlier task, at most 5 tasks", () => {
    const it = parseIntent(
      J({
        kind: "multi",
        tasks: [
          { goal: "tìm nghiên cứu gout", group: "research", after: null },
          { goal: "tạo excel thực đơn", group: "document", after: 0 },
          { goal: "việc ma", group: "khong_co_nhom", after: null },
          { goal: "lưu ghi chú", group: "notebook", after: 7 },
        ],
        ambiguity: "none",
        confidence: 0.86,
      }),
    )!;
    assert.deepEqual(it.tasks.map((t) => [t.group, t.after]), [["research", null], ["document", 0], ["notebook", null]]);
    assert.equal(it.kind, "multi");
    assert.equal(parseIntent("```json\n" + J({ kind: "chat", tasks: [], confidence: 0.9 }) + "\n```")?.kind, "chat");
    assert.equal(parseIntent(J({ kind: "chat", tasks: Array.from({ length: 9 }, () => ({ goal: "x", group: "notebook" })), confidence: 1 }))!.tasks.length, 5);
  });

  it("I2 garbage, unknown kind, no JSON ⇒ null; a non-numeric confidence counts as 0", () => {
    for (const raw of ["", "không biết", "{", J({ kind: "dance", tasks: [] }), J({ tasks: [] })]) assert.equal(parseIntent(raw), null, raw);
    assert.equal(parseIntent(J({ kind: "do", tasks: [], confidence: "cao" }))!.confidence, 0);
  });

  it("I3 runIntent: low confidence / llm error / empty answer ⇒ null; small talk and one-word acks never call the model", async () => {
    let calls = 0;
    const llm = (answer: string) => async () => (calls++, answer);
    assert.equal(await runIntent({ text: "tạo file excel danh sách lớp học", llm: llm(J({ kind: "do", tasks: [{ goal: "x", group: "document" }], confidence: 0.4 })) }), null);
    assert.equal(
      await runIntent({
        text: "tạo file excel danh sách lớp học",
        llm: async () => {
          throw new Error("timeout");
        },
      }),
      null,
    );
    assert.equal(await runIntent({ text: "tạo file excel danh sách lớp học", llm: llm("") }), null);
    const before = calls;
    for (const t of ["ok", "dạ", "cảm ơn em nhé", "chào em", "hi"]) assert.equal(intentWorthAsking(t), false, t);
    assert.equal(await runIntent({ text: "ok", llm: llm("{}") }), null);
    assert.equal(calls, before);
    const good = await runIntent({ text: "tạo file excel danh sách lớp học", llm: llm(J({ kind: "do", tasks: [{ goal: "tạo excel", group: "document" }], ambiguity: "none", confidence: 0.9 })) });
    assert.equal(good?.tasks[0]?.group, "document");
  });

  it("I4 the request carries the group catalog, the previous messages and the question the cell just asked", async () => {
    let sys = "";
    let user = "";
    await runIntent({
      text: "có thể chứ, làm đi",
      recent: ["tạo file excel danh sách lớp học", "ok"],
      pendingQuestion: "Anh muốn những cột nào ạ?",
      llm: async (s, u) => ((sys = s), (user = u), J({ kind: "do", tasks: [], confidence: 0.7 })),
    });
    assert.ok(sys.includes(INTENT_MARKER) && sys.includes("- notebook:") && sys.includes("- zalo_group:"));
    assert.match(user, /CÂU CELL VỪA HỎI LẠI: «Anh muốn những cột nào ạ\?»/);
    assert.match(user, /tạo file excel danh sách lớp học/);
  });
});

// [2026-10-19 04:08 PM Johnny Chu - Chu Hoàng Anh] ca 19/10 15:45: ý định trả null MỌI lượt (model quá giờ) ⇒ cầu chì: 3 lỗi liên tiếp ⇒ nghỉ 10 phút, không để mỗi lượt chờ thêm
describe("intent — cầu chì", () => {
  it("I5 three failures in a row open the breaker (no more model calls); 'low confidence' is NOT a failure; one success closes the counter", async () => {
    const { intentBreakerOpen, resetIntentBreaker } = await import("./intent.js");
    resetIntentBreaker();
    let calls = 0;
    const boom = async () => {
      calls++;
      throw new Error("timeout");
    };
    const text = "tạo file excel danh sách lớp học";
    await runIntent({ text, llm: boom });
    await runIntent({ text, llm: boom });
    assert.equal(intentBreakerOpen(), false);
    await runIntent({ text, llm: boom });
    assert.equal(intentBreakerOpen(), true);
    const before = calls;
    assert.equal(await runIntent({ text, llm: boom }), null);
    assert.equal(calls, before, "cầu chì mở ⇒ không gọi model");
    resetIntentBreaker();
    const low = async () => J({ kind: "do", tasks: [], confidence: 0.2 });
    for (let i = 0; i < 5; i++) await runIntent({ text, llm: low });
    assert.equal(intentBreakerOpen(), false, "tin cậy thấp không phải lỗi");
    resetIntentBreaker();
  });
});
