/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-15 05:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B5 — luật đếm `cap20_customer_only@1` của gói activity-day@1 (thuần, không DB)
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { activityDayHash, assertNoMoneyKeys, buildActivityDay, CUSTOMER_DAILY_CAP, streakEndingAt, taskLabelOf, type ActivityLedgerRow } from "./activity-day.js";

const base = { entry_kind: "activity", platform: "zalo_personal", channel_ref: "zp:a1", thread_id: "t1", turn_id: "1", actor_role: "customer", contact_ref: "c1", tool: null, is_error: 0, thread_kind: "direct", event_kind: "message", activity_class: null, activity_code: "reply_delivered" } as ActivityLedgerRow;
const deliver = (o: Partial<ActivityLedgerRow> = {}): ActivityLedgerRow => ({ ...base, ...o });
const tool = (o: Partial<ActivityLedgerRow> = {}): ActivityLedgerRow => ({ ...base, entry_kind: "tool", activity_code: null, activity_class: "task", tool: "schedule_task", ...o });

const day = (rows: ActivityLedgerRow[], extra: Partial<Parameters<typeof buildActivityDay>[0]> = {}) =>
  buildActivityDay({ day: "2026-10-14", rows, priorContacts: new Set(), gauges: { groups_joined: 0, connections_active: 0 }, streakDays: 0, ledgerToSeq: 9, ledgerRowRef: "abcd1234", measured: true, ...extra });

describe("activity-day: luật đếm", () => {
  it("khách + lượt: đếm turn khác nhau, cùng turn chỉ một lần", () => {
    const d = day([deliver({ turn_id: "1" }), deliver({ turn_id: "1" }), deliver({ turn_id: "2" }), deliver({ contact_ref: "c2", turn_id: "3" })]);
    assert.equal(d.events.customers, 2);
    assert.equal(d.events.replies, 3);
  });

  it("T112-C6: trần 20 lượt / khách / ngày (chống cày)", () => {
    const rows = Array.from({ length: 45 }, (_, i) => deliver({ turn_id: String(i + 1) }));
    const d = day(rows);
    assert.equal(CUSTOMER_DAILY_CAP, 20);
    assert.equal(d.events.replies, 20);
    assert.equal(d.events.customers, 1);
  });

  it("chỉ KHÁCH: chủ số / nhân viên / system không cộng khách hay lượt", () => {
    const d = day([deliver({ actor_role: "owner", contact_ref: null }), deliver({ actor_role: "staff" }), deliver({ actor_role: "system" })]);
    assert.equal(d.events.customers, 0);
    assert.equal(d.events.replies, 0);
  });

  it("khách không có contact_ref hoặc lượt không có turn_id thì không đếm được ⇒ bỏ (không bịa)", () => {
    const d = day([deliver({ contact_ref: null }), deliver({ turn_id: null })]);
    assert.equal(d.events.customers, 0);
  });

  it("khách mới = chưa có lượt đã giao nào trước ngày", () => {
    const d = day([deliver({ contact_ref: "old" }), deliver({ contact_ref: "new1", turn_id: "2" }), deliver({ contact_ref: "new2", turn_id: "3" })], { priorContacts: new Set(["old"]) });
    assert.equal(d.events.customers, 3);
    assert.equal(d.events.customers_new, 2);
  });

  it("nhóm hoạt động: thread group khác nhau, 1-1 không tính", () => {
    const d = day([
      deliver({ thread_kind: "group", thread_id: "g1" }),
      deliver({ thread_kind: "group", thread_id: "g1", turn_id: "2" }),
      deliver({ thread_kind: "group", thread_id: "g2", contact_ref: "c2", turn_id: "3" }),
      deliver({ thread_kind: "direct", thread_id: "u1", contact_ref: "c3", turn_id: "4" }),
    ]);
    assert.equal(d.events.groups_active, 2);
  });

  it("lỗi gửi: reply_failed của khách đếm theo lượt, không cộng khách / lượt", () => {
    const d = day([deliver({ activity_code: "reply_failed", turn_id: "9" }), deliver({ activity_code: "reply_failed", turn_id: "9" })]);
    assert.equal(d.events.replies_failed, 1);
    assert.equal(d.events.customers, 0);
    assert.equal(d.events.replies, 0);
  });

  it("việc: tool task thành công, mỗi (turn, tool) một lần, MỌI vai; lỗi và none không đếm; có nhãn", () => {
    const d = day([
      tool({ turn_id: "1", tool: "schedule_task" }),
      tool({ turn_id: "1", tool: "schedule_task" }),
      tool({ turn_id: "2", tool: "create_image", actor_role: "owner" }),
      tool({ turn_id: "3", tool: "create_image", is_error: 1 }),
      tool({ turn_id: "4", tool: "web_search", activity_class: "none" }),
      tool({ turn_id: "5", tool: "mcp_lạ" }),
    ]);
    assert.equal(d.events.tasks, 3);
    assert.deepEqual(d.events.tasks_by_label, { "nhắc việc": 1, "việc khác": 1, ảnh: 1 });
    assert.equal(taskLabelOf("create_image"), "ảnh");
  });

  it("by_channel: tách theo kênh, nhãn từ meter-registry, tổng khớp; bình luận đếm riêng", () => {
    const d = day([
      deliver({ turn_id: "1" }),
      deliver({ turn_id: "2" }),
      deliver({ platform: "messenger", channel_ref: "p1", contact_ref: "m1", turn_id: "3" }),
      deliver({ platform: "fb", channel_ref: "p1", contact_ref: "f1", turn_id: "4", event_kind: "comment", thread_kind: "comment" }),
    ]);
    const by = Object.fromEntries(d.events.by_channel.map((c) => [`${c.platform}:${c.channel_ref}`, c]));
    assert.equal(by["zalo_personal:zp:a1"]!.label, "Zalo");
    assert.equal(by["zalo_personal:zp:a1"]!.replies, 2);
    assert.equal(by["messenger:p1"]!.label, "Messenger");
    assert.equal(by["fb:p1"]!.comments, 1);
    assert.equal(d.events.by_channel.reduce((n, c) => n + c.replies, 0), d.events.replies, "tổng theo kênh = tổng lượt");
    assert.equal(d.events.by_channel.reduce((n, c) => n + c.customers, 0), d.events.customers);
  });

  it("ngày chưa đo: gói vẫn hợp lệ nhưng measured=false (site không in 0)", () => {
    const d = day([], { measured: false });
    assert.equal(d.measured, false);
    assert.equal(d.events.customers, 0);
  });
});

