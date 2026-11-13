// [2026-10-14 10:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B2 — client MoneyPrinter: upload/tạo/hỏi/tải/xoá, phân loại lỗi, trần cỡ tải, header khoá một lần
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { MoneyPrinterError, createMoneyPrinterClient, photoVideoEnabledFor } from "./moneyprinter-client.js";

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mpc-"));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function mk(handler: (c: Call) => Response | Promise<Response>, apiKey = "k".repeat(64)) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const c: Call = { method: String(init?.method ?? "GET"), url: String(url), headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)), body: init?.body };
    calls.push(c);
    return handler(c);
  }) as typeof fetch;
  return { client: createMoneyPrinterClient({ baseUrl: "http://127.0.0.1:8080", apiKey }, fetchImpl), calls };
}

describe("moneyprinter-client (S110-B2)", () => {
  it("photoVideoEnabledFor: auto theo khoá, on luôn bật, off luôn tắt", () => {
    assert.equal(photoVideoEnabledFor("auto", ""), false);
    assert.equal(photoVideoEnabledFor("auto", "  "), false);
    assert.equal(photoVideoEnabledFor("auto", "key"), true);
    assert.equal(photoVideoEnabledFor("on", ""), true);
    assert.equal(photoVideoEnabledFor("off", "key"), false);
  });

  it("ping: /ping không cần khoá, lỗi mạng ⇒ false", async () => {
    const ok = mk(() => json(200, "pong"));
    assert.equal(await ok.client.ping(), true);
    assert.equal(ok.calls[0]!.url, "http://127.0.0.1:8080/ping");
    const down = mk(() => { throw new TypeError("fetch failed"); });
    assert.equal(await down.client.ping(), false);
  });

  it("uploadMaterial: multipart field `file`, header x-api-key đúng MỘT lần, trả tên file; webp bị từ chối trước khi gọi mạng", async () => {
    const f = path.join(tmp, "a.jpg");
    fs.writeFileSync(f, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const { client, calls } = mk(() => json(200, { status: 200, message: "success", data: { file: "abc123.jpg" } }));
    assert.equal(await client.uploadMaterial(f), "abc123.jpg");
    assert.equal(calls[0]!.method, "POST");
    assert.equal(calls[0]!.url, "http://127.0.0.1:8080/api/v1/video_materials");
    assert.equal(calls[0]!.headers["x-api-key"], "k".repeat(64));
    assert.ok(calls[0]!.body instanceof FormData);
    assert.equal((calls[0]!.body as FormData).get("file") instanceof Blob, true);
    assert.equal(calls[0]!.headers["content-type"], undefined, "để fetch tự thêm boundary");
    const webp = path.join(tmp, "b.webp");
    fs.writeFileSync(webp, "x");
    await assert.rejects(() => client.uploadMaterial(webp), (e: unknown) => e instanceof MoneyPrinterError && e.code === "bad_request");
    assert.equal(calls.length, 1, "webp không gọi mạng");
  });

  it("createTask: JSON, trả task_id; thiếu task_id ⇒ server error", async () => {
    const { client, calls } = mk(() => json(200, { status: 200, data: { task_id: "t-1", params: {} } }));
    assert.equal(await client.createTask({ video_subject: "S" }), "t-1");
    assert.equal(calls[0]!.url, "http://127.0.0.1:8080/api/v1/videos");
    assert.equal(calls[0]!.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(String(calls[0]!.body)), { video_subject: "S" });
    const bad = mk(() => json(200, { data: {} }));
    await assert.rejects(() => bad.client.createTask({}), (e: unknown) => e instanceof MoneyPrinterError && e.code === "server");
  });

  it("phân loại lỗi HTTP: 401 · 429 · 404 · 413 · 5xx · 400; chỉ máy bận/tắt/5xx là retryable", async () => {
    const run = async (status: number) => {
      const { client } = mk(() => json(status, { message: "m" }));
      try { await client.createTask({}); } catch (e) { return e as MoneyPrinterError; }
      throw new Error("không ném");
    };
    const e401 = await run(401); assert.equal(e401.code, "unauthorized"); assert.equal(e401.retryable, false);
    const e429 = await run(429); assert.equal(e429.code, "queue_full"); assert.equal(e429.retryable, true);
    const e413 = await run(413); assert.equal(e413.code, "too_large"); assert.equal(e413.retryable, false);
    const e500 = await run(500); assert.equal(e500.code, "server"); assert.equal(e500.retryable, true);
    const e400 = await run(400); assert.equal(e400.code, "bad_request"); assert.equal(e400.retryable, false);
    assert.match(e400.message, /HTTP 400/);
  });

  it("lỗi mạng ⇒ unreachable (retryable); thông điệp lỗi không lộ thân phản hồi dài", async () => {
    const down = mk(() => { throw new TypeError("ECONNREFUSED 127.0.0.1:8080"); });
    await assert.rejects(() => down.client.createTask({}), (e: unknown) => e instanceof MoneyPrinterError && e.code === "unreachable" && e.retryable === true);
    const leaky = mk(() => json(500, { message: "x".repeat(500) + " /home/vibeyeuc/secret" }));
    await assert.rejects(() => leaky.client.createTask({}), (e: unknown) => e instanceof MoneyPrinterError && e.message.length < 200 && !/vibeyeuc/.test(e.message));
  });

  it("getTask: 404 ⇒ null (MoneyPrinter mất task); đọc state/progress/failed_stage/warnings; hasVideo theo videos[]", async () => {
    const lost = mk(() => json(404, { message: "task not found" }));
    assert.equal(await lost.client.getTask("t-1"), null);
    const ok = mk(() => json(200, { status: 200, data: { task_id: "t-1", state: 1, progress: 100, videos: ["http://x/tasks/t-1/final-1.mp4"], warnings: ["a", 5, "b"], failed_stage: null, error: null } }));
    assert.deepEqual(await ok.client.getTask("t-1"), { taskId: "t-1", state: 1, progress: 100, failedStage: "", error: "", warnings: ["a", "b"], hasVideo: true });
    const failed = mk(() => json(200, { data: { task_id: "t-1", state: -1, progress: 20, failed_stage: "materials", error: "no valid material" } }));
    const t = await failed.client.getTask("t-1");
    assert.equal(t?.state, -1);
    assert.equal(t?.failedStage, "materials");
    assert.equal(t?.hasVideo, false);
  });

  it("download: ghi file, trả số byte; Content-Length vượt trần ⇒ too_large không ghi; thân vượt trần giữa chừng ⇒ xoá file dở", async () => {
    const dest = path.join(tmp, "out", "v.mp4");
    const ok = mk(() => new Response(Buffer.alloc(1000, 7), { status: 200, headers: { "content-length": "1000" } }));
    assert.equal(await ok.client.download("t-1", dest, 5000), 1000);
    assert.equal(fs.statSync(dest).size, 1000);
    assert.equal(ok.calls[0]!.url, "http://127.0.0.1:8080/api/v1/download/t-1/final-1.mp4");

    const big = path.join(tmp, "out", "big.mp4");
    const declared = mk(() => new Response(Buffer.alloc(10), { status: 200, headers: { "content-length": "99999" } }));
    await assert.rejects(() => declared.client.download("t-1", big, 5000), (e: unknown) => e instanceof MoneyPrinterError && e.code === "too_large");
    assert.equal(fs.existsSync(big), false);

    const midway = path.join(tmp, "out", "mid.mp4");
    const chunked = mk(() => new Response(Buffer.alloc(9000, 1), { status: 200 })); // không có content-length đáng tin
    await assert.rejects(() => chunked.client.download("t-1", midway, 5000), (e: unknown) => e instanceof MoneyPrinterError && e.code === "too_large");
    assert.equal(fs.existsSync(midway), false, "không để file dở");
  });

  it("deleteTask: 404 coi như đã xoá; lỗi khác ném", async () => {
    const gone = mk(() => json(404, { message: "nf" }));
    await gone.client.deleteTask("t-1");
    assert.equal(gone.calls[0]!.method, "DELETE");
    const busy = mk(() => json(409, { message: "busy" }));
    await assert.rejects(() => busy.client.deleteTask("t-1"), (e: unknown) => e instanceof MoneyPrinterError && e.code === "bad_request");
  });

  it("không có khoá cấu hình ⇒ không gửi header x-api-key", async () => {
    const { client, calls } = mk(() => json(200, { data: { task_id: "t" } }), "");
    await client.createTask({});
    assert.equal(calls[0]!.headers["x-api-key"], undefined);
  });
});
