import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { ThreadType, type API } from "zca-js";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

/**
 * Test cho CỬA VÀO của mọi tin nhắn.
 *
 * Trọng tâm: tin nào cũng phải để lại dấu vết trong history, kể cả tin bot
 * không xử lý. Nhánh dễ mất nhất là tin bị hàng chờ gộp BỎ vì chạm trần - nó
 * không bao giờ tới `processBatch`, mà đó là nơi DUY NHẤT ghi history cho
 * nhánh có-trả-lời.
 *
 * `setupTestEnv()` phải chạy TRƯỚC mọi import chạm DB (luật ở CLAUDE.md), nên
 * mọi module dưới đây đều import động.
 */

let dataDir: string;
let router: typeof import("./incoming-message-router.js");
let batcher: typeof import("../middleware/message-batcher.js");
let history: typeof import("../conversation/history-store.js");
let accounts: typeof import("../config/account-store.js");
let selfEcho: typeof import("./self-echo-registry.js");

const ACC = "acc-router-test";
const SELF = "self-999";

before(async () => {
  dataDir = setupTestEnv();
  router = await import("./incoming-message-router.js");
  batcher = await import("../middleware/message-batcher.js");
  history = await import("../conversation/history-store.js");
  accounts = await import("../config/account-store.js");
  selfEcho = await import("./self-echo-registry.js");
  await accounts.createAccount({ id: ACC, label: "Router test" });
});

