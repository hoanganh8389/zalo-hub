/**
 * Bizcity Central Brain - test intake mã BIZ ###### (owner-uid-claim@1, doc 71 §4.7 G-1…G-6).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — khớp ⇒ claimed; sai ×5 ⇒ burned; nhóm/isSelf/không claim/không phải mã ⇒ đi tiếp; tin đã nhận không tới lượt/history
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { ThreadType, type API } from "zca-js";
import { taaDir } from "../../contracts/checksum.js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "../zalo/zalo-message-parser.js";

type Json = Record<string, any>;
const FX = JSON.parse(fs.readFileSync(path.join(taaDir(), "owner-uid-claim.json"), "utf8")) as Json;

let dataDir: string;
let intake: typeof import("./owner-claim-intake.js");
let store: typeof import("./owner-claim-store.js");
let router: typeof import("../zalo/incoming-message-router.js");
let batcher: typeof import("../middleware/message-batcher.js");
let history: typeof import("../conversation/history-store.js");
let db: typeof import("../db/index.js");

const ACC = "acc-owner-claim";
const SELF = "self-777";
const OWNER_UID = "2222222222222222222";
const CODE = "BIZ482915";
const SITE = FX.request_open.body.site_name as string;
const sent: { msg: string; to: string }[] = [];

const api = {
  sendMessage: async (m: { msg: string }, to: string) => {
    sent.push({ msg: m.msg, to });
    return { message: { msgId: `oc-${sent.length}` } };
  },
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
  sendDeliveredEvent: async () => ({}),
  sendTypingEvent: async () => ({}),
  getGroupInfo: async () => ({}),
} as unknown as API;

const msg = (over: Partial<ParsedMessage> = {}): ParsedMessage => ({
  accountId: ACC,
  threadId: OWNER_UID,
  threadType: ThreadType.User,
  isGroup: false,
  senderId: OWNER_UID,
  senderName: "Chủ",
  text: "biz 482-915",
  images: [],
  msgId: "m1",
  cliMsgId: "c1",
  isSelf: false,
  mentionsMe: false,
  rawData: {},
  ...over,
});

async function openClaim(role: "owner" | "staff" = "owner", claimId = "oc_0f1e2d3c4b5a6978", greeting?: string): Promise<string> {
  const r = await store.bizcityOpenOwnerClaim({
    ...(greeting !== undefined ? { greeting } : {}),
    tenantId: 7,
    accountId: ACC,
    claimId,
    role,
    codeSha256: createHash("sha256").update(CODE).digest("hex"),
    siteName: SITE,
    expiresAt: store.bizcityOwnerClaimIso(Date.now() + 15 * 60_000),
  });
  assert.equal(r.kind, "opened");
  return claimId;
}

const statusOf = async (claimId: string) => (await store.bizcityGetOwnerClaim(7, ACC, claimId))?.status;

before(async () => {
  dataDir = setupTestEnv();
  intake = await import("./owner-claim-intake.js");
  store = await import("./owner-claim-store.js");
  router = await import("../zalo/incoming-message-router.js");
  batcher = await import("../middleware/message-batcher.js");
  history = await import("../conversation/history-store.js");
  db = await import("../db/index.js");
  await (await import("../config/account-store.js")).createAccount({ id: ACC, label: "Owner claim test" });
});

after(async () => {
  batcher.clearPendingBatches();
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  sent.length = 0;
  intake.bizcityResetOwnerClaimIntake();
  await db.getDb().run("DELETE FROM owner_claims");
});

describe("bizcityOwnerClaimIntake (S92-SC-23)", () => {
  it("mã đúng ⇒ claimed, uid = người gửi, một tin xác nhận cố định chỉ nêu tên website", async () => {
    const id = await openClaim();
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg()), true);
    const row = await store.bizcityGetOwnerClaim(7, ACC, id);
    assert.equal(row?.status, "claimed");
    assert.equal(row?.uid, OWNER_UID);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, OWNER_UID);
    assert.equal(sent[0]!.msg, FX.cell_reply_text.owner.replace("{site_name}", SITE));
    for (const leak of [ACC, OWNER_UID, CODE, "482915", id]) assert.ok(!sent[0]!.msg.includes(leak), `trả lời lộ ${leak}`);
    // đã tiêu: gửi lại mã ⇒ không còn claim chờ ⇒ tin đi tiếp như thường
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg()), false);
  });

  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.97 S97-B5 — owner-uid-claim@1.1.0: câu chào site soạn thắng văn bản cố định; "" ⇒ như 1.0
  it("open có greeting ⇒ nhắn đúng câu site soạn; greeting rỗng ⇒ văn bản cố định", async () => {
    const g = FX.request_open.body.greeting as string;
    await openClaim("staff", "oc_0f1e2d3c4b5a6901", g);
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg({ text: "BIZ482915" })), true);
    assert.equal(sent[0]!.msg, g);
    assert.equal(intake.bizcityOwnerClaimReplyFor({ role: "owner", site_name: SITE, greeting: "  " }), FX.cell_reply_text.owner.replace("{site_name}", SITE));
  });

  it("vai staff ⇒ văn bản staff", async () => {
    await openClaim("staff");
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg({ text: "BIZ482915" })), true);
    assert.equal(sent[0]!.msg, FX.cell_reply_text.staff.replace("{site_name}", SITE));
  });

  it("sai 5 lần ⇒ burned; câu 'mã chưa đúng' tối đa một lần mỗi phút; mã đúng sau đó không còn nhận", async () => {
    const id = await openClaim();
    for (let i = 0; i < FX.limits.wrong_attempts_max; i++) {
      assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg({ text: `BIZ00000${i}` })), true);
      assert.equal(await statusOf(id), i < FX.limits.wrong_attempts_max - 1 ? "pending" : "burned");
    }
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.msg, FX.cell_reply_text.wrong_or_expired);
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg()), false);
    assert.equal(await statusOf(id), "burned");
  });

  it("nhóm / tin của chính số / không có claim chờ / không phải mã / claim hết hạn ⇒ không xử lý, không gửi gì", async () => {
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg()), false, "không có claim");
    const id = await openClaim();
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg({ isGroup: true, threadType: ThreadType.Group, threadId: "g1" })), false, "nhóm");
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg({ isSelf: true, senderId: SELF })), false, "isSelf");
    for (const text of ["chào shop", "BIZ 48291", "BIZ4829150", "mã của tôi là BIZ482915", "ABC482915", ""]) {
      assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg({ text })), false, text);
    }
    await db.getDb().run("UPDATE owner_claims SET expires_at = ? WHERE claim_id = ?", ["2020-01-01T00:00:00Z", id]);
    assert.equal(await intake.bizcityOwnerClaimIntake({ id: ACC }, api, msg()), false, "hết hạn");
    assert.equal(sent.length, 0);
    assert.equal((await store.bizcityGetOwnerClaim(7, ACC, id))?.attempts, 0);
  });

  it("qua router: tin mã không vào lượt, không vào history; tin thường vẫn vào hàng chờ; nội dung không bị ghi log", async () => {
    await openClaim();
    const logged: string[] = [];
    const orig = process.stdout.write.bind(process.stdout);
    (process.stdout as { write: unknown }).write = (chunk: unknown, ...rest: unknown[]) => {
      logged.push(String(chunk));
      return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
    };
    const raw = (text: string, msgId: string) => ({
      threadId: OWNER_UID,
      type: ThreadType.User,
      isSelf: false,
      data: { content: text, uidFrom: OWNER_UID, dName: "Chủ", msgId, cliMsgId: `c-${msgId}` },
    });
    try {
      await router.routeIncomingMessage(ACC, api, SELF, raw("Biz-482 915", "r1"));
    } finally {
      (process.stdout as { write: unknown }).write = orig;
    }
    assert.equal(sent.length, 1);
    assert.equal(batcher.huyBatchCuaThread(`${ACC}:${OWNER_UID}`), 0, "tin mã không được vào hàng chờ lượt");
    assert.deepEqual(await history.getRecentMessages(ACC, OWNER_UID), [], "tin mã không được vào history");
    const all = logged.join("");
    for (const s of ["Biz-482 915", "482 915", "BIZ482915"]) assert.ok(!all.includes(s), "nội dung mã không được ghi log");

    await router.routeIncomingMessage(ACC, api, SELF, raw("chào shop", "r2"));
    assert.equal(batcher.huyBatchCuaThread(`${ACC}:${OWNER_UID}`), 1, "tin thường vẫn đi tiếp tới lượt");
    batcher.clearPendingBatches();
  });
});
