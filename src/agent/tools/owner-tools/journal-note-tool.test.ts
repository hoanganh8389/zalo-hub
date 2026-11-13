// [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B8
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { ParsedMessage } from "../../../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let mod: typeof import("./journal-note-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./journal-note-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

function axisOf(role: "owner" | "staff"): TurnAxis {
  return {
    surface: "zalo_personal",
    role,
    modes: ["notebook"],
    blocks: [],
    userHash: "h".repeat(64),
    traceId: "t1",
    tenantId: 0, // hub sink off (no network) - exercises the "unavailable" branch, same seam owner-capture.test.ts uses
    accountId: "acc1",
    capture: { files: true, remember: true },
    anchorMsgId: "m1",
    packsRead: [],
    captured: 0,
    rememberCalls: 0,
    contact: { platform: "zalo", account_id: "acc1", user_hash: "h".repeat(64) } as unknown as TurnAxis["contact"],
  };
}

const withImage = { msgId: "m1", isSelf: false, images: [{ url: "https://img.example/a.jpg" }], text: "" } as unknown as ParsedMessage;
const noAttachment = { msgId: "m2", isSelf: false, images: [], text: "hi" } as unknown as ParsedMessage;

describe("journal_note tool", () => {
  it("no attachment in batch ⇒ refuses (ok:false)", async () => {
    const axis = axisOf("owner");
    const t = mod.createJournalNoteTool({ axis, batch: [noAttachment] });
    const out: unknown = await (t.execute as (i: unknown) => Promise<unknown>)({ kind: "nutri.meal", title: "Bữa trưa", tags: [], fields: {}, confidence: 0.8 });
    assert.deepEqual(out, { ok: false, loi: "Lượt này không có tệp đính kèm nào để gắn thẻ." });
  });

  it("customer role ⇒ refuses regardless of attachments", async () => {
    const axis = { ...axisOf("owner"), role: "customer" } as unknown as TurnAxis;
    const t = mod.createJournalNoteTool({ axis, batch: [withImage] });
    const out: unknown = await (t.execute as (i: unknown) => Promise<unknown>)({ kind: "nutri.meal", title: "Bữa trưa", tags: [], fields: {}, confidence: 0.8 });
    assert.deepEqual(out, { ok: false, loi: "Chỉ chủ tài khoản hoặc nhân sự mới gắn thẻ tài liệu được." });
  });

  it("attachment present but hub sink unavailable (tenantId<=0) ⇒ honest refusal, journalNotes not bumped", async () => {
    const axis = axisOf("staff");
    const t = mod.createJournalNoteTool({ axis, batch: [withImage] });
    const out: unknown = await (t.execute as (i: unknown) => Promise<unknown>)({ kind: "nutri.meal", title: "Bữa trưa", tags: [], fields: {}, confidence: 0.8 });
    assert.deepEqual(out, { ok: false, loi: "Số này chưa nối với máy chủ sổ ghi chú - chưa gắn thẻ được." });
    assert.equal(axis.journalNotes, undefined);
  });

  it("msg_id/index not matching any attachment ⇒ refuses", async () => {
    const axis = axisOf("owner");
    const t = mod.createJournalNoteTool({ axis, batch: [withImage] });
    const out: unknown = await (t.execute as (i: unknown) => Promise<unknown>)({ msg_id: "does-not-exist", kind: "nutri.meal", title: "x", tags: [], fields: {}, confidence: 0.8 });
    assert.deepEqual(out, { ok: false, loi: "Không tìm thấy tệp phù hợp trong lượt này để gắn thẻ (msg_id/index sai)." });
  });
});

// [2026-10-18 02:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 A2-4 (S121-R2) — the card carries a 1-3 sentence summary (T1 of the answer ladder)
describe("journal_note summary (A2-4)", () => {
  it("schema: summary optional, 10-300 chars; it rides inside the card", async () => {
    const t = mod.createJournalNoteTool({ axis: axisOf("owner"), batch: [withImage] });
    const schema = (t as unknown as { inputSchema: { safeParse: (v: unknown) => { success: boolean } } }).inputSchema;
    const base = { kind: "biz.contract", title: "Hợp đồng thuê nhà", confidence: 0.9 };
    assert.equal(schema.safeParse(base).success, true);
    assert.equal(schema.safeParse({ ...base, summary: "Thuê nhà 12 tháng, 8 triệu mỗi tháng, cọc 16 triệu." }).success, true);
    assert.equal(schema.safeParse({ ...base, summary: "ngắn" }).success, false);
    assert.equal(schema.safeParse({ ...base, summary: "x".repeat(301) }).success, false);
    const fs = await import("node:fs");
    const src = fs.readFileSync(new URL("./journal-note-tool.ts", import.meta.url), "utf8");
    assert.match(src, /\.\.\.\(summary \? \{ summary \} : \{\}\)/);
  });
});

// [2026-10-18 11:43 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.121 S121-M3 — a card REPLACES the row's tags: during an open meeting it must keep the meeting tag
describe("journal_note during a meeting (S121-M3)", () => {
  const inThread = { ...withImage, threadId: "thM" } as unknown as ParsedMessage;
  const run = async (meetingTag: string | null) => {
    const sent: { card: { tags: string[] } }[] = [];
    const t = mod.createJournalNoteTool(
      { axis: axisOf("owner"), batch: [inThread] },
      {
        card: async (_t, input) => (sent.push(input as never), "queued"),
        meeting: async () => (meetingTag ? ({ tag: meetingTag } as never) : null),
      },
    );
    await (t.execute as (i: unknown) => Promise<unknown>)({ kind: "common.photo", title: "Bảng trắng", tags: ["kho"], fields: {}, confidence: 0.9 });
    return sent[0]!.card.tags;
  };
  it("open meeting ⇒ the meeting tag is added; no meeting ⇒ tags untouched", async () => {
    assert.deepEqual(await run("hop-20261018-kho-ab12"), ["kho", "hop-20261018-kho-ab12"]);
    assert.deepEqual(await run(null), ["kho"]);
  });
});
