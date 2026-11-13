/**
 * Bizcity Central Brain - test giao kết quả việc nền (job_result) vào chat 1-1 (AX-2.4 / AX-2.5).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-05 05:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-AX-2.4 — B-1.6 (checklist 111): owner · staff · lạ (409) · web-only · chưa sẵn sàng · trần (một tin tổng) · gửi hỏng (hoàn suất + ném) · câu "k/n bước"
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import type { ChannelJobInbound } from "../agent/channel-turn.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ReplyResult } from "../zalo/send-reply-in-parts.js";
import {
  bizcityCapSummaryText,
  bizcityDeliverJobResult,
  BizCityJobResultRefusal,
  bizcityJobResultEmptyOk,
  bizcityJobResultText,
  bizcityResolveJobResultRecipient,
  bizcityIsPanelTicketUrl,
  groupSavedPrivateText,
  withEntryMeta,
  type JobResultDeliveryDeps,
} from "./job-result-delivery.js";

const OWNER = "aa11".repeat(16);
const STAFF = "bb22".repeat(16);
const NOBODY = "cc33".repeat(16);

function acc(id: string, over: Partial<AccountConfig> = {}): AccountConfig {
  return {
    id,
    tenantId: 7,
    ownerUserId: "uid-owner",
    ownerAgent: {
      enabled: true,
      principal: { userHash: OWNER, modes: ["automation"], uidVerifiedAt: null },
      capture: { files: false, remember: false },
      ownerKnowledgeRef: "",
      staff: [{ uid: "uid-staff", userHash: STAFF, modes: ["automation"], capture: { files: false, remember: false }, uidVerifiedAt: null }],
    },
    ...over,
  } as unknown as AccountConfig;
}

const HOME = { id: "web-7", tenantId: 7, ownerUserId: "", ownerAgent: null } as unknown as AccountConfig;

function letter(job: Partial<ChannelJobInbound["job"]> = {}, platformUid = OWNER): ChannelJobInbound {
  return {
    contract: "channel-inbound@1.1.0",
    kind: "job_result",
    idem: "sch_1_run_x",
    tenant: { key_id: 7 },
    channel: { platform: "scheduler", channel_ref: "ci_7" },
    contact: { platform: "scheduler", channel_ref: "ci_7", platform_uid: platformUid },
    job: {
      event_type: "automation_run",
      event_id: 9123,
      status: "done",
      run_id: "run_x",
      scenario: "fb_post",
      workflow_id: 37,
      compose: false,
      data: { text: "Đã đăng bài lúc 15:00.", artifacts: [{ kind: "post", title: "Bài mới", url: "https://fb.example/p/1" }] },
      progress: { ok: 3, total: 3, failed_step: null, failed_block: null },
      ...job,
    },
  } as unknown as ChannelJobInbound;
}

/** ReplyResult đủ trường cho typecheck */
const rr = (deliveredText: string, sentParts: number, error?: unknown): ReplyResult => ({ deliveredText, sentParts, error, sentMsgIds: [], parts: [] }) as unknown as ReplyResult;

type Calls = { sent: Array<{ threadId: string; text: string }>; refunded: number; recorded: number[]; notices: number; reverted: number };

function deps(over: Partial<JobResultDeliveryDeps> = {}, accounts: AccountConfig[] = [acc("0901")]): { d: JobResultDeliveryDeps; calls: Calls } {
  const calls: Calls = { sent: [], refunded: 0, recorded: [], notices: 0, reverted: 0 };
  let noticeTaken = false;
  const d: JobResultDeliveryDeps = {
    now: new Date("2026-10-05T08:00:00Z"),
    timeZone: "Asia/Ho_Chi_Minh",
    listAccountsOfTenant: async () => accounts,
    getApi: () => ({}) as API,
    checkReady: async () => ({ ok: true }),
    reserveSlot: async () => ({ ok: true }),
    refundSlot: async () => {
      calls.refunded++;
    },
    recordSend: async (_a, _t, _z, n) => {
      calls.recorded.push(n);
    },
    reserveNotice: async () => {
      calls.notices++;
      if (noticeTaken) return false;
      noticeTaken = true;
      return true;
    },
    revertNotice: async () => {
      calls.reverted++;
    },
    send: async (target, text) => {
      calls.sent.push({ threadId: target.threadId, text });
      return rr(text, 1);
    },
    ...over,
  };
  return { d, calls };
}

describe("bizcityResolveJobResultRecipient (pure)", () => {
  it("owner hash ⇒ the number's ownerUserId; staff hash ⇒ that staff uid; unknown ⇒ null; web home is never a target", () => {
    const accounts = [acc("0901"), { ...HOME, ownerAgent: acc("x").ownerAgent } as AccountConfig];
    assert.deepEqual(bizcityResolveJobResultRecipient(OWNER, accounts, () => true)?.uid, "uid-owner");
    const s = bizcityResolveJobResultRecipient(STAFF.toUpperCase(), accounts, () => true);
    assert.equal(s?.uid, "uid-staff");
    assert.equal(s?.role, "staff");
    assert.equal(bizcityResolveJobResultRecipient(NOBODY, accounts, () => true), null);
    assert.equal(bizcityResolveJobResultRecipient(OWNER, [accounts[1]], () => true), null, "web home only ⇒ no Zalo target");
  });

  it("prefers a running number, then owner over staff", () => {
    const a = acc("0901");
    const b = acc("0902", { ownerUserId: "uid-owner-2" });
    assert.equal(bizcityResolveJobResultRecipient(OWNER, [a, b], (id) => id === "0902")?.account.id, "0902");
  });
});

