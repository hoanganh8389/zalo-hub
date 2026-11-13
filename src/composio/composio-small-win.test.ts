// [2026-10-18 07:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B5 — tin small win: câu cố định, gợi ý sạch, chỉ tới số mà chủ chính là người vừa nối, một lần mỗi kết nối
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let mod: typeof import("./composio-small-win.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./composio-small-win.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const REF = "a".repeat(64);

describe("PHASE-0.122 S122-B5 composio small win", () => {
  it("cleanSuggestions: một dòng, ≤ 120, không link / thẻ, tối đa 3", () => {
    assert.deepEqual(mod.cleanSuggestions(["  Tóm tắt\n5 email ", "xem https://x.io", "<b>x</b> hello", "ok", "a".repeat(121), "Câu 2", "Câu 3", "Câu 4"]), ["Tóm tắt 5 email", "Câu 2", "Câu 3"]);
    assert.deepEqual(mod.cleanSuggestions("x"), []);
    assert.deepEqual(mod.cleanSuggestions([1, null]), []);
  });

  it("smallWinText: tên ứng dụng, tài khoản, gợi ý đánh số; thiếu gợi ý ⇒ gợi ý mặc định", () => {
    const t = mod.smallWinText("gmail", "h***@gmail.com", ["Tóm tắt 5 email mới nhất"]);
    assert.match(t, /^✅ Đã nối Gmail của Boss \(h\*\*\*@gmail\.com\)/);
    assert.match(t, /1\. "Tóm tắt 5 email mới nhất"/);
    assert.match(t, /mở lại kết nối Gmail/);
    assert.doesNotMatch(t, /https?:/);
    assert.match(mod.smallWinText("googledrive", "", []), /1\. "Tìm file hợp đồng/);
    assert.doesNotMatch(mod.smallWinText("canva", "", []), /Thử ngay/, "no default for canva: no empty list");
  });

  it("Facebook: tên trang + ghi chú chưa tự trả lời khách đứng trước gợi ý", () => {
    const t = mod.smallWinText("facebook", "Shop Anh, Shop Em", ["Có bình luận nào mới không"], "Em chưa tự trả lời khách.");
    assert.match(t, /Đã nối Facebook của Boss \(Shop Anh, Shop Em\)/);
    assert.ok(t.indexOf("chưa tự trả lời khách") < t.indexOf("Thử ngay"));
    assert.doesNotMatch(mod.smallWinText("facebook", "", [], ""), /chưa tự trả lời/);
  });

  it("gửi đúng một khoá mỗi kết nối, chỉ chọn số có chủ = người nối", async () => {
    const seen: { key: string; text: string; picks: boolean[] }[] = [];
    const accs = [{ ownerAgent: { principal: { userHash: REF.toUpperCase() } } }, { ownerAgent: { principal: { userHash: "b".repeat(64) } } }, { ownerAgent: null }];
    const r = await mod.bizcityComposioSmallWin(7, { connectedAccountId: "ca_123", toolkit: "gmail", ownerUserRef: REF, label: "me" }, ["Tóm tắt email"], {
      send: async (_t, text, key, pick) => {
        seen.push({ key, text, picks: accs.map((a) => pick(a)) });
        return "sent";
      },
    });
    assert.equal(r, "sent");
    assert.equal(seen[0].key, "sw:ca_123");
    assert.deepEqual(seen[0].picks, [true, false, false]);
    assert.match(seen[0].text, /Tóm tắt email/);
  });

  it("không biết ai nối ⇒ không gửi; lỗi gửi ⇒ trả lý do, không ném", async () => {
    let called = 0;
    const send = async () => {
      called++;
      return "sent";
    };
    assert.equal(await mod.bizcityComposioSmallWin(7, { connectedAccountId: "ca_1", toolkit: "facebook", ownerUserRef: "", label: "" }, [], { send }), "no_person");
    assert.equal(called, 0);
    assert.equal(await mod.bizcityComposioSmallWin(7, { connectedAccountId: "ca_1", toolkit: "gmail", ownerUserRef: REF, label: "" }, [], { send: async () => { throw new Error("x"); } }), "send_failed");
    assert.equal(await mod.bizcityComposioSmallWin(7, { connectedAccountId: "ca_1", toolkit: "gmail", ownerUserRef: REF, label: "" }, [], { send: async () => "no_owner_account" }), "no_owner_account");
  });
});
