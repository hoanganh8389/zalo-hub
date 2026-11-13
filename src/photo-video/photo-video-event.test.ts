// [2026-10-14 09:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.110 S110-B8 — cell_output_ready@1: khớp fixture, lưu + xếp event một lần, tenant 0 không phát, link ổn định
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { taaDir } from "../../contracts/checksum.js";
import { toCellOutput } from "../agent/cell-chat/cell-output.js";
import type { CellOutputReadyEvent } from "../hub-sink/events.js";
import { buildCellOutputReady, cellOutputReadyKey, syncVideoToWeb, videoLinkOf, webSyncEnabled, type WebSyncDeps } from "./photo-video-event.js";

type Json = Record<string, unknown>;
const fixture = JSON.parse(fs.readFileSync(path.join(taaDir(), "cell-output-ready.json"), "utf8")) as Json;
const fxBody = (fixture.request as Json).body as Json;

describe("photo-video-event (S110-B8)", () => {
  it("buildCellOutputReady khớp từng trường của fixture taa/cell-output-ready.json", () => {
    const fxFile = (fxBody.files as Json[])[0]!;
    const out = toCellOutput(
      { mediaId: String(fxFile.media_id), name: String(fxFile.name), mime: String(fxFile.mime), bytes: Number(fxFile.bytes), expiresAt: Date.parse(String(fxFile.expires_at)) },
      { traceId: String(fxBody.trace_id), sessionId: "", via: "zalo" },
    );
    const ev = buildCellOutputReady({ tenantId: 7, accountId: String(fxBody.account_id), traceId: String(fxBody.trace_id), jobId: String(fxBody.job_id), files: [out] });
    assert.deepEqual(ev, fxBody, "event cell sinh ra phải đúng từng byte với thân request của fixture (Hub/site test dùng cùng file)");
  });

  it("khoá idempotency có tiền tố cor: + tenant + job", () => {
    assert.equal(cellOutputReadyKey(7, "pv_x"), "cor:7:pv_x");
  });

  const base = { tenantId: 7, accountId: "100001", userHash: "h".repeat(64), traceId: "01TRACE", jobId: "pv_abc", filePath: "/tmp/v.mp4", fileName: "video.mp4", bytes: 1234 };
  const mkDeps = (over: Partial<WebSyncDeps> = {}): { deps: WebSyncDeps; enq: CellOutputReadyEvent[]; kicks: number[] } => {
    const enq: CellOutputReadyEvent[] = [];
    const kicks: number[] = [];
    const deps: WebSyncDeps = {
      save: async () => ({ mediaId: "cm_0123456789abcdef01234567", expiresAt: Date.UTC(2026, 9, 21), bytes: 1234 }),
      enqueue: async (_t, _a, ev) => { enq.push(ev); return 1; },
      hubEnabled: () => true,
      kick: () => { kicks.push(1); },
      ...over,
    };
    return { deps, enq, kicks };
  };

  it("lưu + xếp đúng MỘT event, đánh thức outbox, trả mediaId", async () => {
    const { deps, enq, kicks } = mkDeps();
    const r = await syncVideoToWeb(base, deps, "on");
    assert.deepEqual(r, { ok: true, mediaId: "cm_0123456789abcdef01234567", bytes: 1234 });
    assert.equal(enq.length, 1);
    assert.equal(enq[0]!.files[0]!.media_id, "cm_0123456789abcdef01234567");
    assert.equal(enq[0]!.files[0]!.kind, "video");
    assert.equal(enq[0]!.files[0]!.via, "zalo");
    assert.equal(enq[0]!.idempotency_key, "cor:7:pv_abc");
    assert.equal(kicks.length, 1);
  });

  it("tenant 0 / Hub tắt ⇒ không lưu, không event", async () => {
    let saved = 0;
    const { deps, enq } = mkDeps({ save: async () => { saved++; return { mediaId: "cm_x", expiresAt: 0, bytes: 0 }; } });
    assert.deepEqual(await syncVideoToWeb({ ...base, tenantId: 0 }, deps, "on"), { ok: false, reason: "tenant_zero" });
    assert.deepEqual(await syncVideoToWeb(base, { ...deps, hubEnabled: () => false }, "on"), { ok: false, reason: "tenant_zero" });
    assert.equal(saved, 0);
    assert.equal(enq.length, 0);
  });

  it("cờ off ⇒ không làm gì; file quá 50 MB ⇒ too_large; lưu lỗi ⇒ save_failed (không ném)", async () => {
    const { deps, enq } = mkDeps();
    assert.deepEqual(await syncVideoToWeb(base, deps, "off"), { ok: false, reason: "off" });
    assert.deepEqual(await syncVideoToWeb({ ...base, bytes: 60 * 1024 * 1024 }, deps, "on"), { ok: false, reason: "too_large" });
    const bad = mkDeps({ save: async () => { throw new Error("disk full"); } });
    assert.deepEqual(await syncVideoToWeb(base, bad.deps, "on"), { ok: false, reason: "save_failed" });
    assert.equal(enq.length + bad.enq.length, 0);
  });

  it("outbox lỗi ⇒ enqueue_failed, không ném (video đã gửi Zalo rồi)", async () => {
    const { deps } = mkDeps({ enqueue: async () => { throw new Error("db down"); } });
    assert.deepEqual(await syncVideoToWeb(base, deps, "on"), { ok: false, reason: "enqueue_failed" });
  });

  it("webSyncEnabled", () => {
    assert.equal(webSyncEnabled("auto"), true);
    assert.equal(webSyncEnabled("on"), true);
    assert.equal(webSyncEnabled("off"), false);
  });

  it("videoLinkOf: https + host hợp lệ + cm_ 24 hex; còn lại null", () => {
    assert.equal(videoLinkOf("https://shop.example.vn", "cm_0123456789abcdef01234567"), "https://shop.example.vn/wp-json/bizcity-twin/v1/outputs/cm_0123456789abcdef01234567/go");
    assert.equal(videoLinkOf("https://shop.example.vn/wp-json/x?y=1", "cm_0123456789abcdef01234567"), "https://shop.example.vn/wp-json/bizcity-twin/v1/outputs/cm_0123456789abcdef01234567/go", "chỉ lấy host");
    assert.equal(videoLinkOf("http://shop.example.vn", "cm_0123456789abcdef01234567"), null, "không http");
    assert.equal(videoLinkOf("", "cm_0123456789abcdef01234567"), null);
    assert.equal(videoLinkOf("https://localhost", "cm_0123456789abcdef01234567"), null, "host không có dấu chấm");
    assert.equal(videoLinkOf("https://shop.example.vn", "cm_BAD"), null);
    assert.equal(videoLinkOf("https://shop.example.vn", "../etc/passwd"), null);
  });
});
