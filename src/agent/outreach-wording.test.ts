import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { differsALot, fixBasics, polishGuard, polishMessage } from "./outreach-wording.js";

// [2026-10-18 00:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-N1 — the live message was "mai 20h tối hop" (typo kept in the sent text)
describe("PHASE-0.120 wording — fixBasics (deterministic fallback)", () => {
  it("W1 the real typo is fixed, first letter capital, full stop added, nothing invented", () => {
    assert.equal(fixBasics("mai 20h tối hop"), "Mai 20h tối họp.");
    assert.equal(fixBasics("  mai   20h toi hop  "), "Mai 20h tối họp.");
    assert.equal(fixBasics("nop bao cao truoc 5h"), "Nộp báo cáo truoc 5h.");
    assert.equal(fixBasics("họp lúc 9h nhe"), "Họp lúc 9h nhé.");
  });
  it("W2 'toi' alone (could be 'tôi') and already-fine text are left alone; trailing punctuation kept", () => {
    assert.equal(fixBasics("toi se di"), "Toi se di.");
    assert.equal(fixBasics("Mai họp nhé!"), "Mai họp nhé!");
    assert.equal(fixBasics("Mai họp 😊"), "Mai họp 😊");
    assert.equal(fixBasics(""), "");
  });
});

describe("PHASE-0.120 wording — polishGuard", () => {
  const orig = "mai 20h tối hop";
  it("G1 a natural rewrite that adds only politeness passes", () => {
    assert.deepEqual(polishGuard(orig, "Mai 20h tối mình họp nhé chị ạ.", ["chị Trang"]), { ok: true });
    assert.deepEqual(polishGuard(orig, "Chị Trang ơi, mai 20h tối mình họp nhé ạ.", ["chị Trang"]), { ok: true });
  });
  it("G2 a new time / date / number is rejected; a lost number is rejected", () => {
    assert.equal((polishGuard(orig, "Mai 20h30 tối mình họp nhé chị ạ.") as { why: string }).why.startsWith("new_number"), true);
    assert.equal((polishGuard(orig, "Mai 20h tối họp ngày 18/10 nhé ạ.") as { why: string }).why.startsWith("new_number"), true);
    assert.equal((polishGuard(orig, "Mai tối mình họp nhé chị ạ.") as { why: string }).why.startsWith("lost_number"), true);
  });
  it("G3 a new link, a new place name, or too long is rejected", () => {
    assert.equal((polishGuard(orig, "Mai 20h tối họp tại https://zoom.us/j/1 nhé ạ.") as { why: string }).why, "new_link");
    assert.equal((polishGuard("mai họp", "Mai họp ở Công ty Phương Nam nhé ạ.") as { why: string }).why.startsWith("new_name"), true);
    assert.equal((polishGuard(orig, "Mai 20h tối mình họp nhé chị ạ. " + "Rất mong chị sắp xếp thời gian để tham gia đầy đủ buổi họp quan trọng này ạ, cảm ơn chị rất nhiều.") as { why: string }).why, "too_long");
    assert.equal((polishGuard(orig, "") as { why: string }).why, "empty");
  });
  it("G4 allowed recipient name and a capital at sentence start are fine", () => {
    assert.deepEqual(polishGuard("nhắc chị Trang nộp báo cáo", "Chị Trang ơi, nhớ nộp báo cáo giúp mình nhé.", ["chị Trang"]), { ok: true });
  });
});

describe("PHASE-0.120 wording — polishMessage", () => {
  it("P1 a good LLM rewrite is used; quotes and 'Tin nhắn:' prefix are stripped", async () => {
    const r = await polishMessage({ original: "mai 20h tối hop", recipients: ["chị Trang"], llm: async () => "Tin nhắn: “Mai 20h tối mình họp nhé chị ạ.”" });
    assert.deepEqual(r, { text: "Mai 20h tối mình họp nhé chị ạ.", via: "llm" });
  });
  it("P2 an LLM rewrite that invents a time falls back to the deterministic text, and says why", async () => {
    const r = await polishMessage({ original: "mai 20h tối hop", recipients: ["chị Trang"], llm: async () => "Mai 19h30 tối họp nhé chị ạ." });
    assert.equal(r.via, "fallback");
    assert.equal(r.text, "Mai 20h tối họp.");
    assert.match(r.why ?? "", /new_number/);
  });
  it("P3 LLM error, timeout, no LLM, and 'raw' all give the deterministic text without throwing", async () => {
    assert.equal((await polishMessage({ original: "mai hop", recipients: [], llm: async () => { throw new Error("boom"); } })).via, "fallback");
    assert.equal((await polishMessage({ original: "mai hop", recipients: [], llm: () => new Promise<string>(() => undefined), timeoutMs: 20 })).via, "fallback");
    assert.equal((await polishMessage({ original: "mai hop", recipients: [] })).text, "Mai họp.");
    const raw = await polishMessage({ original: "mai hop", recipients: [], llm: async () => "KHÔNG ĐƯỢC GỌI", raw: true });
    assert.deepEqual(raw, { text: "Mai họp.", via: "raw" });
  });
  it("P4 the owner-reminder audience uses the self prompt and still passes the guard", async () => {
    let sys = "";
    const r = await polishMessage({ original: "đi đón con", recipients: [], audience: "owner", llm: async (s) => { sys = s; return "Anh Chu ơi, đến giờ đi đón con rồi ạ."; } });
    assert.match(sys, /chính chủ/);
    assert.equal(r.via, "fallback"); // "Chu" is a new name in the rewrite: the guard stops it unless the owner's name is allowed
  });
  it("P5 differsALot: a typo fix is not 'a lot'; a rewrite is", () => {
    assert.equal(differsALot("mai 20h tối hop", "Mai 20h tối họp."), false);
    assert.equal(differsALot("mai 20h tối hop", "Chị Trang ơi, mai 20h tối mình họp nhé chị ạ."), true);
  });
});
