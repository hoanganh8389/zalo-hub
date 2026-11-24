/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 06:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 / S133-Mb — entry-meta@1 on the cell: known keys only, limits, defensive JSON, the image /
// document mapping (OCR kept apart from the description), fixtures contracts/fixtures/s133/entry-meta.v1.json (copied from the site's ENTRY-META-v1 examples).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { s133Dir } from "../../contracts/checksum.js";
import { clipEntryMeta, ENTRY_META_LIMITS, errorMeta, byOf, fold, parseModelJson } from "./entry-meta.js";
import { setupTestEnv } from "../shared/test-env-setup.js";

setupTestEnv();
const { documentMetaOf, imageMetaOf } = await import("./entry-meta-extract.js");

const FX = JSON.parse(readFileSync(path.join(s133Dir(), "entry-meta.v1.json"), "utf8")) as {
  valid: Record<string, unknown>[];
  invalid: Record<string, unknown>[];
  vision_body: Record<string, unknown>;
  document_answer: string;
};
const KNOWN = new Set(["about", "caption", "ocr", "keywords", "topics", "entities", "people", "amounts", "by", "status", "error"]);
const NOW = new Date("2026-10-24T11:00:00Z");

describe("entry-meta@1 clip (strict site door, doc 81 §2)", () => {
  it("valid fixtures keep their content; only known keys leave the cell", () => {
    const m = clipEntryMeta(FX.valid[0]!);
    assert.equal(m.about, FX.valid[0]!.about);
    assert.equal(m.caption, "Cô gửi lịch họp nhé");
    assert.equal(m.ocr?.text.startsWith("THÔNG BÁO\nHọp phụ huynh"), true);
    assert.deepEqual(m.keywords, ["họp phụ huynh", "lớp 3A", "nhà trường"]);
    assert.deepEqual(m.entities?.[0], { type: "date", text: "26/10/2026", value: "2026-10-26" });
    assert.deepEqual(m.people, [{ name: "cô Hạnh", role: "sender" }]);
    assert.deepEqual(clipEntryMeta(FX.valid[1]!).amounts, [{ value: 1500000, currency: "VND", label: "học phí" }]);
    for (const k of Object.keys(clipEntryMeta(FX.invalid[0]!))) assert.ok(KNOWN.has(k), `unknown key ${k} would be a 400 at the site`);
    assert.deepEqual(clipEntryMeta(FX.invalid[0]!), { about: "x" });
  });

  it("every limit is applied before sending (the site refuses, never trims, on lists)", () => {
    const L = ENTRY_META_LIMITS;
    const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i));
    const m = clipEntryMeta({
      about: "a".repeat(900),
      caption: "c".repeat(900),
      ocr: { text: "x".repeat(5000), lang: "VI!" },
      keywords: many(30, (i) => `từ khoá ${i} ${"k".repeat(60)}`),
      topics: many(9, (i) => `chủ đề ${i}`),
      entities: many(40, (i) => ({ type: i % 2 ? "org" : "weird", text: `e${i}` })),
      people: many(15, (i) => ({ name: `Người ${i}`, contact_ref: "ct_abcd", match: "verified" })),
      amounts: many(12, (i) => ({ value: i * 1000.4, currency: "vnd" })),
    });
    assert.equal(m.about?.length, L.about);
    assert.equal(m.caption?.length, L.caption);
    assert.equal(m.ocr?.text.length, L.ocr);
    assert.equal(m.ocr?.chars, 5000);
    assert.equal(m.ocr?.truncated, true);
    assert.equal(m.ocr?.lang, "vi");
    assert.equal(m.keywords?.length, L.keywords);
    assert.ok(m.keywords!.every((k) => k.length <= L.keyword));
    assert.equal(m.topics?.length, L.topics);
    assert.equal(m.entities?.length, L.entities);
    assert.equal(m.entities?.[0]?.type, "other", "an unknown entity type becomes other");
    assert.equal(m.people?.length, L.people);
    assert.ok(m.people!.every((p) => !("contact_ref" in p)), "a contact ref never comes from model words (R-CID-6)");
    assert.equal(m.amounts?.length, L.amounts);
    assert.ok(m.amounts!.every((a) => Number.isInteger(a.value) && a.currency === "VND"));
  });

  it("errors are the four-field shape; by is sanitized", () => {
    const by = byOf("gpt/x y!", "vision.analyze", NOW, 0.7);
    assert.deepEqual(by, { actor: "cell", model: "gpt/xy", at: "2026-10-24T11:00:00.000Z", op: "vision.analyze", confidence: 0.7 });
    const e = errorMeta("skipped", "Vision Not-Configured", "m".repeat(300), "h", by);
    assert.equal(e.status, "skipped");
    assert.equal(e.error?.code, "vision_not_configured");
    assert.equal(e.error?.message.length, 200);
  });
});

