import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { cleanupTestEnv, setupTestEnv } from "../shared/test-env-setup.js";

let dataDir: string;
let sidecar: typeof import("./vision-sidecar.js");
let visionStore: typeof import("../config/runtime-vision-settings.js");
let descriptionStore: typeof import("../conversation/image-description-store.js");
let database: typeof import("../conversation/database.js");
let outbox: typeof import("../hub-sink/outbox-store.js");
let tenantRegistry: typeof import("../tenant/tenant-registry.js");

const TENANT = 321;
const ACC = "acc-vision-usage";

before(async () => {
  dataDir = setupTestEnv({ CELL_SECRET: "test-secret" });
  sidecar = await import("./vision-sidecar.js");
  visionStore = await import("../config/runtime-vision-settings.js");
  descriptionStore = await import("../conversation/image-description-store.js");
  database = await import("../conversation/database.js");
  outbox = await import("../hub-sink/outbox-store.js");
  tenantRegistry = await import("../tenant/tenant-registry.js");
  tenantRegistry.setTenantOf(ACC, TENANT);
});

async function visionEvents(): Promise<Record<string, unknown>[]> {
  const due = await outbox.listDueOutbox(new Date(Date.now() + 60_000).toISOString());
  return due.filter((r) => r.event === "llm_usage").map((r) => r.payload as Record<string, unknown>).filter((p) => p.purpose === "vision");
}

after(async () => {
  await database.closeDatabase();
  cleanupTestEnv(dataDir);
});

const IMG = { base64: "abc", mediaType: "image/jpeg" };

async function configureSidecar(): Promise<void> {
  await visionStore.updateVisionSettings({
    sidecarBaseUrl: "https://gemini.test/v1beta/openai",
    sidecarModel: "gemini-3.5-flash-lite",
    sidecarApiKey: "AIza-test",
  });
}

async function unconfigureSidecar(): Promise<void> {
  await visionStore.updateVisionSettings({ sidecarBaseUrl: "", sidecarModel: "", sidecarApiKey: "" });
}

