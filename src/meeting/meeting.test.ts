// [2026-10-18 02:15 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M2…M5 (doc 80 §3, Q121-27/28) — cuộc họp: gom → nháp → lưu ở tin sau ⇒ sổ + nhắc
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../agent/turn-axis.js";
import type { HubMcpResult } from "../brain-core/mcp/hub-mcp-client.js";

let dataDir: string;
let store: typeof import("./meeting-store.js");
let gather: typeof import("./meeting-gather.js");
let toolMod: typeof import("../agent/tools/owner-tools/meeting-tool.js");
let capture: typeof import("../agent/owner-capture.js");
let jobs: typeof import("../scheduler/scheduled-job-store.js");

before(async () => {
  dataDir = setupTestEnv({ BOT_TIMEZONE: "Asia/Ho_Chi_Minh" });
  store = await import("./meeting-store.js");
  gather = await import("./meeting-gather.js");
  toolMod = await import("../agent/tools/owner-tools/meeting-tool.js");
  capture = await import("../agent/owner-capture.js");
  jobs = await import("../scheduler/scheduled-job-store.js");
});
after(async () => {
  await (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const ACC = "acc-mtg";
const msg = (p: Partial<ParsedMessage> & { msgId: string }, thread = "th1"): ParsedMessage =>
  ({ accountId: ACC, threadId: thread, threadType: 0, isGroup: false, senderId: "u1", senderName: "Chủ", text: "", images: [], cliMsgId: "", isSelf: false, mentionsMe: false, rawData: {}, ...p }) as ParsedMessage;

function axisOf(role: "owner" | "staff" | "customer", anchor: string, listed = true): TurnAxis {
  return {
    surface: "zalo_personal", role, modes: ["notebook"], blocks: [], userHash: "h".repeat(64), traceId: "t1", tenantId: 7, accountId: ACC,
    capture: { files: true, remember: true }, anchorMsgId: anchor, packsRead: [], captured: 0, rememberCalls: 0,
    siteTools: listed ? ([{ name: "journal.record" }, { name: "journal.find" }] as unknown as TurnAxis["siteTools"]) : [],
  } as TurnAxis;
}
const ok = (data: Record<string, unknown>): HubMcpResult => ({ ok: true, result: { structuredContent: { success: true, data } } }) as unknown as HubMcpResult;
const text = (o: unknown) => (typeof o === "string" ? o : JSON.stringify(o));

describe("PHASE-0.121 S121-M3 meeting store (pure)", () => {
  it("tag: hop-YYYYMMDD-<slug>-<hex>, a-z0-9- only, ≤ 40 (journal.find tag limit)", () => {
    const tag = store.meetingTag("Họp giao ban tuần 42 — Đội bán hàng miền Bắc", new Date("2026-10-17T20:00:00Z"), "Asia/Ho_Chi_Minh", "abcdef12");
    assert.equal(tag, "hop-20261018-hop-giao-ban-tua-abcd", "date in the bot's zone (20:00Z = 03:00 next day), topic ≤ 16");
    assert.match(tag, /^hop-\d{8}-[a-z0-9-]+-[0-9a-f]{4}$/);
    assert.ok(tag.length <= 40);
    assert.equal(store.meetingSlug(""), "chung");
    assert.equal(store.meetingSlug("Đường dây nóng"), "duong-day-nong");
  });

  it("items of a batch: notes, voice transcript, saved photos, files; never the bot, stickers or control phrases", () => {
    const now = new Date("2026-10-18T03:00:00Z");
    const items = store.meetingItemsOf(
      [
        msg({ msgId: "a", text: "Doanh số tuần này 1,2 tỷ" }),
        msg({ msgId: "b", text: "kết thúc họp" }),
        msg({ msgId: "c", text: "Anh Nam phụ trách kho", voiceUrl: "https://x/v.aac" }),
        msg({ msgId: "d", images: [{ url: "https://x/1.jpg", localPath: "media/1.jpg" }, { url: "https://x/2.jpg" }], text: "bảng trắng" }),
        msg({ msgId: "e", documentUrl: "https://x/f.pdf", documentFileName: "bao-cao.pdf", text: "[nội dung] Báo cáo Q3" }),
        msg({ msgId: "f", text: "bot nói", isSelf: true }),
        msg({ msgId: "g", text: "sticker", stickerRef: { id: 1, cateId: 1, type: 1 }, images: [{ url: "https://x/s.png", localPath: "media/s.png" }] }),
      ],
      now,
    );
    assert.deepEqual(items.map((x) => [x.t, x.msgId]), [["text", "a"], ["audio", "c"], ["image", "d"], ["text", "d"], ["file", "e"]]);
    assert.equal(items[1]!.text, "Anh Nam phụ trách kho");
    assert.equal(items[2]!.localPath, "media/1.jpg");
    assert.equal(items[4]!.name, "bao-cao.pdf");
  });
});

describe("PHASE-0.121 S121-M3 meeting store (db) + gather", () => {
  it("one open meeting per chat; dedupe; stops gathering after 3 h but can still end; end is atomic", async () => {
    const t0 = new Date("2026-10-18T01:00:00Z");
    const a = await store.startMeeting({ accountId: ACC, threadId: "thA", userHash: "u", topic: "Giao ban", now: t0, timeZone: "Asia/Ho_Chi_Minh" });
    assert.equal(a.existed, false);
    const b = await store.startMeeting({ accountId: ACC, threadId: "thA", userHash: "u", topic: "Khác", now: t0, timeZone: "Asia/Ho_Chi_Minh" });
    assert.equal(b.existed, true);
    assert.equal(b.session.id, a.session.id);
    const items = store.meetingItemsOf([msg({ msgId: "x1", text: "ý 1" }, "thA")], t0);
    assert.equal(await store.addMeetingItems(a.session.id, items, t0), 1);
    assert.equal(await store.addMeetingItems(a.session.id, items, t0), 1, "replayed batch adds nothing");
    const late = new Date(t0.getTime() + 181 * 60_000);
    assert.equal(await store.collectingMeeting(ACC, "thA", late), null);
    assert.equal((await store.endableMeeting(ACC, "thA", late))?.id, a.session.id);
    assert.equal(await store.endMeeting(a.session.id, "m9", late), true);
    assert.equal(await store.endMeeting(a.session.id, "m9", late), false);
    assert.equal((await store.awaitingSaveMeeting(ACC, "thA", late))?.draftAnchor, "m9");
  });

  it("gatherIntoMeeting: no meeting ⇒ '' and no note; open ⇒ tag + one short line for the model", async () => {
    const ax = { accountId: ACC } as { accountId: string; meetingNote?: string };
    assert.equal(await gather.gatherIntoMeeting(ax, "thNone", [msg({ msgId: "n1", text: "hi" }, "thNone")]), "");
    assert.equal(ax.meetingNote, undefined);
    const now = new Date();
    const { session } = await store.startMeeting({ accountId: ACC, threadId: "thG", userHash: "u", topic: "Kho", now, timeZone: "Asia/Ho_Chi_Minh" });
    const tag = await gather.gatherIntoMeeting(ax, "thG", [msg({ msgId: "g1", text: "nhập 200 thùng" }, "thG"), msg({ msgId: "g2", images: [{ url: "u", localPath: "media/g.jpg" }] }, "thG")], now);
    assert.equal(tag, session.tag);
    assert.match(ax.meetingNote ?? "", /cuộc họp "Kho".*1 ghi chú chữ, 1 ảnh/);
    assert.equal((await store.getMeeting(session.id))?.items.length, 2);
  });

  it("a meeting file carries tags only (kind left to the site's hint, never 'verified')", () => {
    assert.deepEqual(capture.meetingCard("hop-20261018-kho-ab12"), { kind: "", title: "", tags: ["hop-20261018-kho-ab12"], fields: {}, confidence: 0 });
  });
});

describe("PHASE-0.121 S121-M2/M4/M5 meeting tool", () => {
  function harness(role: "owner" | "staff" | "customer", anchor: string, thread: string, o: { listed?: boolean; group?: boolean; batch?: ParsedMessage[]; now?: Date } = {}) {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const remembered: unknown[] = [];
    let nextId = 500;
    const t = toolMod.createMeetingTool(
      {
        axis: axisOf(role, anchor, o.listed ?? true),
        isolated: false,
        batch: o.batch ?? [],
        message: msg({ msgId: anchor, isGroup: o.group ?? false }, thread),
        account: { id: ACC, allowlist: [] } as never,
      },
      {
        scopeOf: () => ({ keyId: 7 }) as never,
        callSite: async (_s, name, args) => {
          calls.push({ name, args });
          if (name === "journal.find") return ok({ items: [{ entry_id: 11, kind: "common.photo" }, { entry_id: 12, kind: "common.voice_note" }, { entry_id: 9, kind: "task.minutes" }], total: 3 });
          const entries = (args.entries as unknown[]).map(() => ({ entry_id: nextId++, status: "created" }));
          return ok({ entries });
        },
        ocr: async (p) => (p === "media/board.jpg" ? "Mục tiêu Q4: 5 tỷ" : ""),
        remember: async (_t, input) => (remembered.push(input), "queued"),
        now: () => o.now ?? new Date(),
      },
    );
    const exec = t.execute as (i: unknown) => Promise<unknown>;
    return { run: (i: Record<string, unknown>) => exec({ participants: [], decisions: [], action_items: [], ...i }), calls, remembered };
  }

  it("[2026-10-18 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3: start sets ONE lapse reminder at +3 h in this chat; cancel removes it", async () => {
    const th = "thLapse";
    const t0 = new Date("2026-10-18T02:00:00Z");
    const h = harness("owner", "l1", th, { now: t0 });
    await h.run({ action: "start", topic: "Kho" });
    const before = await jobs.listJobsForThread(ACC, th);
    assert.equal(before.length, 1);
    assert.match(before[0]!.name, /^Kết thúc họp "Kho"\? #[0-9a-f]{8}$/);
    assert.equal(before[0]!.kind, "message");
    assert.equal(before[0]!.nextRunAt, "2026-10-18T05:00:00.000Z");
    assert.match(before[0]!.payload, /đã mở 3 giờ.*"kết thúc họp"/);
    await harness("owner", "l2", th, { now: t0 }).run({ action: "cancel" });
    assert.equal((await jobs.listJobsForThread(ACC, th)).length, 0);
  });

  it("customers and groups never open a meeting", async () => {
    assert.match(text(await harness("customer", "c1", "thC").run({ action: "start", topic: "x" })), /Chỉ chủ tài khoản/);
    assert.match(text(await harness("owner", "c2", "thC", { group: true }).run({ action: "start", topic: "x" })), /chat riêng 1-1/);
  });

  it("start → end gives materials (notes, transcript, photo text) and files one tagged note row; save in the SAME message is refused", async () => {
    const th = "thT";
    const start = harness("owner", "s1", th, { batch: [msg({ msgId: "s1", text: "bắt đầu họp giao ban", voiceUrl: "https://x/v.aac" }, th)] });
    assert.match(text(await start.run({ action: "start", topic: "Giao ban" })), /Đã mở cuộc họp "Giao ban"/);
    const ax = { accountId: ACC } as { accountId: string; meetingNote?: string };
    await gather.gatherIntoMeeting(ax, th, [msg({ msgId: "s2", text: "Chốt nhập hàng thứ 6" }, th), msg({ msgId: "s3", images: [{ url: "u", localPath: "media/board.jpg" }] }, th)]);
    const end = harness("owner", "s4", th);
    const out = (await end.run({ action: "end" })) as { materials: string; meeting: { images_read: number } };
    assert.match(out.materials, /ghi âm\] bắt đầu họp giao ban/, "the start message's recording is material too");
    assert.match(out.materials, /ghi chú\] Chốt nhập hàng thứ 6/);
    assert.match(out.materials, /chữ đọc được\] Mục tiêu Q4: 5 tỷ/);
    assert.equal(out.meeting.images_read, 1);
    const note = end.remembered[0] as { text: string; card: { tags: string[]; kind: string } };
    assert.match(note.text, /Chốt nhập hàng thứ 6/);
    assert.match(note.text, /\[ảnh\] Mục tiêu Q4/);
    assert.equal(note.card.kind, "common.note");
    assert.match(note.card.tags[0]!, /^hop-\d{8}-giao-ban-[0-9a-f]{4}$/);
    const same = harness("owner", "s4", th);
    assert.match(text(await same.run({ action: "save", summary: "Chốt nhập hàng thứ sáu, mục tiêu Q4 5 tỷ." })), /tin sau/);
    assert.equal(same.calls.length, 0);
  });

  it("save at the next message: cover derived_from the tagged materials, one task row per action, reminders 08:00 on future due dates only", async () => {
    const th = "thT";
    const now = new Date("2026-10-18T04:00:00Z");
    const save = harness("owner", "s5", th, { now });
    const out = text(
      await save.run({
        action: "save",
        summary: "Chốt nhập hàng thứ sáu, mục tiêu Q4 5 tỷ.",
        participants: ["Anh Nam", "Chị Lan"],
        decisions: ["Nhập hàng thứ 6"],
        action_items: [
          { task: "Nhập 200 thùng", assignee: "Anh Nam", due_date: "2026-10-23" },
          { task: "Gửi báo cáo", due_date: "2026-10-01" },
          { task: "Gọi nhà cung cấp" },
        ],
      }),
    );
    const [find, cover, tasks] = save.calls;
    assert.equal(find!.name, "journal.find");
    assert.match(String((find!.args.tags as string[])[0]), /^hop-/);
    const c = (cover!.args.entries as Record<string, unknown>[])[0]!;
    assert.equal(c.kind, "task.minutes");
    assert.deepEqual(c.derived_from, [11, 12], "materials only - never an earlier cover");
    assert.match(String(c.idempotency_key), /^job:mtg-[0-9a-f]{16}$/);
    const tk = tasks!.args.entries as Record<string, unknown>[];
    assert.equal(tk.length, 3);
    assert.deepEqual(tk[0]!.derived_from, [500]);
    assert.equal((tk[0]!.card as Record<string, unknown>).assignee, "Anh Nam");
    assert.match(out, /Đã lưu biên bản JE-500/);
    assert.match(out, /JE-501, JE-502, JE-503/);
    assert.match(out, /đặt nhắc 08:00 cho: Nhập 200 thùng - 2026-10-23/);
    assert.match(out, /CHƯA đặt nhắc: Gửi báo cáo/);
    const list = await jobs.listJobsForThread(ACC, th);
    assert.equal(list.length, 1);
    assert.match(list[0]!.name, /Nhập 200 thùng \(JE-501\)$/);
    assert.equal(list[0]!.nextRunAt, "2026-10-23T01:00:00.000Z");
    assert.match(text(await harness("owner", "s6", th, { now }).run({ action: "save", summary: "lần hai lưu lại nữa" })), /Không có biên bản nháp/);
  });

  it("group (path 3): codes from the person's own register only; links become derived_from at save; unknown codes never guessed", async () => {
    const th = "thGrp";
    const docIndex = async () =>
      [
        { row: "doc", code: "TL-7", entry_id: 70, kind: "common.voice_note", title: "Ghi âm NCC gạch", doc_date: "2026-10-17", state: "captured", summary: "Báo giá 1.200đ/viên" },
        { row: "doc", code: "TL-8", entry_id: 80, kind: "common.photo", title: "Ảnh bảng giá", doc_date: "2026-10-17", state: "captured" },
      ] as never;
    const tool = toolMod.createMeetingTool(
      { axis: axisOf("owner", "g1"), isolated: false, batch: [], message: msg({ msgId: "g1" }, th), account: { id: ACC, allowlist: [] } as never },
      { docIndex, callSite: async () => ok({}), now: () => new Date() },
    );
    const exec = tool.execute as (i: unknown) => Promise<unknown>;
    assert.match(text(await exec({ action: "group", topic: "NCC gạch", doc_codes: ["TL-99"], participants: [], decisions: [], action_items: [] })), /Không có mã TL-99/);
    const out = (await exec({ action: "group", topic: "NCC gạch", doc_codes: ["tl 7", "TL-8", "TL-99"], participants: [], decisions: [], action_items: [] })) as { materials: string; meeting: { linked: string[]; not_in_register: string[] } };
    assert.deepEqual(out.meeting.linked, ["TL-7", "TL-8"]);
    assert.deepEqual(out.meeting.not_in_register, ["TL-99"]);
    assert.ok(out.materials.includes("[tài liệu TL-7 Ghi âm NCC gạch] Báo giá 1.200đ/viên"), out.materials);
    assert.ok(out.materials.includes("[tài liệu TL-8 Ảnh bảng giá] (chưa có tóm tắt"), out.materials);
    const save = harness("owner", "g2", th);
    await save.run({ action: "save", summary: "Chốt mua gạch NCC giá 1.200đ." });
    const cover = (save.calls.find((c) => c.name === "journal.record")!.args.entries as Record<string, unknown>[])[0]!;
    assert.deepEqual(cover.derived_from, [11, 12, 70, 80], "tagged materials + the grouped documents");
  });

  it("no journal.record on the site ⇒ honest refusal, nothing written, the draft stays", async () => {
    const th = "thN";
    await store.startMeeting({ accountId: ACC, threadId: th, userHash: "u", topic: "Nhỏ", now: new Date(), timeZone: "Asia/Ho_Chi_Minh" });
    const ax = { accountId: ACC } as { accountId: string; meetingNote?: string };
    await gather.gatherIntoMeeting(ax, th, [msg({ msgId: "n1", text: "ý chính" }, th)]);
    await harness("owner", "n2", th).run({ action: "end" });
    const h = harness("owner", "n3", th, { listed: false });
    assert.match(text(await h.run({ action: "save", summary: "Tóm tắt cuộc họp nhỏ." })), /chưa lưu được biên bản/);
    assert.equal(h.calls.length, 0);
    assert.ok(await store.awaitingSaveMeeting(ACC, th, new Date()));
  });
});
