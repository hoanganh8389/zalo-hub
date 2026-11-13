import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPartOf, hasCreateIntent, newDocsSince, splitCreateThenSend } from "./outreach-handoff.js";

// [2026-10-18 05:17 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 82 §11 — ca thật 18/10 16:01: không có "cho" trước người nhận
describe("splitCreateThenSend — 'rồi gửi anh Truyền cho mình nhé'", () => {
  it("H1 a recipient that starts with a kinship word needs no 'cho'; the trailing 'cho mình nhé' is not part of the name", () => {
    const t = "soạn lại hợp đồng thanh toán tour Phương Nam sang đặt cọc trước 30% rồi gửi anh Truyền cho mình nhé";
    assert.deepEqual(splitCreateThenSend(t), { who: "anh Truyền", kind: "person" });
    assert.equal(createPartOf(t), "soạn lại hợp đồng thanh toán tour Phương Nam sang đặt cọc trước 30%");
  });
  it("H2 the old 'gửi cho chị Trang' form still works; a sentence without a send step is returned whole", () => {
    assert.deepEqual(splitCreateThenSend("soạn hợp đồng cho công ty ABC rồi gửi cho chị Trang"), { who: "chị Trang", kind: "person" });
    assert.equal(createPartOf("soạn hợp đồng cho công ty ABC"), "soạn hợp đồng cho công ty ABC");
  });
});

describe("PHASE-0.120 handoff — create-then-send detection", () => {
  it("H1 'create X then send to Y' is recognised, with the recipient and its kind", () => {
    assert.deepEqual(splitCreateThenSend("Soạn hợp đồng cho công ty ABC rồi gửi cho chị Trang"), { who: "chị Trang", kind: "person" });
    assert.deepEqual(splitCreateThenSend("tạo file excel doanh số tháng 10, gửi file cho nhóm Kinh doanh"), { who: "nhóm Kinh doanh", kind: "group" });
    assert.deepEqual(splitCreateThenSend("làm báo giá cho khách Phương Nam xong gửi luôn cho chị Lan nhé"), { who: "chị Lan", kind: "person" });
    assert.deepEqual(splitCreateThenSend("vẽ poster khai giảng sau đó gửi vào nhóm Lớp học A"), { who: "nhóm Lớp học A", kind: "group" });
  });

  it("H2 things that are NOT create-then-send: plain send, schedule, lookup, create only", () => {
    for (const t of [
      "gửi tài liệu này cho chị Trang",
      "gửi file vừa rồi cho nhóm Kinh doanh",
      "Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo",
      "nhắn cho chị Lan là mai họp",
      "soạn hợp đồng cho công ty ABC",
      "tìm trong danh bạ những người tên Trang",
      "",
    ]) assert.equal(splitCreateThenSend(t), undefined, t);
  });

  it("H3 hasCreateIntent: products yes, schedule / chat no", () => {
    for (const t of ["soạn hợp đồng cho khách", "tạo file excel doanh số", "viết báo cáo tuần", "lập biên bản họp", "vẽ poster khai giảng", "làm báo giá"]) assert.equal(hasCreateIntent(t), true, t);
    for (const t of ["tạo lịch 20h thông báo", "lên lịch gửi nhóm", "gửi tài liệu này", "nhắc anh đi đón con"]) assert.equal(hasCreateIntent(t), false, t);
  });

  it("H4 newDocsSince: only files saved AFTER the mark, newest first", () => {
    const docs = [{ fileName: "cu.pdf", savedAt: 100 }, { fileName: "moi-1.docx", savedAt: 300 }, { fileName: "moi-2.docx", savedAt: 400 }];
    assert.deepEqual(newDocsSince(docs, 200).map((d) => d.fileName), ["moi-2.docx", "moi-1.docx"]);
    assert.deepEqual(newDocsSince(docs, 400), []);
  });
});

describe("PHASE-0.120 handoff — the same file saved twice counts once", () => {
  it("D1 a gen- copy and the deliverFile copy of one file are ONE candidate (the newest)", () => {
    const docs = [{ fileName: "Hop-dong-ABC.docx", savedAt: 300 }, { fileName: "hop-dong-abc.docx", savedAt: 310 }, { fileName: "Bao-gia.pdf", savedAt: 305 }];
    const r = newDocsSince(docs, 200);
    assert.deepEqual(r.map((d) => d.fileName), ["hop-dong-abc.docx", "Bao-gia.pdf"]);
  });
});

// [2026-10-19 05:40 PM Johnny Chu - Chu Hoàng Anh] ca thật 17:06 lượt 13012 — "… làm file word gửi anh nhé": "anh" là CHÍNH người đang nói, không phải người nhận
describe("splitCreateThenSend — danh xưng đứng một mình là chính người nói", () => {
  it("H-self 'gửi anh / gửi cho em / gửi chị nhé' is NOT a handoff; 'gửi anh Truyền' still is", () => {
    for (const t of ["research tìm kiếm rồi làm file word gửi anh nhé", "tạo file excel rồi gửi cho em", "soạn hợp đồng rồi gửi chị nhé", "làm báo giá xong gửi mình nhé"]) assert.equal(splitCreateThenSend(t), undefined, t);
    assert.deepEqual(splitCreateThenSend("làm file word gửi anh Truyền nhé"), { who: "anh Truyền", kind: "person" });
    assert.deepEqual(splitCreateThenSend("Soạn hợp đồng cho công ty ABC rồi gửi cho chị Trang"), { who: "chị Trang", kind: "person" });
  });
});
