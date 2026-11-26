// [2026-11-14 10:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — "hãy nhớ / ghi nhớ / note lại" of the owner ends as ONE Vault note (owner-capture remember),
// whichever tool the model picked (notebook_remember or save_memory); customers' asks stay in the cell.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import type { TurnAxis } from "../turn-axis.js";

let dataDir = "";
let riv: typeof import("./remember-in-vault.js");
let sm: typeof import("./save-memory-tool.js");
let db: typeof import("../../db/index.js");

const axisOf = (role: "owner" | "customer" = "owner"): TurnAxis =>
  ({
    surface: "zalo_personal", role, modes: ["notebook"], blocks: ["base"], userHash: role === "owner" ? "ab".repeat(32) : "", traceId: "t-b7",
    tenantId: 71, accountId: "410071", capture: { files: true, remember: true }, anchorMsgId: "m-b7", packsRead: [], captured: 0, rememberCalls: 0,
  }) as unknown as TurnAxis;
const rememberRows = async () =>
  (await db.getDb().all<{ payload: string }>("SELECT payload FROM outbox WHERE event = ? ORDER BY id", ["owner_capture"]))
    .map((r) => JSON.parse(r.payload) as Record<string, unknown>)
    .filter((p) => p.kind === "remember");

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "s", HUB_BASE_URL: "http://hub.test/wp-json/bizcity/v1", CELL_ID: "zh-test-b7" });
  riv = await import("./remember-in-vault.js");
  sm = await import("./save-memory-tool.js");
  db = await import("../../db/index.js");
});
beforeEach(async () => {
  await db.getDb().run("DELETE FROM outbox");
});
after(async () => {
  await (await import("../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

describe("askedToRemember (pure)", () => {
  it("explicit asks match; 'anh nhớ là…' (recalling) and plain chat do not", () => {
    for (const t of ["Hãy nhớ giúp anh: thứ 6 giao hàng", "ghi nhớ là chị Lan thích trà", "nhớ giùm em số tài khoản mới", "note lại giúp anh", "lần sau nhớ gọi trước"]) assert.ok(riv.askedToRemember(t), t);
    for (const t of ["anh nhớ là hôm qua có gửi", "hôm nay anh lưu gì", "kỷ niệm đáng nhớ"]) assert.ok(!riv.askedToRemember(t), t);
  });
});

describe("rememberInVault", () => {
  it("owner: one remember row; the same text again in the same turn is not written twice", async () => {
    const ax = axisOf();
    assert.equal(await riv.rememberInVault(ax, { text: "Thứ 6 giao 20 hộp cho chị Lan" }), "queued");
    assert.equal(await riv.rememberInVault(ax, { text: "  thứ 6 giao 20 hộp   cho chị Lan " }), "already");
    assert.equal((await rememberRows()).length, 1);
  });
  it("customer turn ⇒ not_owner, nothing written; remember switched off ⇒ off", async () => {
    assert.equal(await riv.rememberInVault(axisOf("customer"), { text: "nhớ giúp em" }), "not_owner");
    const ax = axisOf();
    (ax as { capture: { files: boolean; remember: boolean } }).capture = { files: true, remember: false };
    assert.equal(await riv.rememberInVault(ax, { text: "x" }), "off");
    assert.equal((await rememberRows()).length, 0);
  });
});

describe("save_memory ⇒ Kho tri thức", () => {
  const ctx = (role: "owner" | "customer", text: string) =>
    ({
      account: { id: "410071", tenantId: 71 },
      message: { threadId: "u-1", senderId: "u-1", isGroup: false, text },
      axis: axisOf(role),
      isolated: false,
    }) as never;
  const run = (role: "owner" | "customer", text: string, content: string, nguon: "tu_nhan_ra" | "nguoi_dung_yeu_cau" = "tu_nhan_ra") =>
    (sm.createSaveMemoryTool(ctx(role, text)).execute as (i: unknown, o: unknown) => Promise<unknown>)({ action: "them", content, about: "sender", nguon }, {});

  it("owner says 'hãy nhớ…' and the model picked save_memory (even as tu_nhan_ra) ⇒ a Vault note, the reply names 05 Ghi chú", async () => {
    const out = String(await run("owner", "Hãy nhớ giúp anh: họp Vogt thứ 3 lúc 9h", "Họp Vogt thứ 3 lúc 9h"));
    assert.match(out, /Kho tri thức \(05 Ghi chú\)/);
    const rows = await rememberRows();
    assert.equal(rows.length, 1);
    assert.match(JSON.stringify(rows[0]), /Họp Vogt thứ 3 lúc 9h/);
    // [2026-11-14 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B8 — the Vault note is the memory: no second copy in the cell's facts
    const facts = await (await import("../../conversation/memory-store.js")).listAllMemoriesForAccount("410071");
    assert.equal(facts.filter((f) => /Họp Vogt/.test(f.content)).length, 0);
  });
  it("the model noticed a preference by itself (no ask) ⇒ stays in the cell, no Vault note", async () => {
    const out = String(await run("owner", "anh hay uống cà phê đen", "Anh thích cà phê đen"));
    assert.doesNotMatch(out, /Kho tri thức/);
    assert.equal((await rememberRows()).length, 0);
  });
  it("a customer asks 'nhớ giúp em…' ⇒ cell memory only (never the owner's Kho tri thức)", async () => {
    const out = String(await run("customer", "nhớ giúp em size M nhé", "Khách mặc size M", "nguoi_dung_yeu_cau"));
    assert.doesNotMatch(out, /Kho tri thức/);
    assert.equal((await rememberRows()).length, 0);
  });
});

// [2026-11-14 10:18 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.149 S149-B7 — ca thật 22:15: a memo that names "slide" must not make the wrap-up build a .pptx
describe("formatSaid on a memo (job-request)", async () => {
  const { formatSaid } = await import("../intake/job-request.js");
  it("a memo's file words are content ⇒ no file format; an extra ask for the file still counts", () => {
    assert.equal(formatSaid("hãy ghi nhớ việc phải xây dựng slide, tài liệu triển khai kế toán"), null);
    assert.equal(formatSaid("ghi nhớ giúp anh: tuần sau gửi file word hợp đồng cho chị Lan"), null);
    assert.equal(formatSaid("ghi nhớ việc triển khai kế toán rồi làm slide luôn"), "PowerPoint");
    assert.equal(formatSaid("làm slide triển khai kế toán"), "PowerPoint");
  });
});
