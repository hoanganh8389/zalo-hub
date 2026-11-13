/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 01:21 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.131 S131-B5 — the offer is made only when the card has an amount or a date; "ok" = option 1
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BOOK_OFFER_RULE, bookOfferOf, bookOfferReply, formatVnd } from "./book-offer.js";

describe("book-offer (S131-B5, D131-7)", () => {
  it("formats VND and refuses anything that is not a plain integer", () => {
    assert.equal(formatVnd("48000000"), "48.000.000 ₫");
    assert.equal(formatVnd(250000), "250.000 ₫");
    assert.equal(formatVnd("48,000,000"), "");
    assert.equal(formatVnd("0"), "");
    assert.equal(formatVnd(undefined), "");
  });

  it("Q131-4: no amount and no date ⇒ no offer; declined ⇒ no offer", () => {
    assert.equal(bookOfferOf({ title: "Biên bản họp" }, "TL-1"), null);
    assert.equal(bookOfferOf({ amount: "1000" }, "TL-1", { declined: true }), null);
    assert.equal(bookOfferOf(null, "TL-1"), null);
  });

  it("a contract with amount + end_date ⇒ option 1 = Sổ công nợ with the date (em đề xuất), 2 = thu chi, 0 = không", () => {
    const o = bookOfferOf({ amount: "48000000", end_date: "2026-11-15", counterparty: "Cty A" }, "TL-7301");
    assert.ok(o);
    assert.equal(o.options.length, 3);
    assert.equal(o.suggested.n, 1);
    assert.equal(o.suggested.book, "debts");
    assert.equal(o.options[0]!.label, "Ghi 48.000.000 ₫ của Cty A vào Sổ công nợ, hạn 15/11/2026 (em đề xuất)");
    assert.equal(o.options[1]!.label, "Ghi 48.000.000 ₫ vào Sổ thu chi");
    assert.equal(o.options[2]!.label, "Không ghi");
    assert.ok(o.question.startsWith("Anh có muốn em ghi vào sổ không? (TL-7301)"));
    assert.ok(o.question.includes("\n1. ") && o.question.includes("\n0. "));
  });

  it("amount without a date ⇒ option 1 = Sổ thu chi", () => {
    const o = bookOfferOf({ amount: "250000" }, "TL-9");
    assert.ok(o);
    assert.equal(o.suggested.book, "cashbook");
    assert.equal(o.options[0]!.label, "Ghi 250.000 ₫ vào Sổ thu chi (em đề xuất)");
    assert.equal(o.options[1]!.book, "debts");
  });

  it("R-ASK-SUGGEST replies: ok / 1 / option words ⇒ suggestion; 0 / không ⇒ none; information ⇒ null", () => {
    const o = bookOfferOf({ amount: "48000000", end_date: "2026-11-15" }, "TL-7301")!;
    assert.equal(bookOfferReply("ok", o)?.n, 1);
    assert.equal(bookOfferReply("1", o)?.n, 1);
    assert.equal(bookOfferReply("2", o)?.book, "cashbook");
    assert.equal(bookOfferReply("ghi vào sổ thu chi", o)?.book, "cashbook");
    assert.equal(bookOfferReply("0", o)?.n, 0);
    assert.equal(bookOfferReply("không", o)?.n, 0);
    assert.equal(bookOfferReply("hợp đồng này của bên B nhé", o), null);
  });

  it("the persona rule names the pattern, one question per document, single book_record on ok, no job, no file", () => {
    for (const w of ["KHÔNG tự gọi book_record", "MỘT câu có đề xuất", "(em đề xuất)", "0. Không ghi", "Hỏi MỘT lần", "book_record MỘT lần", "KHÔNG mở việc nhiều bước", "KHÔNG tạo file"]) {
      assert.ok(BOOK_OFFER_RULE.includes(w), w);
    }
  });
});
