/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-25 12:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.135 C-1 — right-first-time@1: kind / follow-up / asked by fixed keywords, pairing request ⇒ reply ⇒ turn ⇒ same sender's next message.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { askedOf, followupOf, kindOf, rftRows, rungOfTurn, summarizeRft, type RftMessage, type RftTurn } from "./right-first-time.js";

const T0 = Date.parse("2026-10-25T05:00:00Z");
const at = (min: number) => new Date(T0 + min * 60000).toISOString();
let seq = 0;
const msg = (role: string, content: string, min: number, sender: string | null = "u1", thread = "th1"): RftMessage => ({ id: ++seq, account_id: "100001", thread_id: thread, role, sender_id: role === "user" ? sender : null, content, created_at: at(min) });
const turn = (min: number, steps = 0, meta: unknown = null, thread = "th1"): RftTurn => ({ account_id: "100001", thread_id: thread, created_at: at(min), steps, meta });

describe("right-first-time@1", () => {
  it("kind by fixed keywords, with or without Vietnamese marks", () => {
    assert.deepEqual(
      ["soạn cho anh cái hợp đồng thuê nhà", "HOP DONG mua ban", "nhắc anh 3h họp", "ghi sổ thu chi 200k", "nghiên cứu thị trường cà phê", "tìm giúp file tuần trước ở đâu", "chào em"].map(kindOf),
      ["document", "document", "reminder", "ledger", "research", "document", "other"],
    );
    assert.equal(kindOf("khách tên Lan ở đâu"), "lookup");
  });

  it("follow-up: correction / redo / thumbs_down / more_info; a thanks or a new request is none; Sài Gòn is not 'sai'", () => {
    assert.deepEqual(
      ["sai rồi, ý anh là bản cho thuê", "làm lại đi em", "👎", "chi tiết hơn chút", "ok cảm ơn em", "giờ nhắc anh mai họp", null, "gửi khách ở Sài Gòn nhé"].map(followupOf),
      ["correction", "redo", "thumbs_down", "more_info", "none", "none", "none", "none"],
    );
  });

  it("asked before the result: a last-line question, or numbered options with a question", () => {
    assert.equal(askedOf("Anh muốn hợp đồng cho thuê hay mua bán?"), true);
    assert.equal(askedOf("Em gợi ý:\n1. Hợp đồng thuê nhà\n2. Hợp đồng mua bán\nAnh chọn số nào ạ?"), true);
    assert.equal(askedOf("Đây là hợp đồng thuê nhà mẫu (TL-7180). Em gửi file Word kèm theo."), false);
    assert.equal(askedOf("Xong rồi ạ. Anh cần gì thêm không?\n📎 hop-dong.docx"), false, "a closing offer above the result is not asking before it");
  });

  it("rung from the turn: door open ⇒ job, tools ⇒ L1-L2, none ⇒ L0 (meta as text or object)", () => {
    assert.deepEqual([rungOfTurn({ steps: 0, meta: null }), rungOfTurn({ steps: 2, meta: "{}" }), rungOfTurn({ steps: 1, meta: JSON.stringify({ door: { open: true } }) }), rungOfTurn({ steps: 0, meta: { door: { open: false } } })], ["L0", "L1-L2", "job", "L0"]);
  });

  it("pairs request ⇒ reply ⇒ turn ⇒ the SAME sender's next message inside 30 min; staff replies (no turn) give no row", () => {
    seq = 0;
    const m = [
      msg("user", "soạn hợp đồng thuê nhà", 0), msg("assistant", "Đây là hợp đồng thuê nhà (TL-7180), file Word kèm theo.", 1),
      msg("user", "cảm ơn em", 2, "u2"), // another person in the group: not u1's follow-up
      msg("user", "sai rồi, bản cho thuê văn phòng", 5), msg("assistant", "Anh cần bản cho thuê văn phòng hay kho?", 6),
      msg("user", "nhắc anh mai 9h họp", 70), msg("assistant", "Em đã đặt nhắc 9:00 mai.", 71),
      msg("user", "giá phòng bao nhiêu", 100, "c9", "th2"), msg("assistant", "Dạ 5 triệu ạ.", 101), // staff typed it: no agent turn in th2
    ];
    const t = [turn(1, 2), turn(6, 0), turn(71, 1)];
    const rows = rftRows(m, t);
    assert.deepEqual(rows.map((r) => [r.request_ref, r.kind, r.rung, r.followup, r.asked_before_result, r.right_first_time]), [
      ["msg:1", "document", "L1-L2", "correction", false, false],
      ["msg:4", "other", "L0", "none", true, false],
      ["msg:6", "reminder", "L1-L2", "none", false, true],
    ]);
  });

  it("a follow-up after the window is a new request; a planner job is never right in the first turn", () => {
    seq = 0;
    const late = rftRows([msg("user", "soạn báo giá", 0), msg("assistant", "Báo giá đây ạ.", 1), msg("user", "sai rồi", 45)], [turn(1, 1)]);
    assert.equal(late[0].followup, "none");
    seq = 0;
    const job = rftRows([msg("user", "soạn hợp đồng rồi gửi khách", 0), msg("assistant", "Em lập kế hoạch 3 bước, anh ok để bắt đầu.", 1)], [turn(1, 0, { door: { open: true } })]);
    assert.deepEqual([job[0].rung, job[0].result_in_first_turn, job[0].right_first_time], ["job", false, false]);
  });

  it("summary: rate by kind and by rung, follow-up counts", () => {
    const s = summarizeRft([
      { request_ref: "a", kind: "document", rung: "L1-L2", asked_before_result: false, result_in_first_turn: true, followup: "none", right_first_time: true },
      { request_ref: "b", kind: "document", rung: "L1-L2", asked_before_result: false, result_in_first_turn: true, followup: "redo", right_first_time: false },
      { request_ref: "c", kind: "lookup", rung: "L0", asked_before_result: true, result_in_first_turn: false, followup: "none", right_first_time: false },
    ]);
    assert.deepEqual(s.total, { n: 3, right: 1, rate: 0.333 });
    assert.deepEqual(s.by_kind.document, { n: 2, right: 1, rate: 0.5 });
    assert.deepEqual(s.by_rung.L0, { n: 1, right: 0, rate: 0 });
    assert.deepEqual([s.followups, s.asked_before_result], [{ none: 2, redo: 1 }, 1]);
    assert.deepEqual(summarizeRft([]).total, { n: 0, right: 0, rate: null });
  });
});
