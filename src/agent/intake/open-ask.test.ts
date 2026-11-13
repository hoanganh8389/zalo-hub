import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { bootWpTest, type WpTestContext } from "../../wp-surface/wp-test-harness.js";

// [2026-10-24 09:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 W6-6 (mạch hội thoại) — the 2026-10-23 22:31 conversation of account 100006, replayed on the pure functions and the agent_turns row.

let ctx: WpTestContext;
let O: typeof import("./open-ask.js");
let J: typeof import("./job-request.js");
let Db: typeof import("../../db/index.js");

before(async () => {
  ctx = await bootWpTest({});
  O = await import("./open-ask.js");
  J = await import("./job-request.js");
  Db = await import("../../db/index.js");
});
after(async () => {
  await ctx.close();
});

const REQUEST = "Em lập kế hoạch marketing cho lớp tiếng Trung giao tiếp 599k/10 buổi, học hỏi 20 đối thủ, xuất một file Excel, tự phản biện 5 lần rồi gửi anh";
const QUESTION = "Dạ em làm ngay ạ. Để kế hoạch sát thực tế, anh cho em biết thêm:\n\n1. Học viên chính là ai (học sinh, người đi làm)?\n2. Học online hay tại trung tâm, chi phí giáo viên khoảng bao nhiêu?";
const ANSWER = "Học sinh, lớp học zoom, chi phía giáo viên là 60k/h";

const req = (over: Partial<Parameters<typeof import("./job-request.js").buildJobRequest>[0]> = {}) =>
  J.buildJobRequest({ at: "2026-10-23T15:31:14.764Z", text: REQUEST, role: "owner", intentKind: null, intentSource: "model", conf: null, groups: ["research", "document"], decision: "chat", ...over });

