import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatLookupReply } from "./lookup-reply.js";
import { forcedFirstTool, isPureLookup } from "./forced-first-tool.js";

// [2026-10-17 11:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 — the real find_recipient output of live turn 12591 (23:11)
const REAL = {
  ok: true,
  candidates: [
    { ref: "r55866e", name: "Thu Trang", kind: "người", reachable: false, last_message: "chưa có tin" },
    { ref: "r1de537", name: "Tranghana Nutritionist, Chị Btne...", kind: "người", reachable: true, last_message: "10:28:45 17/10/2026" },
  ],
  note: "Nhiều ứng viên ⇒ đánh số liệt kê …",
};

describe("PHASE-0.120 lookup reply", () => {
  it("L1 the real result is listed: both people, who can be messaged and who cannot, no ref/phone printed", () => {
    const t = formatLookupReply("Trang", REAL)!;
    assert.match(t, /có 2 kết quả cho "Trang"/);
    assert.match(t, /1\. Thu Trang \(người\) - chưa từng nhắn với số này nên em chưa gửi được/);
    assert.match(t, /2\. Tranghana Nutritionist, Chị Btne\.\.\. \(người\) - nhắn gần nhất: 10:28:45 17\/10\/2026/);
    assert.doesNotMatch(t, /r55866e|r1de537/);
    assert.match(t, /gửi/);
  });

  it("L2 approximate matches say so; empty result says 'không thấy' honestly; groups show members", () => {
    const approx = formatLookupReply("Hana", { ok: true, candidates: [{ name: "Hana Spa", kind: "người", reachable: true, last_message: "hôm qua", match: "gần giống tên" }] })!;
    assert.match(approx, /không có ai tên đúng "Hana"/);
    assert.match(formatLookupReply("Xyz", { ok: true, candidates: [] })!, /không thấy ai hay nhóm nào tên "Xyz"/);
    assert.match(formatLookupReply("Kinh", { ok: true, candidates: [{ name: "Nhóm Kinh doanh", kind: "nhóm", members: 12, reachable: true, last_message: "10:00" }] })!, /\(nhóm, 12 thành viên\)/);
  });

  it("L3 JSON string and {value} wrappers work; an error or a malformed output ⇒ undefined (the model's own text stays)", () => {
    assert.ok(formatLookupReply("Trang", JSON.stringify(REAL)));
    assert.ok(formatLookupReply("Trang", { value: REAL }));
    assert.equal(formatLookupReply("Trang", { ok: false, loi: "x" }), undefined);
    assert.equal(formatLookupReply("Trang", "không phải JSON"), undefined);
    assert.equal(formatLookupReply("Trang", undefined), undefined);
  });

  it("L4 more than 8 results are cut with a count", () => {
    const many = { ok: true, candidates: Array.from({ length: 11 }, (_, i) => ({ name: `Trang ${i}`, kind: "người", reachable: true, last_message: "x" })) };
    const t = formatLookupReply("Trang", many)!;
    assert.match(t, /8\. Trang 7/);
    assert.doesNotMatch(t, /9\. Trang 8/);
    assert.match(t, /và 3 kết quả nữa/);
  });

  it("L5 isPureLookup: a lookup yes, a send / go-ahead no", () => {
    for (const t of ["tìm trong danh bạ của em những chị tên Trang", "tìm Hana thôi", "Tìm Trang Hana", "tìm 097387"]) assert.equal(isPureLookup(t), true, t);
    for (const t of ["nhắn anh Nam là mai họp", "nhắn riêng cho số Trang Hana 0973878338 nhắc mai họp", "gửi đi", "ok, em nhắn cho chị ý nhé", "hôm nay doanh số thế nào"]) assert.equal(isPureLookup(t), false, t);
    assert.equal(forcedFirstTool({ text: "tìm Hana thôi", offeredToolKeys: ["find_recipient"], stepNumber: 0 }), "find_recipient");
  });
});

import { prependToLastUser } from "./lookup-reply.js";
describe("PHASE-0.120 prependToLastUser", () => {
  it("U1 the block goes at the START of the LAST user message (string and parts), earlier messages and the original array are untouched", () => {
    const msgs = [{ role: "user", content: "cũ" }, { role: "assistant", content: "ok" }, { role: "user", content: "nhắn chị Lan là mai họp" }];
    const out = prependToLastUser(msgs, "[KẾT QUẢ]");
    assert.equal(out[2]!.content, "[KẾT QUẢ]\n\nnhắn chị Lan là mai họp");
    assert.equal(out[0]!.content, "cũ");
    assert.equal(msgs[2]!.content, "nhắn chị Lan là mai họp");
    const parts = prependToLastUser([{ role: "user", content: [{ type: "text", text: "hi" }, { type: "image", image: "x" }] }], "[B]");
    assert.deepEqual((parts[0]!.content as { type: string; text?: string }[]).map((p) => p.type), ["text", "text", "image"]);
    assert.equal((parts[0]!.content as { text?: string }[])[0]!.text, "[B]");
  });
  it("U2 empty block or no user message ⇒ unchanged copy", () => {
    const msgs = [{ role: "assistant", content: "x" }];
    assert.deepEqual(prependToLastUser(msgs, "[B]"), msgs);
    assert.deepEqual(prependToLastUser([{ role: "user", content: "a" }], "  "), [{ role: "user", content: "a" }]);
  });
});