describe("bizcityJobResultText / bizcityCapSummaryText (pure)", () => {
  it("done ⇒ the scenario's sentence + xong k/n bước + the link", () => {
    const t = bizcityJobResultText(letter().job);
    assert.match(t, /Đã đăng bài lúc 15:00\./);
    assert.match(t, /xong 3\/3 bước/);
    assert.match(t, /«fb_post» \(#37\)/);
    assert.match(t, /https:\/\/fb\.example\/p\/1/);
  });

  it("failed ⇒ dừng ở bước k/n (block) + reason + k−1 steps done", () => {
    const t = bizcityJobResultText(letter({ status: "failed", data: { text: "Token page hết hạn", artifacts: [] }, progress: { ok: 1, total: 3, failed_step: 2, failed_block: "publish_fb_post" } }).job);
    assert.match(t, /^⚠️/);
    assert.match(t, /dừng ở bước 2\/3 \(publish_fb_post\)/);
    assert.match(t, /Token page hết hạn/);
    assert.match(t, /đã xong 1 bước/);
  });

  // [2026-10-09 05:40 PM Johnny Chu - Chu Hoàng Anh] R-AF-13 T5 — log từng bước của kịch bản tới người dùng (minh bạch, không mù thông tin)
  it("có progress.steps ⇒ in log từng bước: nhãn · kết cục · thời gian · lý do lỗi", () => {
    const steps = [
      { step: 1, label: "Vẽ ảnh đại diện", block: "action.generate_image", status: "done" as const, ms: 14000 },
      { step: 2, label: "Đăng web", block: "action.publish_wp_post", status: "done" as const, ms: 2500 },
      { step: 3, label: "Trả kết quả", block: "action.return_to_cell", status: "failed" as const, note: "thiếu link" },
    ];
    const t = bizcityJobResultText(letter({ progress: { ok: 2, total: 3, failed_step: null, failed_block: null, steps } }).job);
    assert.match(t, /Log các bước:/);
    assert.match(t, /1\. Vẽ ảnh đại diện — xong \(14 giây\)/);
    assert.match(t, /2\. Đăng web — xong \(3 giây\)/);
    assert.match(t, /3\. Trả kết quả — lỗi: thiếu link/);
  });

  it("schema giữ progress.steps (cộng thêm, tuỳ chọn)", async () => {
    const { channelJobSchema } = await import("../agent/channel-turn.js");
    const j = channelJobSchema.parse({ ...letter().job, progress: { ok: 1, total: 1, steps: [{ step: 1, label: "Đăng web", block: "action.publish_wp_post", status: "done", user_hash: "x" }] } });
    assert.equal(j.progress?.steps?.[0]?.label, "Đăng web");
    assert.equal("user_hash" in (j.progress?.steps?.[0] ?? {}), false);
  });

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-L13 — block_cap_denied rides as failed + code (old cells still parse); words "thiếu quyền"
  it("bước failed + code block_cap_denied ⇒ «thiếu quyền»; schema giữ code, nhận cả status denied", async () => {
    const { channelJobSchema } = await import("../agent/channel-turn.js");
    const j = channelJobSchema.parse({ ...letter().job, status: "failed", progress: { ok: 0, total: 2, failed_step: 1, failed_block: "action.publish_wp_post", steps: [
      { step: 1, label: "Đăng web", block: "action.publish_wp_post", status: "failed", code: "block_cap_denied", note: "Tài khoản đang làm việc chưa có quyền «Soạn bài viết»" },
    ] } });
    assert.equal(j.progress?.steps?.[0]?.code, "block_cap_denied");
    assert.match(bizcityJobResultText(j), /1\. Đăng web — thiếu quyền: Tài khoản đang làm việc/);
    const d = channelJobSchema.parse({ ...letter().job, progress: { ok: 0, total: 1, steps: [{ step: 1, label: "X", block: "action.http", status: "denied" }] } });
    assert.match(bizcityJobResultText(d), /1\. X — thiếu quyền/);
  });

  it("cap summary names the scenario and points to Lịch", () => {
    assert.match(bizcityCapSummaryText(letter().job), /«fb_post».*Lịch/s);
  });
});

describe("bizcityDeliverJobResult", () => {
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.98 S98-M4 (media-out@1) — artifact image ⇒ ảnh thật sau tin chữ, không lặp thành link; lỗi ảnh không làm "chưa giao"
  it("image artifacts are sent as images after the text, not listed as links; an image failure keeps delivered", async () => {
    const media: string[] = [];
    const { d, calls } = deps({ sendMedia: async (_t, url, caption) => { if (url.includes("bad")) throw new Error("boom"); media.push(`${caption}|${url}`); return "image"; } });
    const job = letter({ data: { text: "Đã đăng bài «Gout».", artifacts: [
      { kind: "post", title: "Gout", url: "https://shop.vn/gout/" },
      { kind: "image", title: "Ảnh đại diện", url: "https://shop.vn/gout.webp" },
      { kind: "image", title: "Hỏng", url: "https://shop.vn/bad.webp" },
      { kind: "image", title: "http", url: "http://shop.vn/x.jpg" },
    ] } });
    assert.deepEqual(await bizcityDeliverJobResult(job, HOME, d), { delivered: true, via: "message" });
    assert.equal(calls.sent.length, 1);
    assert.match(calls.sent[0].text, /Gout: https:\/\/shop\.vn\/gout\//);
    assert.ok(!calls.sent[0].text.includes("gout.webp"), "the image is not repeated as a link");
    assert.deepEqual(media, ["Ảnh đại diện|https://shop.vn/gout.webp"]);
  });

  // [2026-10-16 07:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L2 — cell ghi sổ các bước SAU khi bàn giao; chưa giao thì không ghi
  it("S116-L2 delivered ⇒ recordSteps gets the run's steps once; not delivered (cap) ⇒ never called", async () => {
    const seen: Array<{ runId: string; n: number }> = [];
    const rec = (async (i: { runId: string; steps?: readonly unknown[] }) => {
      seen.push({ runId: i.runId, n: i.steps?.length ?? 0 });
      return 0;
    }) as never;
    const steps = [{ step: 1, label: "", block: "action.generate_content", status: "done" as const }];
    const { d } = deps({ recordSteps: rec });
    await bizcityDeliverJobResult(letter({ run_id: "cj.5.1", progress: { ok: 1, total: 1, failed_step: null, failed_block: null, steps } }), HOME, d);
    assert.deepEqual(seen, [{ runId: "cj.5.1", n: 1 }]);
    const capped = deps({ recordSteps: rec, reserveSlot: async () => ({ ok: false, notifyCapHitOnce: false }) as never });
    await bizcityDeliverJobResult(letter({ run_id: "cj.5.2", progress: { ok: 1, total: 1, failed_step: null, failed_block: null, steps } }), HOME, capped.d);
    assert.equal(seen.length, 1);
  });

  it("owner ⇒ one message into the owner's 1-1 chat", async () => {
    const { d, calls } = deps();
    assert.deepEqual(await bizcityDeliverJobResult(letter(), HOME, d), { delivered: true, via: "message" });
    assert.equal(calls.sent.length, 1);
    assert.equal(calls.sent[0].threadId, "uid-owner");
  });

  it("staff ⇒ that staff member's chat, never the owner's", async () => {
    const { d, calls } = deps();
    await bizcityDeliverJobResult(letter({}, STAFF), HOME, d);
    assert.deepEqual(calls.sent.map((s) => s.threadId), ["uid-staff"]);
  });

  it("unknown assigner ⇒ BizCityJobResultRefusal 409 principal_unknown, nothing sent", async () => {
    const { d, calls } = deps();
    await assert.rejects(bizcityDeliverJobResult(letter({}, NOBODY), HOME, d), (e: unknown) => e instanceof BizCityJobResultRefusal && e.status === 409 && e.code === "principal_unknown");
    assert.equal(calls.sent.length, 0);
  });

  it("web-home owner without a Zalo number ⇒ delivered:false no_zalo_chat (site keeps the TwinChat fallback, D91-18)", async () => {
    const home = { ...HOME, ownerAgent: acc("x").ownerAgent } as AccountConfig;
    const { d, calls } = deps({}, []);
    assert.deepEqual(await bizcityDeliverJobResult(letter(), home, d), { delivered: false, skip_reason: "no_zalo_chat" });
    assert.equal(calls.sent.length, 0);
  });

  it("bot off / account stopped / no thread ⇒ a skip_reason, never silence, nothing sent", async () => {
    for (const [reason, code] of [
      ["Bot đang tắt cho cuộc trò chuyện này.", "bot_disabled"],
      ["Account hiện không chạy (chưa đăng nhập hoặc bị dừng).", "account_stopped"],
      ["Cuộc trò chuyện chưa từng ghi nhận trong hệ thống - không nhắn chủ động được.", "no_thread"],
    ] as const) {
      const { d, calls } = deps({ checkReady: async () => ({ ok: false, reason }) });
      assert.deepEqual(await bizcityDeliverJobResult(letter(), HOME, d), { delivered: false, skip_reason: code });
      assert.equal(calls.sent.length, 0);
    }
  });

  it("D91-26: cap reached ⇒ exactly ONE summary for the day, then cap_reached with nothing sent", async () => {
    const capped: JobResultDeliveryDeps["reserveSlot"] = async () => ({ ok: false, reason: "cap", notifyCapHitOnce: true });
    const { d, calls } = deps({ reserveSlot: capped });
    assert.deepEqual(await bizcityDeliverJobResult(letter(), HOME, d), { delivered: true, via: "cap_summary" });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ event_id: 9124 }), HOME, d), { delivered: false, skip_reason: "cap_reached" });
    assert.equal(calls.sent.length, 1);
    assert.match(calls.sent[0].text, /đủ số tin chủ động/);
  });

  it("cap summary send fails ⇒ the notice right is reverted (a later letter can try again)", async () => {
    const { d, calls } = deps({ reserveSlot: async () => ({ ok: false, reason: "cap", notifyCapHitOnce: true }), send: async () => rr("", 0) });
    assert.deepEqual(await bizcityDeliverJobResult(letter(), HOME, d), { delivered: false, skip_reason: "cap_reached" });
    assert.equal(calls.reverted, 1);
  });

  it("send fails ⇒ the reserved slot is refunded and it THROWS (route answers 502, site retries) - never a false 'delivered'", async () => {
    const { d, calls } = deps({ send: async () => rr("", 0, new Error("zalo down")) });
    await assert.rejects(bizcityDeliverJobResult(letter(), HOME, d), /zalo down/);
    assert.equal(calls.refunded, 1);
  });

  it("a long reply split in 3 parts ⇒ the 2 extra parts are counted against the daily cap", async () => {
    const { d, calls } = deps({ send: async (_t, text) => rr(text, 3) });
    await bizcityDeliverJobResult(letter(), HOME, d);
    assert.deepEqual(calls.recorded, [2]);
  });

  // [2026-10-05 05:42 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.91-B-1.3b — compose:true: soạn sau khi giành suất; soạn hỏng ⇒ nguyên văn; failed/chạm trần ⇒ không soạn
  it("compose:true + done ⇒ the composed text is sent; compose returns null ⇒ the verbatim text", async () => {
    let composeCalls = 0;
    const a = deps({ compose: async () => (composeCalls++, "Tin đã soạn gọn.") });
    await bizcityDeliverJobResult(letter({ compose: true }), HOME, a.d);
    assert.equal(a.calls.sent[0]!.text, "Tin đã soạn gọn.");
    const b = deps({ compose: async () => (composeCalls++, null) });
    await bizcityDeliverJobResult(letter({ compose: true }), HOME, b.d);
    assert.match(b.calls.sent[0]!.text, /Đã đăng bài lúc 15:00\./);
    assert.equal(composeCalls, 2);
  });

  it("compose is never called for a failed job, for compose:false, or when the cap is reached (no tokens burnt)", async () => {
    let composeCalls = 0;
    const compose = async () => (composeCalls++, "x");
    await bizcityDeliverJobResult(letter({ compose: true, status: "failed" }), HOME, deps({ compose }).d);
    await bizcityDeliverJobResult(letter({ compose: false }), HOME, deps({ compose }).d);
    await bizcityDeliverJobResult(letter({ compose: true }), HOME, deps({ compose, reserveSlot: async () => ({ ok: false, reason: "cap", notifyCapHitOnce: false }) }).d);
    assert.equal(composeCalls, 0);
  });
});

