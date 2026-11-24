import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approveCopy, askFileCopy, cancelCopy, chooseCopy, draftCopy, selfReminderCopy, whenLabel } from "./outreach-copy.js";

describe("PHASE-0.120 copy — draft", () => {
  const base = { seed: "H8EL", to: [{ name: "Tranghana Nutritionist", kind: "người" as const }], text: "Mai 20h tối mình họp nhé chị ạ.", signature: "— Trợ lý của Hana" };

  it("C1 natural, not stiff: no 'CHƯA gửi gì', no '→ tên:' label, no ref, no code unless asked; shows recipient + 'ngay khi anh đồng ý'", () => {
    const t = draftCopy(base);
    assert.doesNotMatch(t, /CHƯA gửi gì|→|\[ref|\[mã nháp/);
    assert.match(t, /“Mai 20h tối mình họp nhé chị ạ\.”\n— Trợ lý của Hana/);
    assert.match(t, /Gửi cho: Tranghana Nutritionist/);
    assert.match(t, /Giờ gửi: ngay khi anh đồng ý/);
    assert.match(t, /“ok”|đồng ý/);
  });

  it("C2 the same seed gives the same sentence; different seeds can differ", () => {
    assert.equal(draftCopy(base), draftCopy(base));
    const heads = new Set(["A1", "B2", "C3", "D4", "E5", "F6"].map((s) => draftCopy({ ...base, seed: s }).split("\n")[0]));
    assert.ok(heads.size >= 2);
  });

  it("C3 the code only when asked; when label, attachment, skipped groups and the 'nguyên văn' hint appear", () => {
    const t = draftCopy({ ...base, code: "H8EL", showCode: true, when: "00:48 hôm nay", attachmentName: "Hop-dong.docx", originalIfRewritten: "mai 20h tối hop", skipped: [{ name: "Lớp 3", why: "chưa từng nhắn" }] });
    assert.match(t, /\[mã nháp H8EL\]/);
    assert.match(t, /Giờ gửi: 00:48 hôm nay/);
    assert.match(t, /Kèm file: Hop-dong\.docx/);
    assert.match(t, /“nguyên văn”.*“mai 20h tối hop”/);
    assert.match(t, /Em bỏ qua Lớp 3 \(chưa từng nhắn\)/);
  });

  it("C4 several recipients are listed one per line and the ask is for the whole batch", () => {
    const t = draftCopy({ ...base, to: [{ name: "Lớp học A", kind: "nhóm" }, { name: "Lớp học B", kind: "nhóm" }, { name: "Lớp học C", kind: "nhóm" }] });
    assert.match(t, /Gửi cho 3 nơi:\n- Nhóm Lớp học A\n- Nhóm Lớp học B\n- Nhóm Lớp học C/);
    assert.doesNotMatch(t, /nhóm nhóm/i);
  });
});

describe("PHASE-0.120 copy — the rest", () => {
  it("C5 approve: sent / scheduled / failed are told separately; a group is named plainly", () => {
    assert.match(approveCopy("X", true, [{ name: "Chị Trang", status: "đã gửi" }]), /Chị Trang.*✅/);
    const m = approveCopy("X", false, [{ name: "A", status: "đã gửi" }, { name: "B", status: "đã hẹn 20:00 hôm nay" }, { name: "C", status: "chưa gửi", reason: "account_cap" }]);
    assert.match(m, /A/);
    assert.match(m, /hẹn gửi B \(20:00 hôm nay\)/);
    assert.match(m, /Chưa gửi được C \(account_cap\)/);
  });

  it("C6 choose copy lists FULL names with kind and last message, never a ref; unreachable is said plainly", () => {
    const t = chooseCopy("Trang", [
      { name: "Thu Trang", kind: "người", lastMessage: "10:28 hôm nay", reachable: true },
      { name: "Trang Hana - Phiên Bản Số", kind: "nhóm", members: 12, reachable: true },
      { name: "Trang Nguyễn", kind: "người", reachable: false },
    ]);
    assert.match(t, /3 kết quả cho “Trang”/);
    assert.match(t, /1\. Thu Trang \(người\) - nhắn gần nhất 10:28 hôm nay/);
    assert.match(t, /2\. Trang Hana - Phiên Bản Số \(nhóm, 12 thành viên\)/);
    assert.match(t, /3\. Trang Nguyễn \(người\) - chưa từng nhắn với số này, em chưa gửi được/);
    assert.match(t, /“1 và 3”/);
  });

  it("C7 whenLabel: today / tomorrow / another day in the given zone", () => {
    const now = new Date("2026-10-17T17:20:00Z"); // 00:20 ngày 18/10 giờ VN
    assert.equal(whenLabel(new Date("2026-10-17T17:48:00Z"), now, "Asia/Ho_Chi_Minh"), "00:48 hôm nay");
    assert.equal(whenLabel(new Date("2026-10-18T13:00:00Z"), now, "Asia/Ho_Chi_Minh"), "20:00 hôm nay");
    assert.equal(whenLabel(new Date("2026-10-19T13:00:00Z"), now, "Asia/Ho_Chi_Minh"), "20:00 ngày mai");
    assert.equal(whenLabel(new Date("2026-10-25T01:00:00Z"), now, "Asia/Ho_Chi_Minh"), "08:00 ngày 25/10");
  });

  it("C8 small copies", () => {
    assert.match(cancelCopy(), /huỷ/);
    assert.match(selfReminderCopy("00:48 hôm nay", "Anh Chu ơi, đến giờ đi đón con rồi ạ."), /Em sẽ nhắc anh lúc 00:48 hôm nay: “Anh Chu ơi/);
    assert.match(askFileCopy([]), /gửi file vào đây/);
    assert.match(askFileCopy(["a.pdf", "b.docx"]), /1\. a\.pdf\n2\. b\.docx/);
  });
});
