/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-27 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B7 — a second-brain receipt carrying batch_ref: no daily proactive slot is used for the receipt itself (D145-03),
// the batch drain is registered with the receipt's TL- rows, and the drain's end message DOES go through the ready check + daily slot. Other receipts keep the cap.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { API } from "zca-js";
import type { ChannelJobInbound } from "../agent/channel-turn.js";
import type { AccountConfig } from "../config/account-store.js";
import type { ReplyResult } from "../zalo/send-reply-in-parts.js";
import { bizcityDeliverJobResult, bizcityIsBatchReceipt, type JobResultDeliveryDeps } from "./job-result-delivery.js";

const OWNER = "aa11".repeat(16);
const account = {
  id: "0901",
  tenantId: 7,
  ownerUserId: "uid-owner",
  ownerAgent: { enabled: true, principal: { userHash: OWNER, modes: ["automation"], uidVerifiedAt: null }, capture: { files: true, remember: false }, ownerKnowledgeRef: "", staff: [] },
} as unknown as AccountConfig;
const HOME = { id: "web-7", tenantId: 7, ownerUserId: "", ownerAgent: null } as unknown as AccountConfig;
const rr = (deliveredText: string): ReplyResult => ({ deliveredText, sentParts: 1, sentMsgIds: [], parts: [] }) as unknown as ReplyResult;

function receipt(job: Partial<ChannelJobInbound["job"]> = {}): ChannelJobInbound {
  return {
    contract: "channel-inbound@1.1.0",
    kind: "job_result",
    idem: "sb_1_x",
    tenant: { key_id: 7 },
    channel: { platform: "scheduler", channel_ref: "ci_7" },
    contact: { platform: "scheduler", channel_ref: "ci_7", platform_uid: OWNER },
    job: {
      event_type: "second_brain.stored",
      event_id: 77,
      status: "done",
      compose: false,
      data: { text: "✅ Đã lưu an toàn 3 tài liệu: TL-7564, TL-7562; ⚠️ Chưa lưu được: video-tour.mp4", artifacts: [] },
      register_rows: [{ doc_code: "TL-7562", file_name: "hop-dong-chau-au.docx", kind_label: "Tài liệu" }],
      ...job,
    },
  } as unknown as ChannelJobInbound;
}

function rig() {
  const c = { slots: 0, refunds: 0, sent: [] as string[], drains: [] as Parameters<NonNullable<JobResultDeliveryDeps["registerDrain"]>>[0][] };
  const d: JobResultDeliveryDeps = {
    now: new Date("2026-10-27T14:00:00Z"),
    timeZone: "Asia/Ho_Chi_Minh",
    listAccountsOfTenant: async () => [account],
    getApi: () => ({}) as API,
    checkReady: async () => ({ ok: true }),
    reserveSlot: async () => (c.slots++, { ok: true }),
    refundSlot: async () => void c.refunds++,
    recordSend: async () => {},
    send: async (_t, text) => (c.sent.push(text), rr(text)),
    queueEntryMeta: () => ({}),
    offer: null,
    mirrorRegisterRows: async () => undefined,
    registerDrain: (input) => (c.drains.push(input), true),
  };
  return { d, c };
}

describe("PHASE-0.145 S145-B7 batch receipt", () => {
  it("bizcityIsBatchReceipt: second_brain.stored + a valid batch_ref + owner/staff only", () => {
    assert.equal(bizcityIsBatchReceipt({ event_type: "second_brain.stored", batch_ref: "CB-7f3a91" }, "owner"), true);
    assert.equal(bizcityIsBatchReceipt({ event_type: "second_brain.stored", batch_ref: "CB-7f3a91" }, "contact"), false);
    assert.equal(bizcityIsBatchReceipt({ event_type: "second_brain.stored" }, "owner"), false);
    assert.equal(bizcityIsBatchReceipt({ event_type: "automation_run", batch_ref: "CB-7f3a91" }, "owner"), false);
  });

  it("a batch receipt uses NO daily slot and registers the drain; the drain's end message goes through ready + slot", async () => {
    const { d, c } = rig();
    const out = await bizcityDeliverJobResult(receipt({ batch_ref: "CB-7f3a91", batch_total: 3 }), HOME, d);
    assert.deepEqual(out, { delivered: true, via: "message" });
    assert.equal(c.slots, 0, "the receipt answers the owner's own action — not proactive");
    assert.equal(c.sent.length, 1);
    assert.equal(c.drains.length, 1);
    assert.equal(c.drains[0]!.batchRef, "CB-7f3a91");
    assert.equal(c.drains[0]!.total, 3);
    assert.deepEqual(c.drains[0]!.items.map((i) => i.ref), ["TL-7562"]);
    assert.equal(await c.drains[0]!.notify("📚 Em đã đọc xong lô CB-7f3a91: 1/1 tài liệu"), true);
    assert.equal(c.slots, 1, "the end message is proactive: one slot");
    assert.equal(c.sent.at(-1), "📚 Em đã đọc xong lô CB-7f3a91: 1/1 tài liệu");
  });

  it("a receipt without batch_ref keeps the daily cap and registers no drain", async () => {
    const { d, c } = rig();
    await bizcityDeliverJobResult(receipt(), HOME, d);
    assert.equal(c.slots, 1);
    assert.equal(c.drains.length, 0);
  });

  it("the end message is skipped (false) when the day's cap is full", async () => {
    const { d, c } = rig();
    await bizcityDeliverJobResult(receipt({ batch_ref: "CB-7f3a91" }), HOME, d);
    d.reserveSlot = async () => ({ ok: false, reason: "cap", notifyCapHitOnce: false }) as never;
    assert.equal(await c.drains[0]!.notify("x"), false);
    assert.equal(c.sent.length, 1, "only the receipt went out");
  });
});