// [2026-10-06 10:01 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-BC-3 / BC-7 — khách giao việc từ chat 1-1 (guest hash) · deliver_to contact CRM
describe("bizcityDeliverJobResult · guest (S92-BC-3) and deliver_to (S92-BC-7)", () => {
  const thread = (accountId: string, threadId: string, threadType = 0) => ({ accountId, threadId, threadType }) as never;
  const listThreads = async (id: string) => (id === "0902" ? [thread("0902", "uid-group", 1), thread("0902", "uid-khach")] : []);

  it("BC-3: a customer hash from a zalo_1_1 job ⇒ delivered into that customer's existing 1-1 thread (same text rules)", async () => {
    const { bizcityGuestHash } = await import("../brain-core/mcp/guest-hash.js");
    const { d, calls } = deps({ listThreads }, [acc("0901"), acc("0902")]);
    const r = await bizcityDeliverJobResult(letter({ origin_surface: "zalo_1_1" }, bizcityGuestHash(7, "uid-khach")), HOME, d);
    assert.deepEqual(r, { delivered: true, via: "message" });
    assert.deepEqual(calls.sent.map((s) => s.threadId), ["uid-khach"]);
    assert.match(calls.sent[0]!.text, /Đã đăng bài lúc 15:00\./);
  });

  it("BC-3: compose:true applies to a customer too", async () => {
    const { bizcityGuestHash } = await import("../brain-core/mcp/guest-hash.js");
    const { d, calls } = deps({ listThreads, compose: async () => "Đã xong cho bạn." }, [acc("0902")]);
    await bizcityDeliverJobResult(letter({ origin_surface: "zalo_1_1", compose: true }, bizcityGuestHash(7, "uid-khach")), HOME, d);
    assert.equal(calls.sent[0]!.text, "Đã xong cho bạn.");
  });

  it("BC-3: unknown hash / group-only match / origin not zalo_1_1 ⇒ still 409 principal_unknown, nothing sent", async () => {
    const { bizcityGuestHash } = await import("../brain-core/mcp/guest-hash.js");
    for (const [hash, origin] of [
      [NOBODY, "zalo_1_1"],
      [bizcityGuestHash(7, "uid-group"), "zalo_1_1"],
      [bizcityGuestHash(7, "uid-khach"), "wp"],
      [bizcityGuestHash(7, "uid-khach"), undefined],
      [bizcityGuestHash(8, "uid-khach"), "zalo_1_1"],
    ] as const) {
      const { d, calls } = deps({ listThreads }, [acc("0902")]);
      await assert.rejects(bizcityDeliverJobResult(letter({ origin_surface: origin }, hash), HOME, d), (e: unknown) => e instanceof BizCityJobResultRefusal && e.code === "principal_unknown");
      assert.equal(calls.sent.length, 0);
    }
  });

  it("BC-3: a customer at the cap gets no admin-calendar summary (cap_reached, nothing sent)", async () => {
    const { bizcityGuestHash } = await import("../brain-core/mcp/guest-hash.js");
    const { d, calls } = deps({ listThreads, reserveSlot: async () => ({ ok: false, reason: "cap", notifyCapHitOnce: true }) }, [acc("0902")]);
    assert.deepEqual(await bizcityDeliverJobResult(letter({ origin_surface: "zalo_1_1" }, bizcityGuestHash(7, "uid-khach")), HOME, d), { delivered: false, skip_reason: "cap_reached" });
    assert.equal(calls.sent.length, 0);
  });

  const types = (map: Record<string, number>) => async (accountId: string, threadId: string) => map[`${accountId}:${threadId}`];

  it("BC-7: deliver_to ⇒ data.text verbatim into the contact's existing 1-1 thread, channel_ref preferred", async () => {
    const { d, calls } = deps({ threadTypeOf: types({ "0901:84123": 0, "0902:84123": 0 }), compose: async () => "không được soạn" }, [acc("0901"), acc("0902")]);
    const job = { compose: true, data: { text: "Chào anh, đơn #12 đã giao.", artifacts: [{ kind: "post", title: "x", url: "https://x.example/1" }] }, deliver_to: { platform: "zalo" as const, platform_uid: "84123", channel_ref: "0902" } };
    assert.deepEqual(await bizcityDeliverJobResult(letter(job), HOME, d), { delivered: true, via: "message" });
    assert.deepEqual(calls.sent, [{ threadId: "84123", text: "Chào anh, đơn #12 đã giao." }]);
  });

  it("BC-7: no 1-1 thread with that uid (none, or only a group) ⇒ delivered:false no_thread, never cold outreach", async () => {
    for (const map of [{}, { "0901:84123": 1 }] as Record<string, number>[]) {
      let reserved = 0;
      const { d, calls } = deps({ threadTypeOf: types(map), reserveSlot: async () => (reserved++, { ok: true }) }, [acc("0901")]);
      const job = { data: { text: "Xin chào", artifacts: [] }, deliver_to: { platform: "zalo" as const, platform_uid: "84123" } };
      assert.deepEqual(await bizcityDeliverJobResult(letter(job), HOME, d), { delivered: false, skip_reason: "no_thread" });
      assert.equal(calls.sent.length, 0);
      assert.equal(reserved, 0);
    }
  });

  it("BC-7: counts toward the message cap (reserve before send; at the cap ⇒ cap_reached, no summary)", async () => {
    let reserved = 0;
    const { d, calls } = deps({ threadTypeOf: types({ "0901:84123": 0 }), reserveSlot: async () => (reserved++, { ok: false, reason: "cap", notifyCapHitOnce: true }) }, [acc("0901")]);
    const job = { data: { text: "Xin chào", artifacts: [] }, deliver_to: { platform: "zalo" as const, platform_uid: "84123" } };
    assert.deepEqual(await bizcityDeliverJobResult(letter(job), HOME, d), { delivered: false, skip_reason: "cap_reached" });
    assert.equal(reserved, 1);
    assert.equal(calls.sent.length, 0);
  });

  it("BC-7: the schema accepts deliver_to on job_result and rejects a non-zalo platform", async () => {
    const { channelJobInboundSchema } = await import("../agent/channel-turn.js");
    const fs = await import("node:fs");
    const raw = JSON.parse(fs.readFileSync(new URL("../../contracts/fixtures/cid/channel-inbound.job-result.deliver-to.json", import.meta.url), "utf8")).request;
    const ok = channelJobInboundSchema.safeParse(raw);
    assert.ok(ok.success, JSON.stringify(ok.success ? "" : ok.error.issues));
    assert.equal(ok.data!.job.deliver_to!.platform_uid.length > 0, true);
    const bad = channelJobInboundSchema.safeParse({ ...raw, job: { ...raw.job, deliver_to: { platform: "fb", platform_uid: "1" } } });
    assert.equal(bad.success, false);
  });
});