describe("activity-day: chuỗi ngày", () => {
  const set = (...d: string[]) => new Set(d);
  it("liền mạch tính cả ngày đang xét; đứt thì dừng", () => {
    assert.equal(streakEndingAt(set("2026-10-12", "2026-10-13", "2026-10-14"), "2026-10-14"), 3);
    assert.equal(streakEndingAt(set("2026-10-10", "2026-10-13", "2026-10-14"), "2026-10-14"), 2);
    assert.equal(streakEndingAt(set(), "2026-10-14"), 0);
  });
  it("hôm nay chưa có lượt không cắt chuỗi của hôm qua", () => {
    assert.equal(streakEndingAt(set("2026-10-13", "2026-10-12"), "2026-10-14", "2026-10-14"), 2);
    assert.equal(streakEndingAt(set("2026-10-13", "2026-10-12"), "2026-10-14", "2026-10-15"), 0, "ngày đã qua mà không có lượt = chuỗi bằng 0");
  });
});

describe("activity-day: không tiền, không token, không danh tính thô (R-ACTIVITY-2)", () => {
  it("gói hợp lệ qua assertNoMoneyKeys", () => {
    const d = day([deliver(), tool()]);
    assert.doesNotThrow(() => assertNoMoneyKeys(d));
  });
  it("ca âm: thêm bất kỳ khoá cấm nào ở bất kỳ độ sâu nào ⇒ ném", () => {
    const d = day([deliver()]);
    for (const k of ["billed_tokens", "cost_usd", "revenue_vnd", "price", "contact_ref", "phone", "message", "token", "markup_pct"]) {
      assert.throws(() => assertNoMoneyKeys({ ...d, events: { ...d.events, [k]: 1 } }), /khoá bị cấm/, k);
      assert.throws(() => assertNoMoneyKeys({ ...d, [k]: 1 }), /khoá bị cấm/, `gốc ${k}`);
    }
    assert.throws(() => assertNoMoneyKeys({ ...d, events: { ...d.events, by_channel: [{ ...d.events.by_channel[0], billed_usd: 1 }] } }));
  });
});

describe("activity-day: băm", () => {
  it("không đổi số ⇒ cùng băm (kể cả khi seq sổ tăng); đổi số ⇒ đổi băm", () => {
    const a = day([deliver()], { ledgerToSeq: 9 });
    const b = day([deliver()], { ledgerToSeq: 50, ledgerRowRef: "ffff0000" });
    const c = day([deliver(), deliver({ contact_ref: "c2", turn_id: "2" })]);
    assert.equal(activityDayHash(a), activityDayHash(b));
    assert.notEqual(activityDayHash(a), activityDayHash(c));
  });
});
