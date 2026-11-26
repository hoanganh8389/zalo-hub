import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";

/**
 * [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — "máy kết nối gọn" được KIỂM bằng đồ thị import thật (esbuild bundle của src/connector/main.ts):
 * không một tệp trợ lý / agent / LLM / MCP / harness / bảng điều khiển / Hub nào vào image — không phải "tắt bằng cờ" (25-KET-NOI-KENH KN-3, D-KN-7).
 * Ngoại lệ được phép (dữ liệu / hằng số, không có phần chạy): ghi rõ lý do bên dưới. Thêm import kéo agent vào ⇒ test này đỏ.
 */
const require_ = createRequire(createRequire(import.meta.url).resolve("tsx"));
type Esbuild = { build: (o: Record<string, unknown>) => Promise<{ metafile: { inputs: Record<string, unknown> } }> }; // esbuild đi kèm tsx (không phải phụ thuộc trực tiếp)
const esbuild = require_("esbuild") as Esbuild;

const FORBIDDEN = [
  "src/agent/", "src/llm-gateway/", "src/harness/", "src/jobs/", "src/skills/", "src/executors/", "src/brain-api/", "src/music/", "src/video/",
  "src/photo-video/", "src/meeting/", "src/voice/", "src/documents/", "src/sheets/", "src/link-learn/", "src/images/", "src/conversation/",
  "src/scheduler/", "src/server/", "src/wp-surface/routes/", "src/hub-sink/hub-sink.ts", "src/composio/", "src/brain-core/", "src/zalo/incoming-message-router.ts",
  "src/zalo/account-manager.ts", "src/facebook/fb-inbound.ts",
];
const ALLOWED = new Set([
  "src/composio/composio-defaults.ts", // hằng số mặc định mà config/env.ts đọc — không gọi Composio
  "src/brain-core/presence/presence-store.ts", // account-store ghi mốc hiện diện của số — một bảng, không có lượt AI
  "src/scheduler/proactive-send-counter-store.ts", // bảng đếm lượt tra SĐT / ngày (trần của lookupPhoneOnZalo) — chỉ kho dữ liệu, không chạy lịch
]);

describe("zalo-hub-connector: đồ thị import (máy kết nối gọn)", () => {
  it("không kéo trợ lý / agent / LLM / Hub; ít tệp", async () => {
    const r = await esbuild.build({ entryPoints: ["src/connector/main.ts"], bundle: true, platform: "node", format: "esm", write: false, metafile: true, packages: "external", logLevel: "silent" });
    const files = Object.keys(r.metafile.inputs).filter((f) => f.startsWith("src/"));
    const bad = files.filter((f) => !ALLOWED.has(f) && FORBIDDEN.some((p) => f.startsWith(p)));
    assert.deepEqual(bad, [], `máy kết nối kéo vào: ${bad.join(", ")}`);
    assert.ok(files.length < 150, `máy kết nối phình to: ${files.length} tệp`);
  });
});