// [2026-10-09 04:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C7 — xong + chữ rỗng + không link ⇒ không nhắn (empty_ok), không giành suất
describe("bizcityDeliverJobResult · empty_ok (S95-C7)", () => {
  it("done + text rỗng (kể cả chỉ khoảng trắng) + không artifact ⇒ delivered:false empty_ok, không gửi, không giành suất", async () => {
    let reserved = 0;
    const { d, calls } = deps({ reserveSlot: async () => { reserved++; return { ok: true }; } });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ data: { text: "  \n ", artifacts: [] } }), HOME, d), { delivered: false, skip_reason: "empty_ok" });
    assert.equal(calls.sent.length, 0);
    assert.equal(reserved, 0);
  });
  it("rỗng nhưng có link / lỗi / có chữ ⇒ vẫn giao như cũ", async () => {
    assert.equal(bizcityJobResultEmptyOk({ status: "done", data: { text: "", artifacts: [{ kind: "post", title: "", url: "https://x.example/1" }] } } as never), false);
    assert.equal(bizcityJobResultEmptyOk({ status: "failed", data: { text: "", artifacts: [] } } as never), false);
    assert.equal(bizcityJobResultEmptyOk({ status: "done", data: { text: "ok", artifacts: [] } } as never), false);
    const { d, calls } = deps();
    assert.deepEqual(await bizcityDeliverJobResult(letter({ data: { text: "", artifacts: [{ kind: "post", title: "Bài", url: "https://fb.example/p/2" }] } }), HOME, d), { delivered: true, via: "message" });
    assert.equal(calls.sent.length, 1);
  });
});

