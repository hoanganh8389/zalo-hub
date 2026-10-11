import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";

/**
 * undo_message dùng CHUNG chốt chặn với list_threads/read_thread
 * (`cross-thread-gate.test.ts` đã đo riêng luật đó) - test ở đây tập trung vào
 * ĐƯỜNG DỮ LIỆU THẬT: đúng tin được chọn, gọi `api.undo` đúng tham số, và
 * history được đánh dấu đã thu hồi - đúng nếp `cross-thread-tools.test.ts`.
 */

const OWNER = "123456789012345678";

let dataDir: string;
let undoTool: typeof import("./undo-message-tool.js");
let history: typeof import("../../conversation/history-store.js");
let recall: typeof import("../../conversation/message-recall-store.js");
let threadStore: typeof import("../../conversation/thread-store.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  undoTool = await import("./undo-message-tool.js");
  history = await import("../../conversation/history-store.js");
  recall = await import("../../conversation/message-recall-store.js");
  threadStore = await import("../../conversation/thread-store.js");
  database = await import("../../conversation/database.js");

  await threadStore.recordThreadActivity({
    accountId: "acc-1",
    threadId: "nhom-vibe",
    threadType: ThreadType.Group,
    displayName: "Nhóm Thử Nghiệm",
    lastSenderName: "Hải",
  });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const account = (ownerUserId: string): AccountConfig => ({ id: "acc-1", ownerUserId }) as AccountConfig;

const dmMessage = (senderId = OWNER): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "dm-voi-chu",
    threadType: ThreadType.User,
    isGroup: false,
    senderId,
    senderName: "Chủ tài khoản",
    text: "",
    images: [],
    msgId: "m0",
    cliMsgId: "c0",
    isSelf: false,
    mentionsMe: false,
    rawData: {},
  }) as ParsedMessage;

/* eslint-disable @typescript-eslint/no-explicit-any */
const chay = (tool: unknown, input: unknown): Promise<unknown> => (tool as any).execute(input, {});

function fakeApi(impl?: (payload: unknown, threadId: string, type: unknown) => Promise<unknown>): API {
  return { undo: impl ?? (async () => ({ status: 0 })) } as unknown as API;
}

