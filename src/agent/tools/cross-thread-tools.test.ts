import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { API } from "zca-js";
import { ThreadType } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../../shared/test-env-setup.js";
import { ketQuaThanhCong, loiCuaTool } from "./tool-failure-result-test-helper.js";
import type { AccountConfig } from "../../config/account-store.js";
import type { ParsedMessage } from "../../zalo/zalo-message-parser.js";

/**
 * Tích hợp thật với DB test: list_threads/read_thread là năng lực đọc CHÉO
 * thread duy nhất trong repo, nên chốt chặn (`cross-thread-gate.test.ts` đã đo
 * riêng) và ĐƯỜNG DỮ LIỆU THẬT (đọc đúng thread, không lẫn giữa các thread)
 * đều phải có test - một cái đo luật, một cái đo hành vi.
 */

const OWNER = "123456789012345678";

let dataDir: string;
let listThreadsTool: typeof import("./list-threads-tool.js");
let readThreadTool: typeof import("./read-thread-tool.js");
let threadStore: typeof import("../../conversation/thread-store.js");
let history: typeof import("../../conversation/history-store.js");
let database: typeof import("../../conversation/database.js");

before(async () => {
  dataDir = setupTestEnv();
  listThreadsTool = await import("./list-threads-tool.js");
  readThreadTool = await import("./read-thread-tool.js");
  threadStore = await import("../../conversation/thread-store.js");
  history = await import("../../conversation/history-store.js");
  database = await import("../../conversation/database.js");

  await threadStore.recordThreadActivity({
    accountId: "acc-1",
    threadId: "nhom-ke-toan",
    threadType: 1,
    displayName: "Phòng Kế Toán",
    lastSenderName: "Hải",
  });
  await history.appendMessage("acc-1", "nhom-ke-toan", {
    role: "user",
    content: "Doanh thu tháng này tăng 20%",
    senderName: "Hải",
    senderId: "u-hai",
  });
  await threadStore.setThreadSummary("acc-1", "nhom-ke-toan", "Tóm tắt: quý này ổn định", 1);

  await threadStore.recordThreadActivity({
    accountId: "acc-1",
    threadId: "nhom-khac-account",
    threadType: 1,
    displayName: "Thread account khác",
    lastSenderName: "X",
  });
});

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const api = {} as unknown as API;

const account = (ownerUserId: string): AccountConfig => ({ id: "acc-1", ownerUserId }) as AccountConfig;

const dmMessage = (senderId = OWNER): ParsedMessage =>
  ({
    accountId: "acc-1",
    threadId: "dm-voi-chu",
    threadType: ThreadType.User,
    isGroup: false,
    senderId,
    senderName: "Nguyễn Văn A",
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

describe("list_threads", () => {
  it("chưa cấu hình owner: bị chặn, KHÔNG lộ danh sách thread", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account: account(""), message: dmMessage() } as any;
    const ra = await chay(listThreadsTool.createListThreadsTool(ctx), {});
    assert.match(loiCuaTool(ra), /chưa cấu hình/i);
  });

  it("đúng chủ, chat riêng: liệt kê được thread thật, có tên và số tin", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account: account(OWNER), message: dmMessage() } as any;
    const ra = ketQuaThanhCong(await chay(listThreadsTool.createListThreadsTool(ctx), {}));
    assert.match(ra, /Phòng Kế Toán/);
    assert.match(ra, /nhom-ke-toan/);
  });
});

describe("read_thread", () => {
  it("chưa cấu hình owner: bị chặn, KHÔNG lộ nội dung", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account: account(""), message: dmMessage() } as any;
    const ra = await chay(readThreadTool.createReadThreadTool(ctx), { threadId: "nhom-ke-toan" });
    assert.match(loiCuaTool(ra), /chưa cấu hình/i);
  });

  it("thread không tồn tại: báo lỗi rõ ràng, không phải chuỗi rỗng lặng lẽ", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account: account(OWNER), message: dmMessage() } as any;
    const ra = await chay(readThreadTool.createReadThreadTool(ctx), { threadId: "khong-ton-tai" });
    assert.match(loiCuaTool(ra), /Không tìm thấy/);
  });

  it("đọc đúng thread: có cả tóm tắt lẫn tin gần đây", async () => {
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account: account(OWNER), message: dmMessage() } as any;
    const ra = ketQuaThanhCong(
      await chay(readThreadTool.createReadThreadTool(ctx), { threadId: "nhom-ke-toan" }),
    );
    assert.match(ra, /Tóm tắt: quý này ổn định/);
    assert.match(ra, /Doanh thu tháng này tăng 20%/);
  });

  it("chỉ đọc trong phạm vi ACCOUNT của lượt đang chạy - không rò sang account khác", async () => {
    // Seed thread ở TRÊN cho account "acc-1" khác id với account đang test ở
    // đây để chắc chắn không có sự trùng lặp ngẫu nhiên
    const ctxAccKhac = { port: { surface: "zalo_personal", zalo: api }, account: account(OWNER), message: dmMessage() } as any;
    // "nhom-khac-account" CÓ tồn tại nhưng dưới account "acc-1" - đọc được vì
    // cùng account. Đổi accountId của account test để mô phỏng account khác
    // thật sự không thấy được thread của "acc-1".
    const ctxThatSuKhac = {
      port: { surface: "zalo_personal", zalo: api },
      account: { id: "acc-khong-lien-quan", ownerUserId: OWNER } as AccountConfig,
      message: { ...dmMessage(), accountId: "acc-khong-lien-quan" } as ParsedMessage,
    } as any;
    const ra = await chay(readThreadTool.createReadThreadTool(ctxThatSuKhac), { threadId: "nhom-ke-toan" });
    assert.match(loiCuaTool(ra), /Không tìm thấy/, "thread của account khác không được lộ ra");

    // Đối chứng: đúng account thì đọc được
    const raDung = ketQuaThanhCong(
      await chay(readThreadTool.createReadThreadTool(ctxAccKhac), { threadId: "nhom-ke-toan" }),
    );
    assert.match(raDung, /Doanh thu/);
  });
});

describe("gate áp dụng nhất quán cho cả hai tool", () => {
  it("đang ở TRONG NHÓM (dù đúng senderId của chủ): cả hai tool đều chặn", async () => {
    const msgTrongNhom = { ...dmMessage(), isGroup: true, threadType: ThreadType.Group } as ParsedMessage;
    const ctx = { port: { surface: "zalo_personal", zalo: api }, account: account(OWNER), message: msgTrongNhom } as any;

    assert.match(loiCuaTool(await chay(listThreadsTool.createListThreadsTool(ctx), {})), /chat riêng/);
    assert.match(
      loiCuaTool(await chay(readThreadTool.createReadThreadTool(ctx), { threadId: "nhom-ke-toan" })),
      /chat riêng/,
    );
  });
});
