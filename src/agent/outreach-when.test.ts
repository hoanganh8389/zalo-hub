import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSendCommand } from "./outreach-flow.js";
import { findWhen, fold, parseScheduleCommand, splitGroupPattern, strongSchedule } from "./outreach-when.js";

// [2026-10-18 02:45 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 doc 80 ca A/C/D — giờ hẹn và lệnh có giờ đọc bằng mã
const TZ = "Asia/Ho_Chi_Minh";
const NOW = new Date("2026-10-17T19:20:00Z"); // 02:20 ngày 18/10 giờ VN
const OWNER = ["Chu", "Hana"];
const P = (t: string) => parseScheduleCommand(t, { now: NOW, tz: TZ, ownerNames: OWNER, parseSendCommand });

describe("PHASE-0.120 when — fold / strong / findWhen", () => {
  it("W1 fold keeps the length (positions map back to the original)", () => {
    const s = "Nửa tiếng nữa nhắc anh Chu đi đón con";
    assert.equal(fold(s).length, s.normalize("NFC").length);
    assert.equal(fold(s), "nua tieng nua nhac anh chu di don con");
  });

  it("W2 strong schedule signals; a time INSIDE the content is not one", () => {
    for (const t of ["Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo", "nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con", "Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo", "2 tiếng nữa nhắn chị Lan là họp", "nhắc anh lúc 5h chiều đi đón con", "hẹn giờ 8h sáng mai gửi nhóm Kinh doanh: họp giao ban", "gửi nhóm Kinh doanh lúc 20h: họp giao ban", "8h sáng mai nhắn chị Lan là họp"]) assert.equal(strongSchedule(t), true, t);
    for (const t of ["nhắn cho chị Tranghana Nutritionist là mai 20h tối hop", "nhắn chị Lan là 20h tối nay họp", "gửi tài liệu này cho chị Trang", "họp 30 phút"]) assert.equal(strongSchedule(t), false, t);
  });

  it("W3 relative times", () => {
    assert.deepEqual(findWhen("30 phút nữa nhắn chị Lan", NOW, TZ)?.when, { in_minutes: 30 });
    assert.deepEqual(findWhen("nửa tiếng nữa nhắc anh", NOW, TZ)?.when, { in_minutes: 30 });
    assert.deepEqual(findWhen("2 tiếng nữa nhắc anh", NOW, TZ)?.when, { in_minutes: 120 });
    assert.deepEqual(findWhen("1 tiếng rưỡi nữa nhắc anh", NOW, TZ)?.when, { in_minutes: 90 });
    assert.deepEqual(findWhen("sau 15 phút gửi nhóm", NOW, TZ)?.when, { in_minutes: 15 });
  });

  it("W4 clock times: tonight / afternoon / tomorrow morning, in the bot's zone", () => {
    assert.deepEqual(findWhen("tạo lịch 20h thông báo … tối nay có buổi đào tạo", NOW, TZ)?.when, { date: "2026-10-18", time: "20:00" });
    assert.deepEqual(findWhen("nhắc anh lúc 5h chiều đi đón con", NOW, TZ)?.when, { date: "2026-10-18", time: "17:00" });
    assert.deepEqual(findWhen("hẹn giờ 8h30 sáng mai gửi nhóm", NOW, TZ)?.when, { date: "2026-10-19", time: "08:30" });
    assert.deepEqual(findWhen("lên lịch 7:15 tối mai", NOW, TZ)?.when, { date: "2026-10-19", time: "19:15" });
    assert.equal(findWhen("không có giờ nào", NOW, TZ), undefined);
    assert.equal(findWhen("lúc 25h", NOW, TZ), undefined);
  });
});

describe("PHASE-0.120 when — group pattern split", () => {
  it("G1 the group name stops at the first content word", () => {
    assert.deepEqual(splitGroupPattern("thông báo các nhóm Lớp học tối nay có buổi đào tạo"), { pattern: "Lớp học", body: "tối nay có buổi đào tạo" });
    assert.deepEqual(splitGroupPattern("gửi tất cả các nhóm Lớp Dinh dưỡng: mai nghỉ học"), { pattern: "Lớp Dinh dưỡng", body: "mai nghỉ học" });
    assert.deepEqual(splitGroupPattern("nhắn các nhóm Kinh doanh là họp giao ban"), { pattern: "Kinh doanh", body: "họp giao ban" });
    assert.equal(splitGroupPattern("nhắn chị Lan là họp"), undefined);
    assert.equal(splitGroupPattern("thông báo các nhóm Lớp học"), undefined);
  });
});