describe("undo_message", () => {
  it("chưa cấu hình owner: bị chặn, không gọi api.undo", async () => {
    let goi = 0;
    const ctx = { port: { surface: "zalo_personal", zalo: fakeApi(async () => (goi++, {})) }, account: account(""), message: dmMessage() } as any;
    const ra = await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-vibe" });
    assert.match(loiCuaTool(ra), /chưa cấu hình/i);
    assert.equal(goi, 0);
  });

  it("đang ở TRONG NHÓM dù đúng senderId chủ: bị chặn", async () => {
    const msgTrongNhom = { ...dmMessage(), isGroup: true, threadType: ThreadType.Group } as ParsedMessage;
    const ctx = { port: { surface: "zalo_personal", zalo: fakeApi() }, account: account(OWNER), message: msgTrongNhom } as any;
    const ra = await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-vibe" });
    assert.match(loiCuaTool(ra), /chat riêng/);
  });

  it("sai senderId (không phải chủ): bị chặn", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: fakeApi() }, account: account(OWNER), message: dmMessage("nguoi-la") } as any;
    const ra = await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-vibe" });
    assert.match(loiCuaTool(ra), /chỉ chủ tài khoản/i);
  });

  it("thread chưa có tin nào của bot còn thu hồi được -> báo rõ, không phải lỗi mù", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: fakeApi() }, account: account(OWNER), message: dmMessage() } as any;
    const ra = await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-vibe" });
    assert.match(loiCuaTool(ra), /không có tin nào/i);
  });

  it("messageId chỉ định nhưng không tồn tại/sai thread -> báo rõ id đó", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: fakeApi() }, account: account(OWNER), message: dmMessage() } as any;
    const ra = await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-vibe", messageId: 999999 });
    assert.match(loiCuaTool(ra), /id=999999/);
  });

  it("bỏ trống messageId -> thu hồi ĐÚNG tin gần nhất, gọi api.undo đúng tham số, đánh dấu history", async () => {
    await history.appendMessage("acc-1", "nhom-vibe", {
      role: "assistant",
      content: "tin cũ hơn",
      sentMsgIds: [{ msgId: "1", cliMsgId: "a" }],
    });
    const rowMoiNhat = await history.appendMessage("acc-1", "nhom-vibe", {
      role: "assistant",
      content: "Chào Võ Hải, mình đã ghi nhận yêu cầu",
      sentMsgIds: [{ msgId: "2", cliMsgId: "b" }],
    });

    const goiThat: Array<{ payload: unknown; threadId: string; type: unknown }> = [];
    const ctx = {
      port: { surface: "zalo_personal", zalo: fakeApi(async (payload, threadId, type) => {
        goiThat.push({ payload, threadId, type });
        return { status: 0 };
      }) },
      account: account(OWNER),
      message: dmMessage(),
    } as any;

    const ra = ketQuaThanhCong(await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-vibe" }));
    assert.match(ra, /Đã thu hồi/);
    assert.match(ra, /Chào Võ Hải/);
    assert.deepEqual(goiThat, [{ payload: { msgId: "2", cliMsgId: "b" }, threadId: "nhom-vibe", type: ThreadType.Group }]);

    // Không còn thu hồi được lần hai
    assert.equal(await recall.getRecallableMessage("acc-1", "nhom-vibe", rowMoiNhat), undefined);
    // history vẫn còn dấu vết đã thu hồi, không xoá mất trí nhớ
    const rows = await history.listMessagesPaged("acc-1", "nhom-vibe");
    assert.match(rows.find((r) => r.id === rowMoiNhat)!.content, /Tin đã thu hồi/);
  });

  it("chỉ định đúng messageId (không phải tin gần nhất) -> thu hồi đúng tin đó", async () => {
    const rowCu = await history.appendMessage("acc-1", "nhom-cu-the", {
      role: "assistant",
      content: "tin sáng nay",
      sentMsgIds: [{ msgId: "10", cliMsgId: "x" }],
    });
    const rowChieu = await history.appendMessage("acc-1", "nhom-cu-the", {
      role: "assistant",
      content: "tin chiều nay",
      sentMsgIds: [{ msgId: "11", cliMsgId: "y" }],
    });
    await threadStore.recordThreadActivity({
      accountId: "acc-1",
      threadId: "nhom-cu-the",
      threadType: ThreadType.Group,
      displayName: "Nhóm khác",
      lastSenderName: "Hải",
    });

    const goiThat: unknown[] = [];
    const ctx = {
      port: { surface: "zalo_personal", zalo: fakeApi(async (payload) => (goiThat.push(payload), { status: 0 })) },
      account: account(OWNER),
      message: dmMessage(),
    } as any;

    const ra = ketQuaThanhCong(
      await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-cu-the", messageId: rowCu }),
    );
    assert.match(ra, /tin sáng nay/);
    assert.deepEqual(goiThat, [{ msgId: "10", cliMsgId: "x" }]);
    // Tin chiều nay KHÔNG bị đụng tới
    assert.ok(await recall.getRecallableMessage("acc-1", "nhom-cu-the", rowChieu));
  });

  it("api.undo ném lỗi -> ketQuaLoi có lý do thật, history KHÔNG bị đánh dấu đã thu hồi", async () => {
    const rowId = await history.appendMessage("acc-1", "nhom-loi", {
      role: "assistant",
      content: "tin sẽ lỗi",
      sentMsgIds: [{ msgId: "5", cliMsgId: "e" }],
    });
    await threadStore.recordThreadActivity({
      accountId: "acc-1",
      threadId: "nhom-loi",
      threadType: ThreadType.Group,
      displayName: "Nhóm lỗi",
      lastSenderName: "Hải",
    });

    const ctx = {
      port: { surface: "zalo_personal", zalo: fakeApi(async () => {
        throw new Error("Message is too old to undo");
      }) },
      account: account(OWNER),
      message: dmMessage(),
    } as any;

    const ra = await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-loi", messageId: rowId });
    assert.match(loiCuaTool(ra), /Message is too old to undo/);
    // Vẫn còn thu hồi được (chưa bị đánh dấu recalled) vì lần gọi vừa rồi thất bại hoàn toàn
    assert.ok(await recall.getRecallableMessage("acc-1", "nhom-loi", rowId));
  });

  it("tin bị chia nhiều phần khi gửi: thu hồi được 1 phần, phần kia lỗi -> báo RÕ số phần, vẫn đánh dấu đã thu hồi", async () => {
    const rowId = await history.appendMessage("acc-1", "nhom-nhieuphan", {
      role: "assistant",
      content: "câu trả lời dài bị chia 2 tin",
      sentMsgIds: [
        { msgId: "20", cliMsgId: "p1" },
        { msgId: "21", cliMsgId: "p2" },
      ],
    });
    await threadStore.recordThreadActivity({
      accountId: "acc-1",
      threadId: "nhom-nhieuphan",
      threadType: ThreadType.Group,
      displayName: "Nhóm nhiều phần",
      lastSenderName: "Hải",
    });

    let lanGoi = 0;
    const ctx = {
      port: { surface: "zalo_personal", zalo: fakeApi(async () => {
        lanGoi++;
        if (lanGoi === 2) throw new Error("phần 2 lỗi");
        return { status: 0 };
      }) },
      account: account(OWNER),
      message: dmMessage(),
    } as any;

    const ra = ketQuaThanhCong(
      await chay(undoTool.createUndoMessageTool(ctx), { threadId: "nhom-nhieuphan", messageId: rowId }),
    );
    assert.match(ra, /1\/2/);
    assert.match(ra, /phần 2 lỗi/);
    // Có thu hồi được 1 phần -> vẫn đánh dấu, không cho gọi lại
    assert.equal(await recall.getRecallableMessage("acc-1", "nhom-nhieuphan", rowId), undefined);
  });
});
