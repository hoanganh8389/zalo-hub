// [2026-11-12 09:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-5/6/7 T001-2 — danh bạ tên → uid, mention đọc từ tin đến, "@Tên" trong câu trả lời
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  chuanHoaTen,
  findMembersByName,
  membersFromGroupInfo,
  mentionsFromText,
  noteGroupMembers,
  resetGroupMemberDirectoryForTest,
} from "./group-member-directory.js";
import { parseIncomingMessage } from "./zalo-message-parser.js";

const K = "acc:g1";

beforeEach(() => resetGroupMemberDirectoryForTest());

describe("danh bạ nhóm - tìm theo tên", () => {
  it("khớp trọn không dấu, khớp tên gốc trước ' - ', khớp tiền tố theo từ", () => {
    noteGroupMembers(K, [
      { uid: "1111111", name: "Trang Hana - Phiên Bản Số" },
      { uid: "2222222", name: "Mỹ Linh - Trợ Lí Số" },
      { uid: "3333333", name: "Lê Đình Truyền" },
    ]);
    assert.deepEqual(findMembersByName(K, "@Trang Hana - Phiên Bản Số").map((m) => m.uid), ["1111111"]);
    assert.deepEqual(findMembersByName(K, "Trang Hana").map((m) => m.uid), ["1111111"]);
    assert.deepEqual(findMembersByName(K, "my linh").map((m) => m.uid), ["2222222"]);
    assert.deepEqual(findMembersByName(K, "Lê Đình").map((m) => m.uid), ["3333333"]);
    assert.deepEqual(findMembersByName(K, "Không Có"), []);
    assert.equal(chuanHoaTen("@Đình  Truyền"), "dinh truyen");
  });

  it("hai người trùng tên ⇒ trả cả hai (tool hỏi lại bằng tên)", () => {
    noteGroupMembers(K, [
      { uid: "1111111", name: "Nam" },
      { uid: "2222222", name: "Nam" },
    ]);
    assert.equal(findMembersByName(K, "Nam").length, 2);
  });

  it("bỏ uid không hợp lệ (@all = -1, rỗng)", () => {
    noteGroupMembers(K, [
      { uid: "-1", name: "All" },
      { uid: "", name: "X" },
    ]);
    assert.deepEqual(findMembersByName(K, "All"), []);
  });

  it("getGroupInfo ⇒ thành viên có tên", () => {
    const info = { gridInfoMap: { g1: { currentMems: [{ id: "1111111", dName: "Trang Hana" }, { id: "2" }] } } };
    assert.deepEqual(membersFromGroupInfo(info, "g1"), [{ uid: "1111111", name: "Trang Hana" }]);
  });
});

describe("@Tên trong câu trả lời ⇒ mention thật", () => {
  const members = [
    { uid: "1111111", name: "Trang Hana - Phiên Bản Số" },
    { uid: "3333333", name: "Lê Đình Truyền" },
  ];

  it("gắn theo tên đầy đủ và tên gốc, đúng pos/len", () => {
    const text = "Dạ @Trang Hana nhớ họp nhé, @Lê Đình Truyền cũng vậy";
    const m = mentionsFromText(text, members);
    assert.deepEqual(m, [
      { pos: 3, uid: "1111111", len: "@Trang Hana".length },
      { pos: text.indexOf("@Lê"), uid: "3333333", len: "@Lê Đình Truyền".length },
    ]);
  });

  it("không gắn khi sau tên còn chữ (tên khác), không gắn lại chỗ đã có", () => {
    assert.deepEqual(mentionsFromText("@Trang Hanami", members), []);
    assert.deepEqual(mentionsFromText("@Trang Hana ơi", members, [{ pos: 0, uid: "1111111", len: 11 }]), []);
  });

  it("không có danh bạ (chat riêng) ⇒ không gắn gì", () => {
    assert.deepEqual(mentionsFromText("@Trang Hana", []), []);
  });
});

describe("parser giữ người được @ trong tin đến", () => {
  it("uid + tên cắt theo pos/len; bỏ chính nick và @all", () => {
    const text = "@Biz AI tag giúp @Trang Hana nhé @All";
    const raw = {
      type: 1,
      threadId: "g1",
      data: {
        msgType: "webchat",
        content: text,
        uidFrom: "9999999",
        dName: "Lê Đình Truyền",
        msgId: "1",
        cliMsgId: "1",
        mentions: [
          { uid: "8888888", pos: 0, len: 7 },
          { uid: "1111111", pos: text.indexOf("@Trang"), len: "@Trang Hana".length },
          { uid: "-1", pos: text.indexOf("@All"), len: 4 },
        ],
      },
    };
    const msg = parseIncomingMessage("acc", "8888888", raw, "normal" as never);
    assert.equal(msg.mentionsMe, true);
    assert.deepEqual(msg.mentions, [{ uid: "1111111", name: "Trang Hana" }]);
  });
});