after(async () => {
  batcher.clearPendingBatches();
  (await import("../conversation/database.js")).closeDatabase();
  cleanupTestEnv(dataDir);
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** API giả: mọi lệnh gửi ra Zalo đều nuốt êm, không chạm mạng */
const apiGia = {
  addReaction: async () => ({}),
  sendSeenEvent: async () => ({}),
  sendDeliveredEvent: async () => ({}),
  sendTypingEvent: async () => ({}),
  getGroupInfo: async () => ({}),
} as unknown as API;

function tinRaw(threadId: string, text: string, msgId: string) {
  return {
    threadId,
    type: ThreadType.User,
    isSelf: false,
    data: { content: text, uidFrom: "user-1", dName: "Hải", msgId, cliMsgId: `c-${msgId}` },
  };
}

async function noiDungHistory(threadId: string): Promise<string[]> {
  return (await history.getRecentMessages(ACC, threadId)).map((m) => m.content);
}

function tinThoaiRaw(threadId: string, href: string, msgId: string) {
  return {
    threadId,
    type: ThreadType.Group,
    isSelf: false,
    data: {
      msgType: "chat.voice",
      content: { href },
      uidFrom: "user-1",
      dName: "Hải",
      msgId,
      cliMsgId: `c-${msgId}`,
    },
  };
}

describe("routeIncomingMessage - tin bị bỏ vì hàng chờ chạm trần", () => {
  it("vẫn vào history, để bot còn biết người ta đã nói gì", async () => {
    const threadId = "thread-tran-history";
    const threadKey = `${ACC}:${threadId}`;

    // Chiếm thread bằng một lượt chạy dài, y như lượt tạo tài liệu 249 giây
    let nha!: () => void;
    const bịChặn = new Promise<void>((resolve) => {
      nha = resolve;
    });
    void batcher.runOnThreadChain(threadKey, () => bịChặn);
    await sleep(10);

    // Đẩy quá trần: TRAN_TIN_DON tin lọt vào batch, 3 tin sau bị bỏ
    const soThua = 3;
    const tong = batcher.TRAN_TIN_DON + soThua;
    for (let i = 0; i < tong; i++) {
      await router.routeIncomingMessage(ACC, apiGia, SELF, tinRaw(threadId, `tin-${i}`, `m${i}`));
    }

    // Lượt vẫn đang chạy nên batch chưa chốt, chưa tin nào của batch vào history.
    // Nhưng tin BỊ BỎ phải đã có mặt - đó là toàn bộ điểm của bản vá.
    const daGhi = await noiDungHistory(threadId);
    assert.equal(
      daGhi.length,
      soThua,
      `chỉ ${soThua} tin bị bỏ được ghi ngay, nhận ${daGhi.length}`,
    );
    for (let i = 0; i < soThua; i++) {
      const text = `tin-${batcher.TRAN_TIN_DON + i}`;
      assert.ok(
        daGhi.some((c) => c.includes(text)),
        `tin bị bỏ "${text}" phải có trong history`,
      );
    }

    // Dọn batch đang đỗ TRƯỚC khi nhả chuỗi: nhả trước thì batch chạy thật,
    // `processBatch` gọi provider thật và test đi ra mạng ngoài.
    batcher.clearPendingBatches();
    nha();
    await sleep(30);
  });

  it("tin nằm trong trần KHÔNG bị ghi hai lần", async () => {
    // Đối chứng: nếu ghi cả tin lọt batch ở router thì mọi tin sẽ vào history
    // hai lần (một lần ở đây, một lần ở `processBatch`) và model đọc thấy
    // người dùng lặp lại y hệt mọi câu.
    const threadId = "thread-khong-trung";

    await router.routeIncomingMessage(ACC, apiGia, SELF, tinRaw(threadId, "chào bot", "m-don"));
    await sleep(10);

    assert.deepEqual(await noiDungHistory(threadId), [], "chưa chốt lượt thì router không được ghi gì");
    batcher.clearPendingBatches();
  });
});

function tinFileRaw(threadId: string, href: string, fileName: string, msgId: string) {
  return {
    threadId,
    type: ThreadType.Group,
    isSelf: false,
    data: {
      msgType: "share.file",
      content: { href, title: fileName },
      uidFrom: "user-1",
      dName: "Hải",
      msgId,
      cliMsgId: `c-${msgId}`,
    },
  };
}

describe("routeIncomingMessage - tin FILE ĐÍNH KÈM ghi passive (group không @mention)", () => {
  it("vẫn được trích chữ trước khi vào history - KHÔNG kẹt lại ở tên file thô (áp đúng bài học đã trả giá với voice)", async () => {
    // Đối chứng chính: đây là đường DUY NHẤT file passive đi qua
    // (`processBatch`/`readBatchDocuments` chỉ chạy ở nhánh có-trả-lời). Dùng
    // đuôi KHÔNG hỗ trợ để có kết quả xác định mà không cần chạm mạng thật -
    // placeholder rõ ràng chứng minh `readBatchDocuments` ĐÃ chạy (không phải
    // tên file thô của describeForHistory khi documentUrl chưa qua xử lý).
    const threadId = "thread-file-passive";

    await router.routeIncomingMessage(
      ACC,
      apiGia,
      SELF,
      tinFileRaw(threadId, "https://z.vn/file/abc", "nen.zip", "m-file"), // [2026-10-17 12:07 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.119: .txt đọc được rồi nên không còn là "đuôi chưa hỗ trợ"; .zip thì vẫn chưa
    );
    // Ghi row NGAY (đồng bộ) nhưng trích chữ + setMessageContent chạy async
    // ngay sau - đợi 1 nhịp cho promise nội bộ chạy xong.
    await sleep(50);

    const noiDung = await noiDungHistory(threadId);
    assert.equal(noiDung.length, 1);
    assert.match(
      noiDung[0]!,
      /định dạng chưa hỗ trợ đọc/,
      "phải là placeholder đã qua readBatchDocuments, không phải tên file thô",
    );
  });
});

describe("routeIncomingMessage - tiếng vọng self-echo (undo_message)", () => {
  it("tin isSelf có msgId+cliMsgId -> resolve được waitForCliMsgId, không bị nhánh isSelf-bỏ-qua nuốt mất", async () => {
    const threadId = "thread-self-echo";
    const p = selfEcho.waitForCliMsgId(ACC, "m-echo-1", 1000);

    await router.routeIncomingMessage(ACC, apiGia, SELF, {
      threadId,
      type: ThreadType.User,
      isSelf: true,
      data: { content: "chào bạn", uidFrom: SELF, dName: "Bot", msgId: "m-echo-1", cliMsgId: "cli-echo-1" },
    });

    assert.equal(await p, "cli-echo-1");
    // Tin isSelf vẫn KHÔNG được ghi vào history/kích lượt trả lời - hành vi cũ giữ nguyên
    assert.deepEqual(await noiDungHistory(threadId), []);
  });

  it("tin isSelf THIẾU cliMsgId (payload lạ) -> không ghi vào registry, waitForCliMsgId vẫn hết giờ đúng như không có echo", async () => {
    await router.routeIncomingMessage(ACC, apiGia, SELF, {
      threadId: "thread-self-echo-2",
      type: ThreadType.User,
      isSelf: true,
      data: { content: "chào bạn", uidFrom: SELF, dName: "Bot", msgId: "m-echo-2", cliMsgId: "" },
    });

    assert.equal(await selfEcho.waitForCliMsgId(ACC, "m-echo-2", 50), undefined);
  });
});

describe("routeIncomingMessage - tin nhắn THOẠI ghi passive (group không @mention)", () => {
  it("vẫn được phiên âm trước khi vào history - KHÔNG kẹt lại ở \"[tin nhắn thoại]\" thô (đúng bug đã gặp thật)", async () => {
    // Đối chứng chính: đây là đường DUY NHẤT tin thoại passive đi qua
    // (`processBatch`/`transcribeBatchVoice` chỉ chạy ở nhánh có-trả-lời).
    // Agent mặc định của account test này chưa cấu hình STT - placeholder rõ
    // ràng chứng minh `transcribeBatchVoice` ĐÃ chạy (không phải chuỗi thô
    // "[tin nhắn thoại]" của describeForHistory khi voiceUrl chưa qua xử lý).
    const threadId = "thread-voice-passive";

    await router.routeIncomingMessage(ACC, apiGia, SELF, tinThoaiRaw(threadId, "https://z.vn/voice.m4a", "m-voice"));
    // Ghi row NGAY (đồng bộ) nhưng phiên âm + setMessageContent chạy async
    // ngay sau - đợi 1 nhịp cho promise nội bộ chạy xong.
    await sleep(50);

    const noiDung = await noiDungHistory(threadId);
    assert.equal(noiDung.length, 1);
    assert.match(noiDung[0]!, /chưa cấu hình Speech to Text/, "phải là placeholder đã qua transcribeBatchVoice, không phải chuỗi thô");
  });
});

function tinStickerRaw(threadId: string, id: number, msgId: string) {
  return {
    threadId,
    type: ThreadType.Group,
    isSelf: false,
    data: {
      msgType: "chat.sticker",
      content: { id, catId: 1, type: 1 },
      uidFrom: "user-1",
      dName: "Hải",
      msgId,
      cliMsgId: `c-${msgId}`,
    },
  };
}

describe("routeIncomingMessage - tin STICKER ghi passive (group không @mention)", () => {
  it("vẫn được tra nhãn chữ trước khi vào history - KHÔNG kẹt lại ở content thô {id,catId,type}, áp đúng bài học đã trả giá với voice/file", async () => {
    // Đối chứng chính: đây là ĐƯỜNG DUY NHẤT sticker passive đi qua
    // (`processBatch`/`resolveBatchStickers` chỉ chạy ở nhánh có-trả-lời).
    const threadId = "thread-sticker-passive";
    const apiCoSticker = {
      ...apiGia,
      getStickersDetail: async () => [{ text: "Haha", stickerUrl: "https://sticker.zalo.me/haha.png" }],
    } as unknown as API;

    await router.routeIncomingMessage(ACC, apiCoSticker, SELF, tinStickerRaw(threadId, 777, "m-sticker"));
    // Ghi row NGAY (đồng bộ) nhưng tra chi tiết + setMessageContent chạy async
    // ngay sau - đợi 1 nhịp cho promise nội bộ chạy xong.
    await sleep(50);

    const noiDung = await noiDungHistory(threadId);
    assert.equal(noiDung.length, 1);
    assert.match(noiDung[0]!, /Nhãn dán: Haha/, "phải là nhãn đã qua resolveBatchStickers, không phải content thô");
  });

  it("không tra được chi tiết (lỗi mạng) -> vẫn báo RÕ, không im lặng biến mất khỏi history", async () => {
    const threadId = "thread-sticker-loi";
    const apiLoi = {
      ...apiGia,
      getStickersDetail: async () => {
        throw new Error("mạng lỗi");
      },
    } as unknown as API;

    await router.routeIncomingMessage(ACC, apiLoi, SELF, tinStickerRaw(threadId, 888, "m-sticker-loi"));
    await sleep(50);

    const noiDung = await noiDungHistory(threadId);
    assert.equal(noiDung.length, 1);
    assert.match(noiDung[0]!, /Nhãn dán/, "vẫn phải có dấu vết sticker trong history dù tra lỗi");
  });
});
