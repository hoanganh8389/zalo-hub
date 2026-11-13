// [2026-10-12 09:46 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B10
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../../../shared/test-env-setup.js";
import type { ParsedMessage } from "../../../zalo/zalo-message-parser.js";
import type { TurnAxis } from "../../turn-axis.js";

let dataDir: string;
let mod: typeof import("./document-ocr-tool.js");

before(async () => {
  dataDir = setupTestEnv();
  mod = await import("./document-ocr-tool.js");
});
after(async () => {
  await (await import("../../../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

function axisOf(role: "owner" | "staff" | "customer"): TurnAxis {
  return {
    surface: "zalo_personal",
    role,
    modes: ["notebook"],
    blocks: [],
    userHash: "h".repeat(64),
    traceId: "t1",
    tenantId: 0,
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
const noImage = { msgId: "m2", isSelf: false, images: [], text: "hi" } as unknown as ParsedMessage;

describe("document_ocr tool", () => {
  it("customer role ⇒ refuses", async () => {
    const axis = axisOf("customer");
    const t = mod.createDocumentOcrTool({ axis, batch: [withImage] });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({});
    assert.deepEqual(out, { ok: false, loi: "Chỉ chủ tài khoản hoặc nhân sự mới đọc chữ trong ảnh bằng công cụ này được." });
  });

  it("no image in batch ⇒ honest refusal naming the PDF/doc gap", async () => {
    const axis = axisOf("owner");
    const t = mod.createDocumentOcrTool({ axis, batch: [noImage] });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({});
    assert.match((out as { loi: string }).loi, /không tìm thấy ảnh phù hợp/i);
    assert.match((out as { loi: string }).loi, /chưa đọc được file PDF/);
  });

  it("msg_id not matching any message with an image ⇒ refuses", async () => {
    const axis = axisOf("staff");
    const t = mod.createDocumentOcrTool({ axis, batch: [withImage] });
    const out = await (t.execute as (i: unknown) => Promise<unknown>)({ msg_id: "nope" });
    assert.match((out as { loi: string }).loi, /không tìm thấy ảnh phù hợp/i);
  });
});
