// @axis twin-agent-axis@1 surface zalo_personal
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";
import type { ParsedMessage } from "./zalo-message-parser.js";
import type { AgentTurnParams, runAgentTurn as runAgentTurnFn } from "../agent/agent-loop.js";
import { s81Body } from "../brain-core/s81-fixture.js";

/**
 * PHASE-0.87 at the `processBatch` level (fake agent, no provider):
 *   BC-1  role resolved before runAgentTurn and handed over as `axis`;
 *   BC-13 owner 1-1 sends 3 images + 1 PDF ⇒ exactly 4 `owner_capture` outbox rows, a replayed batch adds none,
 *         the model gets the 'đã được gửi đi lưu vào sổ "Ghi chú ngày dd/mm/yyyy"' line (PHASE-0.99 S99-P44/P45,
 *         deterministic notebook name); a customer's file ⇒ nothing;
 *   BC-14 `notebook_remember` only in the owner schema; queues `owner-capture {kind:"remember"}`;
 *   BC-9  one `twin_agent_turn_complete` per turn with `taa:<key>:zalo_personal:<trace>`;
 *   BC-12 `agent_turns.meta` carries axis/role/modes/blocks/packs_read/captured (no UID, no user_hash).
 */
let dataDir: string;
let processor: typeof import("./message-turn-processor.js");
let accounts: typeof import("../config/account-store.js");
let db: typeof import("../db/index.js");
let registry: typeof import("../agent/tools/tool-registry.js");
let historyStore: typeof import("../conversation/history-store.js");

const KEY = 7;
const ACC = "100001";
const OWNER = "1234567890123456789";
const HASH = "5f1c3a0b9e2d4c7a8b6e1f0d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a00";

const api = {
  getOwnId: () => "self-1",
  sendMessage: async () => ({ msgId: "m-out" }),
  sendTypingEvent: async () => ({}),
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
} as unknown as API;

const noop = async () => {};
const seams = { persistImages: noop, transcribeVoice: noop, readDocuments: noop, resolveStickers: noop } as unknown as Record<string, never>;

function tin(over: Partial<ParsedMessage>): ParsedMessage {
  return {
    accountId: ACC, threadId: OWNER, threadType: ThreadType.User, isGroup: false, senderId: OWNER, senderName: "Chủ",
    text: "", images: [], msgId: "m1", cliMsgId: "c1", isSelf: false, mentionsMe: false, rawData: {}, ...over,
  };
}

const ownerBatch = () => [
  tin({ msgId: "msg-1", images: [{ url: "https://cdn.test/a.jpg" }, { url: "https://cdn.test/b.jpg" }] }),
  tin({ msgId: "msg-2", images: [{ url: "https://cdn.test/c.jpg" }] }),
  tin({ msgId: "msg-3", text: "lưu giúp bảng giá", documentUrl: "https://cdn.test/bang-gia.pdf", documentFileName: "bang-gia.pdf" }),
];

