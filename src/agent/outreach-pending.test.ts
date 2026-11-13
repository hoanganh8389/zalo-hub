import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createStore, parseChoice } from "./outreach-pending.js";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §12 A1 — ca thật 16:02: chủ chép nguyên dòng lựa chọn
describe("parseChoice — chép nguyên dòng / tên dài", () => {
  const opts = ["hop-dong-thanh-toan-tour-phuong-nam.docx", "template-kich-ban-xay-kenh-tiktok_1.docx"];
  it("C1 '1. <tên file>' and the bare long name pick that option", () => {
    assert.deepEqual(parseChoice("1. hop-dong-thanh-toan-tour-phuong-nam.docx", opts), [0]);
    assert.deepEqual(parseChoice("2) template-kich-ban-xay-kenh-tiktok_1.docx", opts), [1]);
    assert.deepEqual(parseChoice("hop-dong-thanh-toan-tour-phuong-nam.docx", opts), [0]);
    assert.deepEqual(parseChoice("số 1. hop-dong-thanh-toan-tour-phuong-nam", opts), [0]);
  });
  it("C2 a number that disagrees with the name, or a long unrelated sentence, is not a choice", () => {
    assert.equal(parseChoice("2. hop-dong-thanh-toan-tour-phuong-nam.docx", opts), undefined);
    assert.equal(parseChoice("soạn lại hợp đồng thanh toán tour Phương Nam sang đặt cọc 30%", opts), undefined);
  });
});

const OPTS = ["Thu Trang", "Trang Hana - Phiên Bản Số", "Trang Nguyễn"];

describe("PHASE-0.120 pending — store", () => {
  it("S1 a value lives 10 minutes and then disappears; clear removes it", () => {
    const s = createStore<string>(10 * 60_000);
    s.set("k", "v", 1000);
    assert.equal(s.get("k", 1000 + 9 * 60_000), "v");
    assert.equal(s.get("k", 1000 + 11 * 60_000), undefined);
    s.set("k", "v2", 5000);
    s.clear("k");
    assert.equal(s.get("k", 5000), undefined);
  });
});

describe("PHASE-0.120 pending — parseChoice", () => {
  it("C1 numbers, several numbers, words, 'cả hai', 'tất cả'", () => {
    assert.deepEqual(parseChoice("1", OPTS), [0]);
    assert.deepEqual(parseChoice("số 2", OPTS), [1]);
    assert.deepEqual(parseChoice("1 và 3", OPTS), [0, 2]);
    assert.deepEqual(parseChoice("1,3", OPTS), [0, 2]);
    assert.deepEqual(parseChoice("hai", OPTS), [1]);
    assert.deepEqual(parseChoice("cả hai", OPTS), [0, 1, 2]);
    assert.deepEqual(parseChoice("tất cả", OPTS), [0, 1, 2]);
    assert.deepEqual(parseChoice("gửi hết", OPTS), [0, 1, 2]);
  });
  it("C2 a unique name fragment chooses; an ambiguous fragment does not", () => {
    assert.deepEqual(parseChoice("thu trang", OPTS), [0]);
    assert.deepEqual(parseChoice("phiên bản số", OPTS), [1]);
    assert.equal(parseChoice("trang", OPTS), undefined);
  });
  it("C3 out-of-range numbers, long sentences and new commands are NOT choices", () => {
    assert.equal(parseChoice("5", OPTS), undefined);
    assert.equal(parseChoice("1 và 7", OPTS), undefined);
    assert.equal(parseChoice("nhắn cho chị Lan là mai họp nhé", OPTS), undefined);
    assert.equal(parseChoice("", OPTS), undefined);
    assert.equal(parseChoice("1", []), undefined);
  });
});