// [2026-10-22 02:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 W2 (brain-map@1 receipt_link) — the "Bản đồ não" link after a second-brain receipt
describe("bizcityDeliverJobResult · second-brain receipt + Bản đồ não link (PHASE-0.129)", () => {
  const RECEIPT = { event_type: "second_brain.stored", run_id: undefined, scenario: undefined, workflow_id: undefined, progress: undefined, origin_surface: "zalo_1_1" as const, data: { text: "✅ Đã lưu an toàn 1 tài liệu vào Bộ não thứ hai:\n- hop-dong.pdf (TL-251)", artifacts: [] } };
  const LINK = { panel: "brain.map", label: "Bản đồ não", url: `https://shop.example/?bzpanel=pl1_${"A".repeat(43)}`, expires_at: "2026-10-22T07:15:00Z" };

  // [2026-10-22 07:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.129 reflect #3 — only the receipt's own ticket rides the trusted sentence
  it("bizcityIsPanelTicketUrl: only https + bzpanel=pl1_… and nothing else", () => {
    assert.equal(bizcityIsPanelTicketUrl(LINK.url), true);
    assert.equal(bizcityIsPanelTicketUrl(`https://shop.example/sub/?bzpanel=pl1_${"b".repeat(50)}`), true);
    for (const bad of [`http://shop.example/?bzpanel=pl1_${"A".repeat(43)}`, "https://evil.example/login", `https://shop.example/?bzpanel=pl1_${"A".repeat(43)}&next=https://evil`, `https://shop.example/?bzpanel=pl1_short`, `https://u:p@shop.example/?bzpanel=pl1_${"A".repeat(43)}`, `https://shop.example/?bzpanel=pl1_${"A".repeat(43)}#x`, "nope"]) {
      assert.equal(bizcityIsPanelTicketUrl(bad), false, bad);
    }
  });

  it("a panel_link on any other letter (not second_brain.stored) or with a foreign URL is never sent", async () => {
    let n = 0;
    const { d } = deps({ sendPanelLink: async () => { n++; }, appendHistory: async () => {} });
    await bizcityDeliverJobResult(letter({ ...RECEIPT, event_type: "automation_run", run_id: "r1", scenario: "s", workflow_id: 1, progress: { ok: 1, total: 1, failed_step: null, failed_block: null }, panel_link: LINK } as never), HOME, d);
    await bizcityDeliverJobResult(letter({ ...RECEIPT, panel_link: { ...LINK, url: "https://evil.example/x" } } as never), HOME, d);
    assert.equal(n, 0);
  });

  it("receipt first, then the link as its own fixed sentence; history keeps a note WITHOUT the URL", async () => {
    const links: string[] = [];
    const notes: string[] = [];
    const { d, calls } = deps({ sendPanelLink: async (_t, text) => { links.push(text); }, appendHistory: async (_a, _u, c) => { notes.push(c); } });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, panel_link: LINK } as never), HOME, d), { delivered: true, via: "message" });
    assert.equal(calls.sent.length, 1);
    assert.ok(!calls.sent[0].text.includes("bzpanel"), "the receipt text never carries the link");
    assert.equal(links.length, 1);
    assert.match(links[0], /Bảng nhanh: Bản đồ não \(hết hạn 14:15, chỉ dùng một lần\)/);
    assert.ok(links[0].includes(LINK.url));
    assert.deepEqual(notes, ["[Đã gửi link Bảng nhanh: Bản đồ não, hết hạn 14:15 — link không lưu]"]);
    assert.ok(!notes.join("").includes("https://"), "no URL in history");
  });

  // [2026-10-23 10:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 (chủ 22:3x) — a group file someone asked to save: the receipt answers IN the group, the owner's map link stays in the 1-1
  // [2026-10-24 09:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — chủ: lưu xong ⇒ tự tóm tắt file chữ (chỉ chat riêng), sau biên nhận
  it("1-1 receipt with summarize ⇒ auto summary AFTER the receipt, owner scope; none without the list / for a group delivery / when files are off", async () => {
    const runs: { docs: unknown; scope: { principalHash: string; accountId: string } }[] = [];
    const autoSummarize = (async (docs: unknown, scope: { principalHash: string; accountId: string }) => { runs.push({ docs, scope }); return 1; }) as never;
    const SUM = [{ doc_code: "TL-7251", title: "GEIN.docx" }];
    const keeps = [acc("0901", { ownerAgent: { ...acc("0901").ownerAgent!, capture: { files: true, remember: true } } } as never)];
    const a = deps({ autoSummarize, awaitAutoSummary: true, sendPanelLink: async () => {}, appendHistory: async () => {} }, keeps);
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, summarize: SUM } as never), HOME, a.d), { delivered: true, via: "message" });
    assert.equal(runs.length, 1);
    assert.deepEqual(runs[0]!.docs, SUM);
    assert.equal(runs[0]!.scope.principalHash, OWNER, "the site is called as the person the receipt is for");
    assert.equal(a.calls.sent.length, 1, "the receipt went first (the summary is the runner's own send)");
    await bizcityDeliverJobResult(letter({ ...RECEIPT } as never), HOME, deps({ autoSummarize, awaitAutoSummary: true }, keeps).d);
    assert.equal(runs.length, 1, "no list ⇒ no summary");
    const g = deps({ autoSummarize, awaitAutoSummary: true, groupFollowed: () => true, sendPanelLink: async () => {}, appendHistory: async () => {} }, keeps);
    await bizcityDeliverJobResult(letter({ ...RECEIPT, summarize: SUM, deliver_group: { gid: "8123456789" } } as never), HOME, g.d);
    assert.equal(runs.length, 1, "a group delivery never summarises (chủ: chỉ chat riêng)");
    const off = deps({ autoSummarize, awaitAutoSummary: true }); // acc() keeps no files (capture.files false)
    await bizcityDeliverJobResult(letter({ ...RECEIPT, summarize: SUM } as never), HOME, off.d);
    assert.equal(runs.length, 1, "the number keeps no files ⇒ no summary");
    const { channelJobInboundSchema } = await import("../agent/channel-turn.js");
    const raw = letter({ ...RECEIPT } as never) as unknown as { job: Record<string, unknown> };
    const bad = channelJobInboundSchema.safeParse({ ...raw, job: { ...raw.job, summarize: [{ doc_code: "../x", title: "a" }] } });
    assert.ok(bad.success && bad.data.job.summarize === undefined, "a malformed list is dropped, the receipt still passes");
  });

  // [2026-10-24 06:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.133 S133-V3 (with web-76) — ONE model call per text document: read-at-save first, the summary uses its about + points
  it("S133-V3 read-at-save is queued BEFORE the summary; a done read gives the summary its about + points (no second call); skipped / failed / slow ⇒ the cell's own call", async () => {
    const order: string[] = [];
    const runs: unknown[] = [];
    const autoSummarize = (async (docs: unknown) => { order.push("summary"); runs.push(docs); return 1; }) as never;
    const queueEntryMeta = (() => (order.push("queue"), {})) as never;
    const entryMetaNow = (async (_s: unknown, item: { ref: string }) => (order.push(`read:${item.ref}`), { status: "done", ref: item.ref, about: "Kế hoạch GEIN 2026.", points: ["Ngân sách 2 tỷ"] })) as never;
    const keeps = [acc("0901", { ownerAgent: { ...acc("0901").ownerAgent!, capture: { files: true, remember: true } } } as never)];
    const a = deps({ autoSummarize, awaitAutoSummary: true, queueEntryMeta, entryMetaNow, sendPanelLink: async () => {}, appendHistory: async () => {} }, keeps);
    await bizcityDeliverJobResult(letter({ ...RECEIPT, summarize: [{ doc_code: "TL-7251", title: "GEIN.docx" }, { doc_code: "TL-7252", title: "Cũ.docx", summary: "đã có" }] } as never), HOME, a.d);
    assert.deepEqual(order, ["queue", "read:TL-7251", "summary"], "the duplicate with a stored summary is not read again");
    assert.deepEqual(runs[0], [{ doc_code: "TL-7251", title: "GEIN.docx", fromMeta: { about: "Kế hoạch GEIN 2026.", points: ["Ngân sách 2 tỷ"] } }, { doc_code: "TL-7252", title: "Cũ.docx", summary: "đã có" }]);
    const D = [{ doc_code: "TL-1", title: "a.docx" }];
    assert.deepEqual(await withEntryMeta(D, async () => ({ status: "skipped", code: "daily_cap" })), D, "skipped ⇒ own call");
    assert.deepEqual(await withEntryMeta(D, async () => ({ status: "failed", code: "no_text" })), D);
    assert.deepEqual(await withEntryMeta(D, async () => ({ status: "failed", code: "meta_set_failed", about: "x", points: [] })), [{ ...D[0]!, fromMeta: { about: "x", points: [] } }], "the site write failed but the text was read ⇒ used");
    assert.deepEqual(await withEntryMeta(D, async () => ({ status: "done", code: "already", about: "y" })), [{ ...D[0]!, fromMeta: { about: "y", points: [] } }], "meta done before: about only");
    assert.deepEqual(await withEntryMeta(D, async () => { throw new Error("x"); }), D, "never throws");
    assert.deepEqual(await withEntryMeta(D, () => new Promise(() => {}), 20), D, "a slow read is not waited for past the limit");
  });

  it("deliver_group ⇒ receipt text into the group (followed or not), full notice + map link to the owner's 1-1; a group that refuses / fails ⇒ the 1-1 as before", async () => {
    const GID = "8123456789";
    const links: string[] = [];
    const { d, calls } = deps({ groupFollowed: (_a, g) => g === GID, sendPanelLink: async (t, text) => { links.push(`${t.threadId}|${text}`); }, appendHistory: async () => {} });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, deliver_group: { gid: GID }, panel_link: LINK } as never), HOME, d), { delivered: true, via: "group" });
    assert.equal(calls.sent.length, 1);
    assert.equal(calls.sent[0].threadId, GID, "the receipt goes into the group");
    assert.ok(!calls.sent[0].text.includes("bzpanel"));
    assert.equal(links.length, 1);
    assert.ok(!links[0].startsWith(`${GID}|`), "the one-time link never goes into the group");
    // [2026-10-24 01:58 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 — owner 01:5x: the private message names the group + the files, then "bấm link này để mở xem Second Brain"
    const named = deps({ groupFollowed: (_a, g) => g === GID, sendPanelLink: async (t, text) => { links.push(`${t.threadId}|${text}`); }, appendHistory: async () => {} });
    links.length = 0;
    await bizcityDeliverJobResult(letter({ ...RECEIPT, deliver_group: { gid: GID, name: "Tranghana Nutritionist" }, panel_link: LINK } as never), HOME, named.d);
    assert.equal(links.length, 1);
    assert.match(links[0]!, /📁 Nhóm "Tranghana Nutritionist" vừa có tài liệu được lưu vào Bộ não thứ hai của Boss:/);
    assert.match(links[0]!, /Boss bấm link này để mở xem Second Brain nhé \(hết hạn \d{2}:\d{2}, chỉ dùng một lần\):\nhttps:\/\//);
    assert.ok(!named.calls.sent[0]!.text.includes("bzpanel") && named.calls.sent[0]!.threadId === GID, "the group still gets text only, no URL");
    assert.equal(groupSavedPrivateText("Nhóm  A", "R", "https://x/?bzpanel=1", "").includes("(chỉ dùng một lần)"), true, "no expiry ⇒ no time");
    // [2026-10-25 09:58 AM Johnny Chu - Chu Hoàng Anh] chủ: a group the number does NOT follow still gets the receipt (the save was asked there); the owner's 1-1 gets the notice + link
    const unfollowed = deps({ sendPanelLink: async (t, text) => { links.push(`${t.threadId}|${text}`); }, appendHistory: async () => {} });
    links.length = 0;
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, deliver_group: { gid: "999999999", name: "2ON2" }, panel_link: LINK } as never), HOME, unfollowed.d), { delivered: true, via: "group" });
    assert.equal(unfollowed.calls.sent[0].threadId, "999999999", "the group sees the receipt");
    assert.equal(links.length, 1);
    assert.ok(!links[0]!.startsWith("999999999|") && /📁 Nhóm "2ON2"/.test(links[0]!), "the owner's 1-1 gets the notice + link, the group never the URL");
    const muted = deps({ groupFollowed: () => false });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, deliver_group: { gid: "999999999" } } as never), HOME, muted.d), { delivered: true, via: "message" });
    assert.notEqual(muted.calls.sent[0].threadId, "999999999", "an explicit mute (dep false) keeps it out of the group");
    const bad = deps({ groupFollowed: () => true });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, deliver_group: { gid: "../x" } } as never), HOME, bad.d), { delivered: true, via: "message" }, "a malformed gid is dropped");
  });

  it("no panel_link ⇒ only the receipt; a failing link send keeps 'delivered'", async () => {
    let n = 0;
    const plain = deps({ sendPanelLink: async () => { n++; } });
    await bizcityDeliverJobResult(letter(RECEIPT as never), HOME, plain.d);
    assert.equal(n, 0);
    const boom = deps({ sendPanelLink: async () => { throw new Error("zalo down"); }, appendHistory: async () => {} });
    assert.deepEqual(await bizcityDeliverJobResult(letter({ ...RECEIPT, panel_link: LINK } as never), HOME, boom.d), { delivered: true, via: "message" });
  });

  it("schema: a malformed panel_link is DROPPED, the letter (and its receipt) still passes", async () => {
    const { channelJobInboundSchema } = await import("../agent/channel-turn.js");
    const raw = letter({ ...RECEIPT } as never) as unknown as { job: Record<string, unknown> };
    const good = channelJobInboundSchema.safeParse({ ...raw, job: { ...raw.job, panel_link: LINK } });
    assert.ok(good.success);
    assert.equal(good.success && good.data.job.panel_link?.panel, "brain.map");
    for (const bad of [{ ...LINK, url: "http://shop.example/x" }, { ...LINK, panel: "Bad Panel" }, "nope"]) {
      const r = channelJobInboundSchema.safeParse({ ...raw, job: { ...raw.job, panel_link: bad } });
      assert.ok(r.success, "the letter is never refused because of the link");
      assert.equal(r.success && r.data.job.panel_link, undefined);
    }
  });

  it("a staff member gets their own link (the site issued it for them)", async () => {
    let n = 0;
    const staff = deps({ sendPanelLink: async () => { n++; }, appendHistory: async () => {} });
    await bizcityDeliverJobResult(letter({ ...RECEIPT, panel_link: LINK } as never, STAFF), HOME, staff.d);
    assert.equal(n, 1);
  });
});

// [2026-10-25 01:47 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 S137-A12 — one receipt link per person per 15 minutes
describe("bizcityPanelLinkMayGo (PHASE-0.137)", () => {
  it("cho qua lần đầu, chặn trong 15 phút, cho lại sau đó; mỗi người một đồng hồ", async () => {
    const { bizcityPanelLinkMayGo } = await import("./job-result-delivery.js");
    const m = new Map<string, number>();
    assert.equal(bizcityPanelLinkMayGo("a:1", 1_000, m), true);
    assert.equal(bizcityPanelLinkMayGo("a:1", 1_000 + 14 * 60_000, m), false);
    assert.equal(bizcityPanelLinkMayGo("a:2", 1_000 + 14 * 60_000, m), true);
    assert.equal(bizcityPanelLinkMayGo("a:1", 1_000 + 15 * 60_000, m), true);
  });
});