let last: AgentTurnParams | undefined;
let toolKeys: string[] = [];
let remember: unknown;
const fakeAgent: typeof runAgentTurnFn = async (p) => {
  last = p;
  const tools = registry.buildAgentTools({ port: { surface: "zalo_personal", zalo: api }, account: p.account, agent: { disabledTools: [] } as never, message: p.batch.at(-1)!, batch: p.batch, axis: p.axis });
  toolKeys = Object.keys(tools);
  if (tools.notebook_remember) {
    remember = await (tools.notebook_remember as { execute: (i: unknown, o: unknown) => Promise<unknown> }).execute({ text: "Thứ 6 giao 20 hộp cho chị Lan", title: "Hẹn chị Lan" }, {});
  }
  return { text: "Dạ đã lưu.", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, steps: 1, model: "m" }, replyKind: "agent" };
};

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-1" });
  processor = await import("./message-turn-processor.js");
  accounts = await import("../config/account-store.js");
  db = await import("../db/index.js");
  registry = await import("../agent/tools/tool-registry.js");
  historyStore = await import("../conversation/history-store.js");
  const sink = await import("../hub-sink/hub-sink.js");
  const { touchTenant } = await import("../tenant/tenant-store.js");
  await touchTenant(KEY, "b2i_test");
  // Cổng C-1 kiểm lại trước model: cần snapshot còn hạn, không thì lượt im lặng (không gọi agent)
  const schema = await import("../brain-core/entitlement/schema.js");
  const ent = await import("../brain-core/entitlement/store.js");
  await ent.putSnapshot(schema.tenantSnapshotSchema.parse({ ...s81Body<Record<string, unknown>>("tenant-snapshot.put"), key_id: KEY, updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() }));
  await accounts.createAccount({ id: ACC, label: "Shop Hoa", tenantId: KEY });
  await accounts.updateAccount(ACC, {
    ownerUserId: OWNER,
    ownerAgent: { enabled: true, principal: { userHash: HASH, modes: ["notebook"], uidVerifiedAt: null }, capture: { files: true, remember: true }, ownerKnowledgeRef: "" },
  });
  // Không gửi thật: post "lỗi mạng" ⇒ dòng outbox ở lại pending cho test đếm
  sink.configureHubSink({ post: async () => { throw new Error("offline"); }, clientOptions: { cellSecret: "s", fetchImpl: (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch } });
});

after(async () => {
  const { closeDatabase } = await import("../conversation/database.js");
  await closeDatabase();
  cleanupTestEnv(dataDir);
});

beforeEach(async () => {
  last = undefined;
  toolKeys = [];
  remember = undefined;
  await db.getDb().run("DELETE FROM outbox");
});

