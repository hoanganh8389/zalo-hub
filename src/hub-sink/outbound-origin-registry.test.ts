import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  beginOwnSend,
  ownSendInFlight,
  recordOutboundOrigin,
  resetOutboundOriginRegistry,
  takeOutboundOrigin,
  whenOwnSendsSettle,
} from "./outbound-origin-registry.js";

/**
 * Sổ nguồn gốc tin do CHÍNH nick bot gửi (parity `mapping.direction=out` của
 * zca): lấy MỘT LẦN (take-once) - echo thứ hai cùng msgId không được gán lại,
 * TTL 5 phút - echo tới muộn coi như không có (⇒ `native_zalo`).
 * Module thuần, chỉ dùng `Date.now` - thay đồng hồ giả, không ngủ thật.
 */

const realNow = Date.now;
let now = 1_700_000_000_000;

before(() => {
  Date.now = () => now;
  resetOutboundOriginRegistry();
});
after(() => {
  Date.now = realNow;
  resetOutboundOriginRegistry();
});

describe("outbound-origin-registry", () => {
  it("take-once: lấy được đúng một lần, lần hai undefined; khoá theo (account, msgId)", () => {
    recordOutboundOrigin("acc1", "m1", "crm");
    recordOutboundOrigin("acc1", "m2", "bot");
    assert.equal(takeOutboundOrigin("acc2", "m1"), undefined, "account khác không thấy");
    assert.equal(takeOutboundOrigin("acc1", "m1"), "crm");
    assert.equal(takeOutboundOrigin("acc1", "m1"), undefined, "đã lấy rồi");
    assert.equal(takeOutboundOrigin("acc1", "m2"), "bot");
    assert.equal(takeOutboundOrigin("acc1", "m3"), undefined, "chưa ghi ⇒ native_zalo");
  });

  it("msgId rỗng không ghi; ghi lại cùng khoá thì nguồn mới thắng", () => {
    recordOutboundOrigin("acc1", "", "crm");
    assert.equal(takeOutboundOrigin("acc1", ""), undefined);
    recordOutboundOrigin("acc1", "m9", "crm");
    recordOutboundOrigin("acc1", "m9", "bot");
    assert.equal(takeOutboundOrigin("acc1", "m9"), "bot");
  });

  it("TTL 5 phút: trong hạn lấy được, quá hạn ⇒ undefined và bị xoá", () => {
    recordOutboundOrigin("acc1", "late", "crm");
    recordOutboundOrigin("acc1", "ok", "crm");
    now += 5 * 60_000; // đúng mốc TTL vẫn còn (<=)
    assert.equal(takeOutboundOrigin("acc1", "ok"), "crm");
    now += 1;
    assert.equal(takeOutboundOrigin("acc1", "late"), undefined);
    assert.equal(takeOutboundOrigin("acc1", "late"), undefined);
  });

  it("dọn dẹp khi quá 5000 mục: mục hết hạn bị bỏ, mục còn hạn giữ", () => {
    resetOutboundOriginRegistry();
    for (let i = 0; i < 5000; i++) recordOutboundOrigin("bulk", `old-${i}`, "bot");
    now += 6 * 60_000;
    recordOutboundOrigin("bulk", "fresh", "crm");
    recordOutboundOrigin("bulk", "trigger", "crm"); // vượt 5000 ⇒ donDep()
    assert.equal(takeOutboundOrigin("bulk", "old-1"), undefined);
    assert.equal(takeOutboundOrigin("bulk", "fresh"), "crm");
    assert.equal(takeOutboundOrigin("bulk", "trigger"), "crm");
  });
});

// [2026-09-28 Claude Opus 5.5] PHASE-0.81 P0-6 - echo tới trước khi bot ghi xong msgId (canary 2026-09-28).
describe("outbound-origin-registry: bot đang gửi trên thread", () => {
  it("echo đến sớm: đợi lần gửi xong, lúc đó msgId đã là `bot` ⇒ không forward native_zalo", async () => {
    resetOutboundOriginRegistry();
    const xong = beginOwnSend("acc1", "t1");
    assert.equal(ownSendInFlight("acc1", "t1"), true);
    assert.equal(ownSendInFlight("acc1", "t2"), false, "thread khác không bị giữ");
    assert.equal(ownSendInFlight("acc2", "t1"), false, "account khác không bị giữ");
    // echo về khi response sendMessage chưa về: chưa có nguồn
    assert.equal(takeOutboundOrigin("acc1", "m-early"), undefined);
    let quyet: string | undefined = "chưa";
    const cho = whenOwnSendsSettle("acc1", "t1", 5_000).then(() => {
      quyet = takeOutboundOrigin("acc1", "m-early");
    });
    await Promise.resolve();
    assert.equal(quyet, "chưa", "chưa quyết khi bot còn gửi");
    recordOutboundOrigin("acc1", "m-early", "bot"); // deliverChatReply ghi sau khi gửi xong
    xong();
    await cho;
    assert.equal(quyet, "bot");
    assert.equal(ownSendInFlight("acc1", "t1"), false);
  });

  it("hai lần gửi chồng nhau trên cùng thread: chỉ xong khi cả hai xong; gọi kết thúc hai lần không làm âm", async () => {
    resetOutboundOriginRegistry();
    const a = beginOwnSend("acc1", "t1");
    const b = beginOwnSend("acc1", "t1");
    let xongHet = false;
    const cho = whenOwnSendsSettle("acc1", "t1", 5_000).then(() => {
      xongHet = true;
    });
    a();
    a();
    await Promise.resolve();
    assert.equal(xongHet, false, "b vẫn đang gửi");
    assert.equal(ownSendInFlight("acc1", "t1"), true);
    b();
    await cho;
    assert.equal(xongHet, true);
    const c = beginOwnSend("acc1", "t1");
    assert.equal(ownSendInFlight("acc1", "t1"), true, "lần gửi mới sau đó đếm lại từ đầu");
    c();
  });

  it("không có lần gửi nào ⇒ xong ngay; gửi treo ⇒ hết hạn thì trả về (đường cũ native_zalo)", async () => {
    resetOutboundOriginRegistry();
    await whenOwnSendsSettle("acc1", "none", 5_000);
    const treo = beginOwnSend("acc1", "t9");
    const t0 = realNow();
    await whenOwnSendsSettle("acc1", "t9", 20);
    assert.ok(realNow() - t0 < 2_000, "không đợi quá hạn");
    assert.equal(takeOutboundOrigin("acc1", "m-late"), undefined);
    treo();
  });
});
