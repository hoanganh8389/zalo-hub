/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 09:12 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B10 (TC-13) — a running job takes a note only after intent + TurnContext route; statusNoteOf says a stale job is stalled.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAsk, intentFromTurnContext, notePolicy, statusNoteOf, turnRoute, type RouteContext } from "./route.js";

const ctx = (o: Partial<RouteContext>): RouteContext => ({ attachments: [], references: [], jobs: [], jobsComplete: true, ...o });

describe("notePolicy (TC-13)", () => {
  it("a direct TurnContext route is a normal turn, never a note", () => {
    assert.deepEqual(notePolicy({ kind: "do", confidence: 0.9 }, { direct: true, route: "direct:read_document" }, "tóm tắt file vừa gửi"), { road: "turn", why: "tc_direct:read_document" });
  });
  it("status questions, short chat and plain questions are turns", () => {
    assert.equal(notePolicy({ kind: "status", confidence: 0.9 }, null, "đến đâu rồi").road, "turn");
    assert.equal(notePolicy({ kind: "chat", confidence: 0.8 }, null, "cảm ơn em nhé").why, "short_chat");
    assert.equal(notePolicy({ kind: "chat", confidence: 0.4 }, null, "giá vàng hôm nay bao nhiêu?").why, "question");
    assert.equal(notePolicy(null, null, "file đó gửi chưa").why, "question");
  });
  it("a request or an unclear supplement still asks the job (isAboutJob decides)", () => {
    assert.deepEqual(notePolicy({ kind: "do", confidence: 0.9 }, { direct: false, route: "default" }, "thêm nguồn Việt Nam vào báo cáo"), { road: "ask_job", why: "kind_single" });
    assert.equal(notePolicy({ kind: "unclear", confidence: 0.3 }, null, "nhớ để ý phần giá của đối thủ nữa nha").road, "ask_job");
    assert.equal(notePolicy(null, null, "Ok triển đi").road, "ask_job");
  });
});

describe("statusNoteOf with a stale job (S132-B4b)", () => {
  it("says ĐANG TREO with the reason and a 1/2/0 suggestion, never 'đang làm'", () => {
    const s = statusNoteOf(ctx({ jobs: [{ id: "job_x", journal_ref: "JB-9", status: "waiting_approval", updated_at: "2026-10-23T14:53:00.000Z", title: "Báo cáo", next_action: null, live: false, stale_why: "waits_owner", idle_min: 40 }] }));
    assert.match(s, /JB-9 — waiting_approval, cập nhật 14:53, ĐANG TREO: chờ chủ nhưng không còn câu hỏi nào mở 40 phút/);
    assert.match(s, /1 = chạy tiếp/);
    assert.match(s, /KHÔNG nói "đang làm"/);
  });
  it("a live job keeps the old sentence", () => {
    assert.match(statusNoteOf(ctx({ jobs: [{ id: "job_y", journal_ref: "JB-3", status: "running", updated_at: "", title: "", next_action: "s2:running", live: true }] })), /^\[Việc đang mở theo sổ máy/);
  });
});

// [2026-10-24 10:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B13 (TC-4/TC-10, ca 13937 09:47 số 100006) — the 591-char owner request of turn 13937, in both Unicode forms
describe("NFD text and file-format requests (S132-B13)", () => {
  const REQ = "hiện tại tôi đang dự kiến mở lớp online tiếng trung thực chiến 599k/10 buổi, hãy xây dựng cho tôi một kế hoạch marketing online để chạy quảng cáo có lãi cho sản phẩm này, chạy trên facebook, yêu cầu kế hoạch đơn giản, dễ thực hiện, làm được ngay, kết quả trả về là 1 file excell duy nhất hoàn thiện. Hãy tự phản biện 5 lần trước khi chốt gửi bản cuối cho tôi";
  const doc = ctx({ attachments: [{ journal_ref: "TL-1", version_ref: null, mime: "", filename: "gein.docx", source_message_ref: "m", lookup_hint: "" }] });
  for (const form of ["NFC", "NFD"] as const) {
    it(`${form}: a create request with a document in context is never routed to read_document`, () => {
      const r = turnRoute(doc, { kind: "single", tasks: [], confidence: 0.9 }, REQ.normalize(form));
      assert.equal(r.direct, false);
      assert.notEqual(r.route, "direct:read_document");
    });
  }
  it("a request that names the output file is a create request even without a verb", () => {
    assert.equal(createAsk("cho tôi 1 file excell duy nhất"), true);
    assert.equal(createAsk("bản pptx cho khách".normalize("NFD")), true);
    assert.equal(createAsk("hạn thanh toán là ngày nào"), false);
  });
  it("a short document question in NFD still reads the document", () => {
    assert.equal(turnRoute(doc, null, "tóm tắt file này".normalize("NFD")).route, "direct:read_document");
    assert.equal(intentFromTurnContext("bản đó đâu".normalize("NFD"), doc)?.tasks[0]?.goal.startsWith("gửi lại"), true);
  });
});
