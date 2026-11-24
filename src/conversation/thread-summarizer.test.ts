import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

// window = 5, trigger = 6 để test không phải bơm hàng chục tin
const WINDOW = 5;
const TRIGGER = 6;

let dataDir: string;
let history: typeof import("./history-store.js");
let threads: typeof import("./thread-store.js");
let summarizer: typeof import("./thread-summarizer.js");

before(async () => {
  dataDir = setupTestEnv({
    HISTORY_CONTEXT_LIMIT: String(WINDOW),
    SUMMARY_TRIGGER_MESSAGES: String(TRIGGER),
    HISTORY_MAX_MESSAGES_PER_THREAD: "500",
  });
  history = await import("./history-store.js");
  threads = await import("./thread-store.js");
  summarizer = await import("./thread-summarizer.js");
});

after(async () => {
  await history.closeHistoryStore();
  cleanupTestEnv(dataDir);
});

async function seedThread(threadId: string, count: number): Promise<void> {
  await threads.recordThreadActivity({
    accountId: "acc-1",
    threadId,
    threadType: 0,
    displayName: "Hải",
    lastSenderName: "Hải",
  });
  for (let i = 1; i <= count; i++) {
    await history.appendMessage("acc-1", threadId, { role: "user", content: `tin-${i}`, senderName: "Hải" });
  }
}

describe("thread-summarizer", () => {
  it("backlog = tin ngoài cửa sổ replay chưa được summary phủ", async () => {
    await seedThread("t-backlog", 12); // 12 tin, window 5 -> 7 tin ngoài window
    const { backlog } = await summarizer.collectSummaryBacklog("acc-1", "t-backlog");
    assert.equal(backlog.length, 7);
    assert.equal(backlog[0]!.content, "tin-1");
    assert.equal(backlog[6]!.content, "tin-7");
  });

  it("chưa đủ trigger thì không gọi LLM", async () => {
    await seedThread("t-it", WINDOW + 2); // backlog 2 < trigger 6
    let called = 0;
    const ran = await summarizer.maybeSummarizeThread("acc-1", "t-it", async () => {
      called++;
      return "summary";
    });
    assert.equal(ran, false);
    assert.equal(called, 0);
  });

  it("đủ trigger: gộp backlog vào summary, prompt chứa summary cũ + tin mới", async () => {
    await seedThread("t-gop", 12);
    await threads.setThreadSummary("acc-1", "t-gop", "Summary cũ: đã bàn về X", 0);

    let receivedPrompt = "";
    const ran = await summarizer.maybeSummarizeThread("acc-1", "t-gop", async (prompt) => {
      receivedPrompt = prompt;
      return "Summary mới sau khi gộp";
    });

    assert.equal(ran, true);
    assert.ok(receivedPrompt.includes("Summary cũ: đã bàn về X"));
    assert.ok(receivedPrompt.includes("tin-1"));
    assert.ok(receivedPrompt.includes("tin-7"));
    assert.ok(!receivedPrompt.includes("tin-8"), "tin trong window không được đem đi tóm tắt");

    const { summary, coversTo } = await threads.getThreadSummary("acc-1", "t-gop");
    assert.equal(summary, "Summary mới sau khi gộp");
    assert.ok(coversTo > 0);
  });

  it("lần sau chỉ gộp phần mới, không tóm tắt lại từ đầu", async () => {
    // t-gop đã covers tới tin-7; thêm 8 tin nữa -> backlog mới bắt đầu từ tin-8
    for (let i = 13; i <= 20; i++) {
      await history.appendMessage("acc-1", "t-gop", { role: "user", content: `tin-${i}`, senderName: "Hải" });
    }
    let receivedPrompt = "";
    const ran = await summarizer.maybeSummarizeThread("acc-1", "t-gop", async (prompt) => {
      receivedPrompt = prompt;
      return "Summary lần 2";
    });

    assert.equal(ran, true);
    assert.ok(!receivedPrompt.includes("tin-7\n"), "phần đã phủ không được gộp lại");
    assert.ok(receivedPrompt.includes("tin-8"));
    assert.ok(receivedPrompt.includes("Summary mới sau khi gộp"), "summary cũ phải là đầu vào");
  });

  it("LLM lỗi thì nuốt, không throw, summary giữ nguyên", async () => {
    const before = (await threads.getThreadSummary("acc-1", "t-gop")).summary;
    const ran = await summarizer.maybeSummarizeThread("acc-1", "t-gop", async () => {
      throw new Error("router chết");
    });
    assert.equal(ran, false);
    assert.equal((await threads.getThreadSummary("acc-1", "t-gop")).summary, before);
  });

  describe("fromScratch (Backup sâu) - không cộng dồn lên summary cuộn cũ", () => {
    it("collectSummaryBacklog({fromScratch:true}) bỏ qua oldSummary/coversTo đã lưu, backlog vẫn đúng biên window", async () => {
      // t-gop lúc này đã covers tới tin-15 (từ 2 lần gộp trước), summary "Summary lần 2"
      const binhThuong = await summarizer.collectSummaryBacklog("acc-1", "t-gop");
      assert.equal(binhThuong.oldSummary, "Summary lần 2");
      assert.ok(binhThuong.coversTo > 0);

      const tuDau = await summarizer.collectSummaryBacklog("acc-1", "t-gop", { fromScratch: true });
      assert.equal(tuDau.oldSummary, "");
      assert.equal(tuDau.coversTo, 0);
      // Biên trên (windowStart) không đổi: backlog vẫn dừng trước cửa sổ replay,
      // chỉ khác ở chỗ KHÔNG bị cắt bởi coversTo cũ - tin đầu tiên là tin-1
      assert.equal(tuDau.backlog[0]!.content, "tin-1");
      assert.ok(tuDau.backlog.length > binhThuong.backlog.length);
    });

    it("regenerateThreadSummaryFromScratch: backlog rỗng -> null", async () => {
      await seedThread("t-rong", WINDOW - 1); // toàn bộ tin còn nằm trong cửa sổ replay
      const result = await summarizer.regenerateThreadSummaryFromScratch("acc-1", "t-rong", async () => "x");
      assert.equal(result, null);
    });

    it("regenerateThreadSummaryFromScratch: prompt KHÔNG chứa oldSummary cũ, trả đúng coversTo", async () => {
      let receivedPrompt = "";
      const result = await summarizer.regenerateThreadSummaryFromScratch("acc-1", "t-gop", async (prompt) => {
        receivedPrompt = prompt;
        return "Summary từ đầu";
      });

      assert.ok(!receivedPrompt.includes("Summary lần 2"), "không được cộng dồn lên summary cuộn cũ");
      assert.ok(receivedPrompt.includes("tin-1"));
      assert.ok(result);
      assert.equal(result.summary, "Summary từ đầu");
      assert.ok(result.coversTo > 0);

      // KHÔNG tự ghi DB - summary lưu trong threads vẫn y nguyên
      assert.equal((await threads.getThreadSummary("acc-1", "t-gop")).summary, "Summary lần 2");
    });
  });
});

// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — khách 1-1: cùng MỘT lần gọi model sinh nhãn; tóm tắt lưu không mang nhãn; không móc ⇒ như cũ
describe("thread-summarizer · nhãn khách (S95-C6)", () => {
  it("có móc: prompt có 3 dòng mẫu, một lần gọi, nhãn ra móc, tóm tắt lưu sạch", async () => {
    await seedThread("t-nhan", 12);
    let calls = 0;
    let got: unknown = null;
    const ran = await summarizer.maybeSummarizeThread(
      "acc-1",
      "t-nhan",
      async (prompt) => {
        calls++;
        assert.match(prompt, /NHIET: nong\|am\|lanh/);
        return "Khách hỏi sữa cho bé.\nNHIET: am (55)\nCAM_XUC: trung_tinh\nY_DINH: mua sữa";
      },
      { record: async (s) => void (got = s) },
    );
    assert.equal(ran, true);
    assert.equal(calls, 1);
    assert.deepEqual(got, { nhiet: { value: "am", score: 55 }, cam_xuc: { value: "trung_tinh" }, y_dinh: { value: ["mua sữa"] } });
    assert.equal((await threads.getThreadSummary("acc-1", "t-nhan")).summary, "Khách hỏi sữa cho bé.");
  });
  it("không móc (chủ/nhóm/web) ⇒ prompt không có dòng nhãn", async () => {
    await seedThread("t-khong-nhan", 12);
    await summarizer.maybeSummarizeThread("acc-1", "t-khong-nhan", async (prompt) => {
      assert.doesNotMatch(prompt, /NHIET/);
      return "Tóm tắt";
    });
  });
});