describe("PHASE-0.130 W6-6 — the open question of a chat turn", () => {
  it("endingQuestion: a reply whose last paragraph asks; a cell line marked (không cần trả lời) or a plain answer is not a question", () => {
    assert.ok(O.endingQuestion(QUESTION));
    assert.equal(O.endingQuestion("Dạ em đã tạo file Excel cho anh ạ."), null);
    assert.equal(O.endingQuestion("🔄 Việc «X» đang làm bước 2/3. Em báo ngay khi xong? (không cần trả lời)"), null);
    assert.equal(O.endingQuestion("Anh có cần gì không?\n\nDạ em gửi file rồi ạ, anh xem nhé. Chúc anh một ngày làm việc thật vui và nhiều năng lượng, em luôn sẵn sàng hỗ trợ anh mọi lúc mọi nơi trong mọi việc anh cần ạ. Mọi thông tin chi tiết em đã ghi trong file, anh mở ra xem giúp em, có gì chưa đúng anh nhắn em sửa ngay ạ, em cảm ơn anh rất nhiều vì đã tin tưởng em trong suốt thời gian qua ạ. Em sẽ cố gắng hơn nữa."), null, "a question far above the end does not count");
  });

  it("openAskOf: only an owner / staff request on the chat road whose reply ends with a question", () => {
    const oa = O.openAskOf(req(), QUESTION, "2026-10-23T15:32:10.000Z");
    assert.deepEqual(oa && { kind: oa.kind, groups: oa.groups, at: oa.at }, { kind: "chat", groups: ["research", "document"], at: "2026-10-23T15:32:10.000Z" });
    assert.ok((oa?.q_chars ?? 0) > 40);
    assert.equal(O.openAskOf(req({ role: "customer" }), QUESTION, "x"), null);
    assert.equal(O.openAskOf(req({ decision: "open_quest" }), QUESTION, "x"), null, "a job opened — the job asks its own questions");
    assert.equal(O.openAskOf(req({ text: "chào em" }), "Dạ chào anh, em giúp gì được ạ?", "x"), null, "a greeting is not a request");
    assert.equal(O.openAskOf(undefined, QUESTION, "x"), null);
  });

  it("replyToOpenAsk: the 22:33 answer = answer, 'Ok triển đi' = go, a long new request or 'thôi' = not joined", () => {
    assert.equal(O.replyToOpenAsk(ANSWER), "answer");
    for (const g of ["Ok triển đi", "ok", "làm đi", "Chốt", "1"]) assert.equal(O.replyToOpenAsk(g), "go", g);
    assert.equal(O.replyToOpenAsk("thôi"), null);
    assert.equal(O.replyToOpenAsk(""), null);
    assert.equal(O.replyToOpenAsk(`${REQUEST} ${REQUEST}`), null, "more than 40 words is a new message");
  });

  it("askThreadOf + joinedRequest: the request, the question and the answer become ONE request", () => {
    const history = [
      { role: "assistant", content: "Dạ chào anh" },
      { role: "user", content: REQUEST },
      { role: "assistant", content: QUESTION },
    ];
    const th = O.askThreadOf(history);
    assert.deepEqual(th, { request: REQUEST, question: QUESTION });
    const joined = O.joinedRequest(th!.request, th!.question, ANSWER, "answer");
    assert.ok(joined.startsWith(REQUEST));
    assert.match(joined, /\(Em đã hỏi lại: Dạ em làm ngay ạ\./);
    assert.match(joined, /\(Anh trả lời: Học sinh, lớp học zoom, chi phía giáo viên là 60k\/h\)$/);
    assert.match(O.joinedRequest(REQUEST, QUESTION, "Ok triển đi", "go"), /\(Anh trả lời: Ok triển đi \(= đồng ý làm theo đề xuất của em/);
    assert.equal(O.askThreadOf([{ role: "user", content: REQUEST }]), null, "the cell did not speak last");
    assert.equal(O.askThreadOf([{ role: "assistant", content: QUESTION }]), null, "no request before the question");
  });

  it("09:47 case: '1 file excell duy nhất' says Excel — no format question; typos / Google Sheets count, 'excellent' does not", () => {
    const req947 = "hiện tại tôi đang dự kiến mở lớp online tiếng trung thực chiến 599k/10 buổi, hãy xây dựng cho tôi một kế hoạch marketing online để chạy quảng cáo có lãi cho sản phẩm này, chạy trên facebook, học hỏi từ 20 đối thủ đã thành công tương tự đã làm, nếu có lỗ hổng hoặce yếu điểm gì trong gói sản phẩm này cũng tư vấn ngược lại cho tôi, yêu cầu kế hoạch đơn giản, dễ thực hiện, làm được ngay, kết quả trả về là 1 file excell duy nhất hoàn thiện đủ để một nhân viên marketing trí tuệ bình thường, kiến thức bình thường vẫn triển khai được. Hãy tự phản biện 5 lần trước khi chốt gửi bản cuối cho tôi";
    assert.equal(J.formatSaid(req947), "Excel");
    assert.equal(J.deliverableMissing({ text: req947, groups: ["document", "research"], hasFile: false }), false, "the format was said — never asked");
    for (const w of ["file excel", "file excell", "file exel", "1 file xlsx", "google sheets", "gg sheet", "trang tính"]) assert.equal(J.formatSaid(w), "Excel", w);
    assert.equal(J.formatSaid("kết quả excellent lắm"), null);
    assert.equal(J.formatSaid("làm slides thuyết trình"), "PowerPoint");
    assert.equal(J.formatSaid("xuất file docx"), "Word");
  });

  it("09:50 case: the cell asked without a '?' ('anh gửi giúp em trong một tin: …') — still an open question", () => {
    const q950 = "Dạ, em sẽ làm một file Word. Để kế hoạch tính được khả năng có lãi và nhân viên triển khai ngay, anh gửi giúp em trong một tin: lớp dạy live hay quay sẵn, đối tượng/trình độ học viên và điểm mạnh của giáo viên; chi phí dự kiến mỗi khóa, số học viên tối đa và ngân sách quảng cáo. Mục nào chưa chốt, anh ghi “tự giả định”; em sẽ nêu rõ giả định trong kế hoạch.";
    assert.ok(O.endingQuestion(q950));
    assert.equal(O.replyToOpenAsk("dạy live quay sẵn, điểm mạnh 20 năm kinh nghiệm, chi phí mỗi khóa 599/ 1 buổi"), "answer");
    assert.equal(O.endingQuestion("Dạ em đã gửi file cho anh rồi ạ."), null);
  });

  it("findOpenAsk: read from the PREVIOUS turn row of this number · thread, within 15 minutes", async () => {
    const db = Db.getDb();
    const { openAgentTurn } = await import("../../conversation/usage-store.js");
    const put = async (thread: string, meta: unknown) => {
      const id = await openAgentTurn("100006", thread);
      await db.run("UPDATE agent_turns SET meta = ? WHERE id = ?", [JSON.stringify(meta), id]);
      return id;
    };
    const now = Date.now();
    const asked = await put("9100", { open_ask: { at: new Date(now - 60_000).toISOString(), kind: "chat", groups: ["document"], q_chars: 120 } });
    const current = await put("9100", {});
    assert.equal((await O.findOpenAsk("100006", "9100", current, now))?.kind, "chat", "the row before the current turn");
    assert.equal(await O.findOpenAsk("100006", "9100", asked, now), null, "nothing before the asking turn");
    assert.equal(await O.findOpenAsk("100006", "9101", undefined, now), null, "another thread");
    await put("9102", { open_ask: { at: new Date(now - 16 * 60_000).toISOString(), kind: "chat", groups: [], q_chars: 50 } });
    const later = await put("9102", {});
    assert.equal(await O.findOpenAsk("100006", "9102", later, now), null, "older than 15 minutes");
    await put("9103", { request: { decision: "chat" } });
    const next = await put("9103", {});
    assert.equal(await O.findOpenAsk("100006", "9103", next, now), null, "the previous turn asked nothing");
  });
});