describe("vision-sidecar", () => {
  it("chưa cấu hình sidecar: trả null, KHÔNG gọi model", async () => {
    await unconfigureSidecar();
    let calls = 0;
    const result = await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/x-0.jpg" }, async () => {
      calls++;
      return { text: "mô tả", truncated: false };
    });
    assert.equal(result, null);
    assert.equal(calls, 0);
  });

  it("mô tả thành công thì lưu cache; lần 2 đọc cache không gọi lại", async () => {
    await configureSidecar();
    let calls = 0;
    const call = async () => {
      calls++;
      return { text: "vé số Đà Lạt 123456", truncated: false };
    };

    const first = await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/ve-0.jpg" }, call);
    assert.equal(first, "vé số Đà Lạt 123456");
    assert.equal(await descriptionStore.getImageDescription("media/a/t/ve-0.jpg"), "vé số Đà Lạt 123456");

    const second = await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/ve-0.jpg" }, call);
    assert.equal(second, "vé số Đà Lạt 123456");
    assert.equal(calls, 1, "lần 2 phải trúng cache");
  });

  it("không có cacheKey (ảnh chưa persist) vẫn mô tả được, không ghi cache", async () => {
    await configureSidecar();
    const result = await sidecar.describeImage(IMG, async () => ({ text: "ảnh chụp hóa đơn", truncated: false }));
    assert.equal(result, "ảnh chụp hóa đơn");
  });

  it("sidecar ném lỗi (hết quota, chết mạng): trả null, không throw", async () => {
    await configureSidecar();
    const result = await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/err-0.jpg" }, async () => {
      throw new Error("429 quota exceeded");
    });
    assert.equal(result, null);
    assert.equal(await descriptionStore.getImageDescription("media/a/t/err-0.jpg"), null);
  });

  it("ensureDescriptionsFor: bỏ qua ảnh đã có mô tả + ảnh mất file, mô tả phần còn lại", async () => {
    await configureSidecar();
    await descriptionStore.saveImageDescription("media/a/t/cached.jpg", "đã có sẵn", "test");
    const described: string[] = [];

    await sidecar.ensureDescriptionsFor(
      ["media/a/t/cached.jpg", "media/a/t/moi.jpg", "media/a/t/mat-file.jpg"],
      (relPath) => (relPath === "media/a/t/mat-file.jpg" ? null : IMG),
      async () => {
        described.push("call");
        return { text: "mô tả mới", truncated: false };
      },
    );

    assert.equal(described.length, 1, "chỉ ảnh chưa có mô tả + còn file mới được gọi");
    assert.equal(await descriptionStore.getImageDescription("media/a/t/moi.jpg"), "mô tả mới");
    assert.equal(await descriptionStore.getImageDescription("media/a/t/cached.jpg"), "đã có sẵn");
  });

  it("testSidecar: chưa cấu hình thì ném lỗi có hướng dẫn", async () => {
    await unconfigureSidecar();
    await assert.rejects(() => sidecar.testSidecar(async () => ({ text: "ok", truncated: false })), /base URL \+ model \+ API key/);
  });

  it("askAboutImage: prompt chứa nguyên câu hỏi, KHÔNG cache (mỗi câu mỗi khác)", async () => {
    await configureSidecar();
    const prompts: string[] = [];
    const call = async (_s: unknown, _i: unknown, prompt: string) => {
      prompts.push(prompt);
      return { text: "2 con cá vàng", truncated: false };
    };

    const first = await sidecar.askAboutImage(IMG, "Đếm số cá màu vàng", call);
    const second = await sidecar.askAboutImage(IMG, "Đếm số cá màu vàng", call);
    assert.equal(first, "2 con cá vàng");
    assert.equal(second, "2 con cá vàng");
    assert.equal(prompts.length, 2, "câu hỏi tùy biến không được cache");
    assert.match(prompts[0]!, /Đếm số cá màu vàng/);
    assert.match(prompts[0]!, /không suy diễn/);
  });

  it("askAboutImage: chưa cấu hình sidecar thì ném lỗi (tool tự diễn giải cho model)", async () => {
    await unconfigureSidecar();
    await assert.rejects(
      () => sidecar.askAboutImage(IMG, "đếm cá", async () => ({ text: "x", truncated: false })),
      /base URL \+ model \+ API key/,
    );
  });

  it("describeImage truyền đúng prompt mô tả cố định (chép nguyên văn chữ + số)", async () => {
    await configureSidecar();
    let receivedPrompt = "";
    await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/prompt-check.jpg" }, async (_s, _i, prompt) => {
      receivedPrompt = prompt;
      return { text: "mô tả", truncated: false };
    });
    assert.match(receivedPrompt, /NGUYÊN VĂN/);
  });

  it("mô tả BỊ CẮT: vẫn dùng cho lượt này nhưng TUYỆT ĐỐI không cache", async () => {
    await configureSidecar();
    let calls = 0;
    const call = async () => {
      calls++;
      return { text: "vé số Đà Lạt 1234", truncated: true };
    };

    const first = await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/cut-0.jpg" }, call);
    assert.equal(first, "vé số Đà Lạt 1234", "mô tả cụt vẫn dùng được - có còn hơn không");
    assert.equal(
      await descriptionStore.getImageDescription("media/a/t/cut-0.jpg"),
      null,
      "bản cụt mà cache thì nó sống vĩnh viễn, mọi lượt sau đọc phải nó",
    );

    // Lần sau gọi lại vì không có cache -> có cơ hội lấy được bản đầy đủ
    await sidecar.describeImage({ ...IMG, cacheKey: "media/a/t/cut-0.jpg" }, call);
    assert.equal(calls, 2, "không cache thì lượt sau phải gọi lại");
  });

  it("askAboutImage bị cắt: nói thật cho model biết phần sau còn thiếu", async () => {
    await configureSidecar();
    const answer = await sidecar.askAboutImage(IMG, "liệt kê hết", async () => ({
      text: "Có 3 mục: A, B",
      truncated: true,
    }));
    assert.match(answer, /Có 3 mục: A, B/);
    assert.match(answer, /bị cắt vì quá dài/, "model phải biết dữ liệu chưa đủ để đừng kết luận chắc nịch");
  });

  it("pruneExpiredImageDescriptions xóa mô tả cũ, GIỮ mô tả mới", async () => {
    // Lùi ngày bằng SQL thay vì dựa vào thời gian trôi: bản cũ gọi retention 0
    // rồi kỳ vọng "vài ms đã qua là đủ cũ", nhưng phép so là `created_at <
    // cutoff` CHẶT và cả hai mốc đều chính xác tới mili-giây - ghi với dọn rơi
    // vào cùng một mili-giây là row sống sót. Test đổ ~1/10 lần chạy vì thế.
    // Đây thuần túy là lỗi của test: chạy thật retention là 7 ngày.
    await descriptionStore.saveImageDescription("media/a/t/cu.jpg", "mô tả cũ", "test");
    await descriptionStore.saveImageDescription("media/a/t/moi.jpg", "mô tả mới", "test");

    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    await database
      .getDb()
      .run("UPDATE image_descriptions SET created_at = ? WHERE rel_path = ?", [tenDaysAgo, "media/a/t/cu.jpg"]);

    const removed = await descriptionStore.pruneExpiredImageDescriptions(7);

    assert.equal(removed, 1, "chỉ được xóa đúng row quá hạn");
    assert.equal(await descriptionStore.getImageDescription("media/a/t/cu.jpg"), null, "mô tả 10 ngày tuổi phải bị dọn");
    assert.equal(
      await descriptionStore.getImageDescription("media/a/t/moi.jpg"),
      "mô tả mới",
      "mô tả còn hạn phải được GIỮ - vế này bản cũ hứa trong tên nhưng không hề kiểm",
    );
  });

  describe("ghi usage purpose=vision (Z4.7b, S85-A6)", () => {
    it("askAboutImage có identity + usage trả về ⇒ 1 event llm_usage purpose=vision, đúng model/cost", async () => {
      await configureSidecar();
      const answer = await sidecar.askAboutImage(
        IMG,
        "đếm cá",
        async () => ({ text: "3 con cá", truncated: false, usage: { cost_usd: 0.0021, prompt_tokens: 900, completion_tokens: 40, cached_tokens: 0, reasoning_tokens: 0 } }),
        { tenantId: TENANT, accountId: ACC, turnId: 777 },
      );
      assert.equal(answer, "3 con cá");

      const events = (await visionEvents()).filter((p) => p.request_id === `zh-${TENANT}-${ACC}-777-0-vision-1`);
      assert.equal(events.length, 1);
      assert.equal(events[0]!.model, "gemini-3.5-flash-lite");
      assert.equal(events[0]!.cost_usd, 0.0021);
      assert.equal(events[0]!.provider, "vision_sidecar");
      assert.equal(events[0]!.is_error, false);
    });

    it("askAboutImage lỗi + có identity ⇒ vẫn ghi 1 event, is_error=true, cost 0 - rồi ném lại lỗi gốc", async () => {
      await configureSidecar();
      await assert.rejects(
        () =>
          sidecar.askAboutImage(
            IMG,
            "đếm cá",
            async () => {
              throw new Error("429 quota exceeded");
            },
            { tenantId: TENANT, accountId: ACC, turnId: 778 },
          ),
        /429 quota exceeded/,
      );
      const events = (await visionEvents()).filter((p) => p.request_id === `zh-${TENANT}-${ACC}-778-0-vision-1`);
      assert.equal(events.length, 1);
      assert.equal(events[0]!.is_error, true);
    });

    it("describeImage có identity ⇒ ghi usage; cache hit lần 2 KHÔNG ghi thêm event", async () => {
      await configureSidecar();
      const first = await sidecar.describeImage(
        { ...IMG, cacheKey: "media/vision-usage/t/a-0.jpg" },
        async () => ({ text: "mô tả A", truncated: false, usage: { cost_usd: 0.0005, prompt_tokens: 500, completion_tokens: 20, cached_tokens: 0, reasoning_tokens: 0 } }),
        { tenantId: TENANT, accountId: ACC, turnId: 779 },
      );
      assert.equal(first, "mô tả A");
      const afterFirst = (await visionEvents()).filter((p) => p.request_id === `zh-${TENANT}-${ACC}-779-0-vision-1`);
      assert.equal(afterFirst.length, 1);

      // Lần 2 trúng cache - KHÔNG gọi provider, KHÔNG ghi thêm usage nào
      await sidecar.describeImage(
        { ...IMG, cacheKey: "media/vision-usage/t/a-0.jpg" },
        async () => ({ text: "KHÔNG ĐƯỢC gọi lại", truncated: false }),
        { tenantId: TENANT, accountId: ACC, turnId: 780 },
      );
      const afterSecond = (await visionEvents()).filter((p) => p.request_id === `zh-${TENANT}-${ACC}-780-0-vision-1`);
      assert.equal(afterSecond.length, 0, "cache hit không gọi provider nên không có usage để ghi");
    });

    it("không truyền identity (ensureDescriptionsFor ambient, chủ cell, test cũ) ⇒ không ghi event nào", async () => {
      await configureSidecar();
      const before = (await visionEvents()).length;
      await sidecar.describeImage(
        { ...IMG, cacheKey: "media/vision-usage/t/no-identity-0.jpg" },
        async () => ({ text: "mô tả", truncated: false, usage: { cost_usd: 0.01, prompt_tokens: 1, completion_tokens: 1, cached_tokens: 0, reasoning_tokens: 0 } }),
      );
      const after = (await visionEvents()).length;
      assert.equal(after, before, "không identity = không biết ghi cho ai, phải im lặng bỏ qua");
    });
  });
});
