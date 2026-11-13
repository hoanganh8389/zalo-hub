import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { bootWpTest, hdr, type WpTestContext } from "../wp-surface/wp-test-harness.js";

/**
 * PHASE-0.114 S114-R1..R5 — the daily Fanpage report to the owner's Zalo: default 20:00, the owner changes the hour or cancels it (REST + chat tool),
 * one block per page, once per bot-time day, never outside the window, never money.
 */
// [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R5

const KEY = 6651;
const OTHER = 6652;
const PAGE_A = "309638961896174";
const PAGE_B = "309638961899999";
const TZ = "Asia/Ho_Chi_Minh";
let ctx: WpTestContext;
let R: typeof import("./composio-report.js");

const call = async (key: number, method: string, path: string, body?: unknown) => {
  const res = await ctx.app.request(`/wp/composio${path}`, { method, headers: hdr(key), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
};
const reportOf = async (key = KEY) => (await call(key, "GET", "/report")).json.report as { enabled: boolean; hour: number; custom: boolean; default_hour: number; last_day: string; cell_on: boolean };

let sent: { tenantId: number; text: string; key: string }[] = [];
let sendResult: "sent" | string = "sent";
const deps = () => ({ tz: TZ, send: async (tenantId: number, text: string, key: string) => (sent.push({ tenantId, text, key }), sendResult) });
// 2026-10-16 20:05 in Ho Chi Minh (UTC+7)
const at = (hhmm: string, day = "2026-10-16") => new Date(`${day}T${hhmm}:00+07:00`);

before(async () => {
  ctx = await bootWpTest({ COMPOSIO_API_KEY: "test-composio-key" });
  R = await import("./composio-report.js");
  const ST = await import("./composio-store.js");
  await ST.bizcityPutComposioPage({ pageId: PAGE_A, tenantId: KEY, connectedAccountId: "ca_rep1", pageName: "BizCoach" });
  await ST.bizcityPutComposioPage({ pageId: PAGE_B, tenantId: KEY, connectedAccountId: "ca_rep1", pageName: "Cửa hàng B" });
  await ST.bizcitySetComposioPageMode(KEY, PAGE_A, "auto");
  const { bizcityRecordTrace } = await import("../channel-hook/channel-trace-store.js");
  const base = at("18:00").getTime();
  const t = (psid: string, result: string, msgs: number) => bizcityRecordTrace(KEY, { platform: "messenger", channelRef: PAGE_A, psid, msgs, gatherMs: 10, turnMs: 10, sendMs: 10, totalMs: 30, result }, base);
  await t("1111111111", "replied", 2);
  await t("1111111111", "replied", 1);
  await t("2222222222", "replied", 3);
  await t("3333333333", "handoff:no_site_tools", 1);
  await t("4444444444", "failed", 1);
  await bizcityRecordTrace(KEY, { platform: "messenger", channelRef: PAGE_A, psid: "9999999999", msgs: 1, gatherMs: 1, turnMs: 1, sendMs: 1, totalMs: 3, result: "replied" }, at("08:00", "2026-10-14").getTime()); // outside the window
  const { getDb } = await import("../db/index.js");
  const ins = (id: string, kind: string, status: string, when: string) =>
    getDb().run(
      "INSERT INTO composio_actions (id, tenant_id, kind, tool_slug, connected_account_id, page_id, target_ref, args_json, args_hash, status, requested_by, result_ref, created_at, decided_at) VALUES (?, ?, ?, 'X', 'ca_rep1', ?, '', '{}', 'h', ?, 'cell:auto', '', ?, ?)",
      [id, KEY, kind, PAGE_A, status, when, when],
    );
  const iso = at("19:00").toISOString();
  await ins("act_r1", "facebook.reply_comment", "sent", iso);
  await ins("act_r2", "facebook.reply_comment", "sent", iso);
  await ins("act_r3", "facebook.send_message", "failed", iso);
  await ins("act_r4", "facebook.reply_comment", "pending", iso);
});
after(async () => ctx.close());
beforeEach(() => {
  sent = [];
  sendResult = "sent";
  R.bizcityResetReportRetry();
});

describe("PHASE-0.114 daily Fanpage report", () => {
  it("R1 default = on at 20:00; the owner changes the hour, cancels, restores — a bad hour is refused and another tenant is untouched", async () => {
    assert.deepEqual(await reportOf(), { enabled: true, hour: 20, custom: false, default_hour: 20, last_day: "", cell_on: true });
    assert.equal(((await call(KEY, "PUT", "/report", { hour: 21 })).json.report as { hour: number }).hour, 21);
    assert.equal((await reportOf()).custom, true);
    assert.equal(((await call(KEY, "PUT", "/report", { enabled: false })).json.report as { enabled: boolean; hour: number }).enabled, false);
    assert.equal((await reportOf()).hour, 21, "cancelling keeps the chosen hour");
    assert.equal((await call(KEY, "PUT", "/report", { hour: 25 })).status, 400);
    assert.equal((await call(KEY, "PUT", "/report", {})).status, 400);
    assert.equal((await reportOf(OTHER)).hour, 20, "another tenant is untouched");
    const back = (await call(KEY, "PUT", "/report", { enabled: true, hour: null })).json.report as { enabled: boolean; hour: number };
    assert.deepEqual([back.enabled, back.hour], [true, 20]);
    assert.equal(((await call(KEY, "GET", "/status")).json.report as { hour: number }).hour, 20, "the status view carries it for the setup screen");
  });

  it("R2 the text: one block per page, the right numbers, only the last 24 hours, no money and no token amount", async () => {
    const rep = await R.bizcityComposeReport(KEY, at("20:05"), 20, TZ);
    assert.ok(rep);
    const text = rep.text;
    assert.equal(rep.pages, 2);
    assert.match(text, /Fanpage "BizCoach" \(tự trả lời\)/);
    assert.match(text, /Fanpage "Cửa hàng B" \(chưa bật trả lời\)/);
    assert.match(text, /Khách nhắn: 4 người, 8 tin/, "4 customers (the old trace is outside the window), 2+1+3+1+1 messages");
    assert.match(text, /bot đã trả lời 3 lượt/);
    assert.match(text, /Cần người xem: 1 lượt \(lý do hay gặp: no_site_tools\)/);
    assert.match(text, /Lỗi chưa trả lời được: 1 lượt/);
    assert.match(text, /Bình luận đã trả lời: 2/);
    assert.match(text, /Facebook từ chối gửi: 1/);
    assert.match(text, /Nháp đang chờ duyệt: 1/);
    assert.match(text, /Không có khách nhắn mới\./, "the quiet page says so instead of printing zeros");
    assert.match(text, /hôm nay: \d+\/3000/);
    assert.match(text, /đổi giờ báo cáo Fanpage 21h/);
    assert.doesNotMatch(text, /₫|đồng|token|USD/i, "activity, not cost");
    assert.match(text, /20:05 16\/10/);
  });

  it("R3 the tick: nothing before the hour, ONE report at the hour, none again that day, one the next day", async () => {
    assert.deepEqual(await R.bizcityReportTick(at("19:59"), deps()), { sent: 0, failed: 0 });
    assert.deepEqual(await R.bizcityReportTick(at("20:05"), deps()), { sent: 1, failed: 0 });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].tenantId, KEY);
    assert.equal(sent[0].key, "cr:2026-10-16");
    assert.deepEqual(await R.bizcityReportTick(at("20:30"), deps()), { sent: 0, failed: 0 }, "already reported today");
    assert.equal((await reportOf()).last_day, "2026-10-16");
    assert.equal((await R.bizcityReportTick(at("20:01", "2026-10-17"), deps())).sent, 1, "the next day it goes again");
    assert.equal(sent[1].key, "cr:2026-10-17");
  });

  it("R4 cancelled = nothing; a new hour is obeyed; a report later than 3 hours after the hour is dropped", async () => {
    await call(KEY, "PUT", "/report", { enabled: false });
    assert.equal((await R.bizcityReportTick(at("20:05", "2026-10-18"), deps())).sent, 0);
    await call(KEY, "PUT", "/report", { enabled: true, hour: 22 });
    assert.equal((await R.bizcityReportTick(at("20:05", "2026-10-18"), deps())).sent, 0, "20:05 is before the owner's 22h");
    assert.equal((await R.bizcityReportTick(at("01:30", "2026-10-19"), deps())).sent, 0, "3.5 hours after 22h on a new day is simply before that day's hour");
    assert.equal((await R.bizcityReportTick(at("23:30", "2026-10-18"), deps())).sent, 1);
    await call(KEY, "PUT", "/report", { hour: 9 });
    assert.equal((await R.bizcityReportTick(at("12:30", "2026-10-20"), deps())).sent, 0, "12:30 is more than 3 hours after 9h");
    await call(KEY, "PUT", "/report", { hour: null });
  });

  it("R5 a failed delivery is retried after 5 minutes, not every beat, and is marked done only when it really went", async () => {
    sendResult = "account_offline";
    assert.deepEqual(await R.bizcityReportTick(at("20:05", "2026-10-21"), deps()), { sent: 0, failed: 1 });
    assert.deepEqual(await R.bizcityReportTick(at("20:07", "2026-10-21"), deps()), { sent: 0, failed: 0 }, "too soon to try again");
    assert.notEqual((await reportOf()).last_day, "2026-10-21");
    sendResult = "sent";
    assert.deepEqual(await R.bizcityReportTick(at("20:11", "2026-10-21"), deps()), { sent: 1, failed: 0 });
    assert.equal((await reportOf()).last_day, "2026-10-21");
  });

  it("R6 'send now' sends the same report without touching the daily mark; a tenant with no page is refused", async () => {
    const before = (await reportOf()).last_day;
    const r = await R.bizcityReportNow(KEY, at("20:40", "2026-10-22"), deps());
    assert.deepEqual(r, { sent: true, reason: "" });
    assert.equal(sent[0].key, `cr-now:${Math.floor(at("20:40", "2026-10-22").getTime() / 60_000)}`);
    assert.equal((await reportOf()).last_day, before);
    assert.deepEqual(await R.bizcityReportNow(OTHER, at("20:40", "2026-10-22"), deps()), { sent: false, reason: "no_pages" });
    assert.equal((await call(OTHER, "POST", "/report/send")).status, 409);
  });

  it("R7 the chat tool: the owner shows / changes the hour / cancels / restores; a customer or an unknown tenant is refused", async () => {
    const { createConnectedAppsReportTool } = await import("../agent/tools/owner-tools/connected-apps-tools.js");
    const run = async (axis: unknown, input: Record<string, unknown>) => {
      const t = createConnectedAppsReportTool({ axis: axis as never });
      const v = await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "t", messages: [] });
      return typeof v === "string" ? v : JSON.stringify(v);
    };
    const owner = { role: "owner", tenantId: KEY, accountId: "a1", userHash: "ownerhash12345" };
    assert.match(await run(owner, { action: "show" }), /BẬT: gửi Zalo chủ lúc 20 giờ/);
    assert.match(await run(owner, { action: "set", hour: 21 }), /lúc 21 giờ/);
    assert.equal((await reportOf()).hour, 21);
    assert.match(await run(owner, { action: "set", enabled: false }), /TẮT \(đã hủy\)/);
    assert.match(await run(owner, { action: "set", hour: 8 }), /BẬT: gửi Zalo chủ lúc 8 giờ/, "choosing an hour again after a cancel turns it back on");
    assert.match(await run(owner, { action: "set" }), /Cần hour/);
    assert.match(await run({ ...owner, role: "customer" }, { action: "show" }), /Chỉ chủ tài khoản/);
    assert.match(await run({ ...owner, tenantId: 0 }, { action: "show" }), /Chỉ chủ tài khoản/);
    await call(KEY, "PUT", "/report", { enabled: true, hour: null });
  });
});