const rows = async (event: string) =>
  (await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = ? ORDER BY id", [event])).map((r) => JSON.parse(r.payload) as Record<string, any>);

const run = async (batch: ParsedMessage[]) => processor.processBatch((await accounts.getAccount(ACC))!, api, batch, { runAgentTurn: fakeAgent, timeoutMs: 5_000, ...seams });

describe("processBatch · Owner Agent (PHASE-0.87 wave 1)", () => {
  // [2026-10-27 10:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 S145-B6 (D145-03) — OWNER_CAPTURE_BATCH on (default): ONE owner-capture event for the batch, items[4], each item keeps its own key
  it("BC-13 + S145-B6: chủ gửi 3 ảnh + 1 PDF ⇒ MỘT owner-capture {file} items[4] (mỗi item giữ khoá cũ), chạy lại batch không gửi thêm", async () => {
    await run(ownerBatch());
    const caps = (await rows("owner_capture")).filter((c) => c.kind === "file");
    assert.equal(caps.length, 1);
    const items = caps[0]!.items as Record<string, any>[];
    assert.deepEqual(items.map((it) => it.key), [`oc:${KEY}:${ACC}:msg-1:0`, `oc:${KEY}:${ACC}:msg-1:1`, `oc:${KEY}:${ACC}:msg-2:0`, `oc:${KEY}:${ACC}:msg-3:0`]);
    assert.equal(caps[0]!.idempotency_key, `oc:${KEY}:${ACC}:msg-1:0`, "event key = first item key");
    assert.deepEqual(items.map((it) => it.kind), ["image", "image", "image", "file"]);
    assert.equal(items[3]!.file_name, "bang-gia.pdf");
    assert.match(String(caps[0]!.batch_ref), /^CB-[0-9a-f]{6}$/);
    assert.equal(caps[0]!.batch_total, 4);
    assert.ok(caps.every((c) => c.user_hash === HASH && c.contract === "owner-capture@1.0.0"));
    assert.equal(last?.axis?.role, "owner");
    // PHASE-0.99 S99-P44/P45 — tên sổ tất định "Ghi chú ngày dd/mm/yyyy", không chỉ "ngày dd/mm" như trước
    // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the capture sentences now say "Kho tri thức" (files go Vault-first, S149-C3)
    assert.match(last?.axis?.captureNote ?? "", /đã được gửi đi lưu vào Kho tri thức\./);

    await run(ownerBatch()); // batch journal / retry
    assert.equal((await rows("owner_capture")).filter((c) => c.kind === "file").length, 1, "không nhân đôi");
  });

  it("S99-P44 §1.3 doc 90: dòng 'đã lưu' còn thấy được ở LƯỢT SAU qua lịch sử thật, không chỉ system prompt của đúng lượt file vừa tới", async () => {
    // Lượt A: gửi file, ghi lại được persist bền (captureHistoryLine) vào conversation history thật qua DB.
    await run(ownerBatch());
    assert.match(last?.axis?.captureNote ?? "", /đã được gửi đi lưu vào Kho tri thức/); // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the capture sentences now say "Kho tri thức" (files go Vault-first, S149-C3)

    // Lượt B: KHÔNG kèm file (đúng ca ảnh: "Học và lưu giúp anh" ở lượt sau, không gửi lại file) ⇒ axis.captureNote
    // của riêng lượt B phải rỗng (không có gì mới để báo). Đọc THẲNG từ DB qua getRecentMessages (đường runAgentTurn
    // THẬT dùng - `fakeAgent` ở test này tự nhận `p`, không tự dựng `history` như bản thật ở agent-loop.ts, nên không
    // đọc qua `last.history`) để xác nhận writeBatchToHistory đã ghi nó BỀN vào DB thật ở lượt A.
    await run([tin({ msgId: "msg-later", text: "Học và lưu giúp anh file lúc nãy" })]);
    assert.equal(last?.axis?.captureNote ?? "", "", "lượt không có file mới thì không có gì mới để báo");
    const history = await historyStore.getRecentMessages(ACC, OWNER);
    const daLuuTrongHistory = history.some(
      (h) => h.role === "assistant" && /\[Hệ thống: đã lưu .* vào Kho tri thức\./.test(h.content), // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the capture sentences now say "Kho tri thức" (files go Vault-first, S149-C3)
    );
    assert.ok(daLuuTrongHistory, "lượt sau vẫn phải đọc lại được bằng chứng đã lưu từ lịch sử thật, không chỉ từ ký ức một lượt");
  });

  it("S99-P44 (K2): có tệp nhưng công tắc lưu tệp TẮT ⇒ nói thật, không để model tự đoán ra câu khác", async () => {
    const a = (await accounts.getAccount(ACC))!;
    await accounts.updateAccount(ACC, { ownerAgent: { ...a.ownerAgent!, capture: { files: false, remember: true } } });
    try {
      await run(ownerBatch());
      assert.equal((await rows("owner_capture")).filter((c) => c.kind === "file").length, 0);
      assert.match(last?.axis?.captureNote ?? "", /tính năng tự lưu vào Kho tri thức đang TẮT/);
      assert.match(last?.axis?.captureNote ?? "", /CHƯA được tự lưu/);
      assert.match(last?.axis?.captureNote ?? "", /Bot Studio/);
    } finally {
      await accounts.updateAccount(ACC, { ownerAgent: a.ownerAgent });
    }
  });

  it("CAPTURE_STATUS_NOTE=off ⇒ đúng hành vi cũ nguyên bản (ngày dd/mm, không tên sổ, không K2, không ghi history riêng)", async () => {
    process.env.CAPTURE_STATUS_NOTE = "off";
    try {
      await run(ownerBatch());
      assert.match(last?.axis?.captureNote ?? "", /\(ngày \d{2}\/\d{2}\) đã được gửi đi lưu vào Kho tri thức\./); // [2026-11-14 05:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B3 — the capture sentences now say "Kho tri thức" (files go Vault-first, S149-C3)
      assert.ok(!(last?.axis?.captureNote ?? "").includes('"Ghi chú ngày'));
    } finally {
      delete process.env.CAPTURE_STATUS_NOTE;
    }
  });

  it("BC-13: khách gửi file 1-1 ⇒ không có sự kiện capture nào; chủ gửi trong NHÓM cũng không", async () => {
    await run([tin({ senderId: "8123456789", threadId: "8123456789", msgId: "k1", documentUrl: "https://cdn.test/x.pdf", documentFileName: "x.pdf" })]);
    await run([tin({ isGroup: true, threadType: ThreadType.Group, threadId: "g1", msgId: "g-1", images: [{ url: "https://cdn.test/g.jpg" }] })]);
    assert.equal((await rows("owner_capture")).length, 0);
    assert.equal(last?.axis?.role, "customer");
  });

  it("BC-14: lượt chủ có notebook_remember ⇒ outbox {kind:remember}; lượt khách KHÔNG có tool của chủ trong schema", async () => {
    await run([tin({ msgId: "msg-9", text: "ghi nhớ giúp: thứ 6 giao 20 hộp cho chị Lan" })]);
    assert.ok(toolKeys.includes("notebook_remember") && toolKeys.includes("notebook_search"));
    // [2026-11-13 10:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.148 S148-C15 — ghi nhớ ⇒ ghi chú .md trong Kho tri thức
    assert.match(String(remember), /^Đã lưu ghi chú vào Kho tri thức ngày \d{2}\/\d{2}\. Trả lời đúng một câu: "✅ Đã lưu ghi chú vào Kho tri thức ngày \d{2}\/\d{2}: “.+”\. Anh nhắn 'mở bản đồ não' để xem lại\." KHÔNG thêm mã sổ tự bịa\.$/);
    const rem = (await rows("owner_capture")).filter((c) => c.kind === "remember");
    assert.equal(rem.length, 1);
    assert.equal(rem[0]!.items[0].text, "Thứ 6 giao 20 hộp cho chị Lan");
    assert.equal(rem[0]!.items[0].title_hint, "Hẹn chị Lan");

    remember = undefined;
    await run([tin({ senderId: "8123456789", threadId: "8123456789", msgId: "k2", text: "ghi nhớ giúp tôi số điện thoại này" })]);
    assert.ok(!toolKeys.includes("notebook_remember"));
    assert.ok(!toolKeys.includes("notebook_search"));
    assert.equal(remember, undefined);
  });

  it("capture.remember=false ⇒ notebook_remember vắng cả với chủ; capture.files=false ⇒ không lưu file", async () => {
    const a = (await accounts.getAccount(ACC))!;
    await accounts.updateAccount(ACC, { ownerAgent: { ...a.ownerAgent!, capture: { files: false, remember: false } } });
    try {
      await run(ownerBatch());
      assert.ok(!toolKeys.includes("notebook_remember"));
      assert.ok(toolKeys.includes("notebook_search"));
      assert.equal((await rows("owner_capture")).length, 0);
    } finally {
      await accounts.updateAccount(ACC, { ownerAgent: a.ownerAgent });
    }
  });

  it("BC-9 + BC-12: một turn-complete mỗi lượt (khoá taa), meta có bằng chứng trục, không UID/hash", async () => {
    await run(ownerBatch());
    const tc = await rows("twin_agent_turn_complete");
    assert.equal(tc.length, 1);
    const t = (await db.getDb().get<{ id: number; meta: string }>("SELECT id, meta FROM agent_turns ORDER BY id DESC LIMIT 1"))!;
    assert.equal(tc[0]!.idempotency_key, `taa:${KEY}:zalo_personal:zh-test-1-t${t.id}`);
    assert.equal(tc[0]!.role, "owner");
    assert.deepEqual(tc[0]!.blocks, ["base", "owner_agent"]);
    assert.equal(tc[0]!.answer_md, "Dạ đã lưu.");
    assert.equal(tc[0]!.surface, "zalo_personal");
    const meta = JSON.parse(t.meta) as Record<string, any>;
    assert.equal(meta.axis, "twin-agent-axis@1");
    assert.equal(meta.role, "owner");
    assert.deepEqual(meta.modes, ["notebook"]);
    assert.equal(typeof meta.captured, "number");
    assert.ok(!t.meta.includes(OWNER) && !t.meta.includes(HASH), "meta không có UID/user_hash");
  });
});