describe("PHASE-0.120 when — the owner's 3 timed cases, read by code", () => {
  it("A group + 30 minutes: recipient 'nhóm Kinh doanh', body keeps 'nhắc chị Trang nộp báo cáo', in 30 minutes", () => {
    const v = P("Gửi nhóm Kinh doanh, lên lịch 30 phút nữa nhắc chị Trang nộp báo cáo");
    assert.equal(v?.kind, "ok");
    const i = (v as { intent: { action: string; recipients: { query: string; kind?: string | null }[]; body: string; when?: unknown } }).intent;
    assert.equal(i.action, "send");
    assert.deepEqual(i.recipients, [{ query: "nhóm Kinh doanh", kind: "group" }]);
    assert.equal(i.body, "Nhắc chị Trang nộp báo cáo");
    assert.deepEqual(i.when, { in_minutes: 30 });
  });

  it("C all groups 'Lớp học' at 20:00 today, body 'tối nay có buổi đào tạo'", () => {
    const v = P("Tạo lịch 20h thông báo các nhóm Lớp học tối nay có buổi đào tạo");
    assert.equal(v?.kind, "ok");
    const i = (v as { intent: { recipients: unknown; body: string; when?: unknown } }).intent;
    assert.deepEqual(i.recipients, [{ query: "Lớp học", kind: "group_pattern" }]);
    assert.equal(i.body, "tối nay có buổi đào tạo");
    assert.deepEqual(i.when, { date: "2026-10-18", time: "20:00" });
  });

  it("D reminder for the owner himself (by name or by 'anh')", () => {
    for (const t of ["nửa tiếng nữa nhắn tin nhắc anh Chu đi đón con", "nửa tiếng nữa nhắc anh đi đón con", "nhắc anh lúc 5h chiều đi đón con"]) {
      const v = P(t);
      assert.equal(v?.kind, "ok", t);
      const i = (v as { intent: { action: string; body: string } }).intent;
      assert.equal(i.action, "schedule_self", t);
      assert.equal(i.body, "đi đón con", t);
    }
  });

  it("D2 reminding SOMEONE ELSE at a time ⇒ a scheduled send to that person", () => {
    const v = P("30 phút nữa nhắc chị Thu Trang nộp báo cáo");
    const i = (v as { intent: { action: string; recipients: { query: string }[]; body: string } }).intent;
    assert.equal(i.action, "send");
    assert.deepEqual(i.recipients.map((r) => r.query), ["chị Thu Trang"]);
    assert.equal(i.body, "nhắc chị Thu Trang nộp báo cáo");
  });

  it("E past time ⇒ ask; nothing readable ⇒ undefined (model gets the turn)", () => {
    assert.deepEqual(P("lên lịch 1h sáng nay nhắn chị Lan là họp"), { kind: "ask", why: "past" });
    assert.equal(P("lên lịch gì đó cho tuần sau"), undefined);
    assert.equal(P("30 phút nữa thì sao"), undefined);
  });
});

describe("PHASE-0.120 when — day words glued to the clock", () => {
  it("W5 'sáng mai 8h' / '8h sáng mai' are cut with the clock; a far 'tối nay' stays in the content", () => {
    const a = P("hẹn giờ sáng mai 8h nhắn chị Lan là họp giao ban");
    assert.deepEqual((a as { intent: { when?: unknown; body: string } }).intent.when, { date: "2026-10-19", time: "08:00" });
    assert.equal((a as { intent: { body: string } }).intent.body, "Họp giao ban");
    const b = P("lên lịch 8h sáng mai nhắn chị Lan là họp giao ban");
    assert.deepEqual((b as { intent: { recipients: { query: string }[] } }).intent.recipients.map((r) => r.query), ["chị Lan"]);
  });
});