describe("model JSON (untrusted input)", () => {
  it("fenced / prefixed JSON parses; garbage is null; arrays are not objects", () => {
    assert.deepEqual(parseModelJson('```json\n{"about":"a"}\n```'), { about: "a" });
    assert.deepEqual(parseModelJson('Đây là kết quả: {"about":"b"} xong'), { about: "b" });
    assert.equal(parseModelJson("không phải JSON"), null);
    assert.equal(parseModelJson("[1,2]"), null);
    assert.equal(fold("Trường Học ĐẸP"), "truong hoc dep");
  });

  it("image: about from the model, OCR kept apart (verbatim), phone dropped from people, '5.000.000' ⇒ 5000000, unknown key dropped", () => {
    const got = imageMetaOf(FX.vision_body, NOW);
    assert.equal(got.about, "Thông báo họp phụ huynh lớp 3A của trường THCS Nguyễn Du.");
    assert.equal(got.ocr, "THÔNG BÁO\nHọp phụ huynh lớp 3A lúc 8h00 thứ Bảy 26/10/2026");
    assert.notEqual(got.ocr, got.about);
    assert.deepEqual(got.meta.people, [{ name: "cô Hạnh", role: "sender" }]);
    assert.deepEqual(got.meta.amounts, [{ value: 5000000, currency: "VND", label: "quỹ lớp" }]);
    assert.equal(got.meta.status, "done");
    assert.equal(got.meta.by?.op, "vision.analyze");
    assert.equal(got.meta.by?.model, "vision-model-x");
    assert.equal(got.meta.by?.confidence, 0.9);
    for (const k of Object.keys(got.meta)) assert.ok(KNOWN.has(k), k);
  });

  it("image: a model that ignored our shape still yields about + OCR from the gateway fields", () => {
    const got = imageMetaOf({ success: true, summary: "Ảnh hoá đơn điện.", ocr_text: ["EVN", "Tổng: 512.000đ"], entities: ["EVN"], raw_text: "not json" }, NOW);
    assert.equal(got.about, "Ảnh hoá đơn điện.");
    assert.equal(got.ocr, "EVN\nTổng: 512.000đ");
    assert.deepEqual(got.meta.entities, [{ type: "other", text: "EVN" }]);
  });

  it("document: JSON summary ⇒ meta without OCR; a plain answer becomes about only", () => {
    const m = documentMetaOf(FX.document_answer, NOW);
    assert.match(m.about ?? "", /Hợp đồng thuê kho/);
    assert.equal(m.ocr, undefined, "a text document never claims OCR");
    assert.deepEqual(m.amounts, [{ value: 15000000, currency: "VND", label: "tiền thuê tháng" }]);
    assert.equal(m.by?.op, "document.summary");
    const plain = documentMetaOf("Tài liệu nói về\nkế hoạch quý 4.", NOW);
    assert.deepEqual(Object.keys(plain).sort(), ["about", "by", "status"]);
    assert.equal(plain.about, "Tài liệu nói về kế hoạch quý 4.");
  });
});
