// [2026-11-26 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-12 (K4) — điểm vào của máy kết nối gọn `zalo-hub-connector` cho Open CRM Tự cài.
// CHỈ phần kênh: CSDL, phiên Zalo, tin vào ⇒ touch ⇒ Cake, lệnh từ Cake. KHÔNG trợ lý / agent / LLM / MCP / harness / bảng điều khiển / Hub —
// không import (kiểm bằng connector-graph.test.ts trên đồ thị import thật, không phải "tắt bằng cờ").
//   CAKE_URL, CAKE_CONNECTOR_KEY, CAKE_CONNECTOR_SECRET, CREDENTIALS_ENCRYPTION_KEY (mã hoá cookie Zalo khi lưu) — open-setup sinh sẵn · CONNECTOR_PORT (mặc định 3901) · DATA_DIR như cell.
import { serve } from "@hono/node-server";
import { closeDatabase, initDatabase } from "../db/index.js";
import { createLogger } from "../shared/logger.js";
import { startAll, stopAll } from "./accounts.js";
import { startFb, stopFb } from "./fb.js"; // [2026-11-26 10:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 W4b-2
import { cakeTarget, startCakeWorker, stopCakeWorker } from "./cake-sink.js";
import { buildConnectorApp } from "./server.js";

const log = createLogger("connector");
const target = cakeTarget(); // thiếu cấu hình ⇒ dừng ngay, không chạy nửa vời
await initDatabase();
const port = Number(process.env.CONNECTOR_PORT ?? 3901);
const server = serve({ fetch: buildConnectorApp(target).fetch, port, hostname: "0.0.0.0" });
startCakeWorker(target);
await startAll();
await startFb(); // sau Zalo; lỗi từng nick riêng, không chặn Zalo
log.info({ port }, "zalo-hub-connector sẵn sàng (Tự cài · chỉ kênh)");

const stop = async () => { stopAll(); await stopFb(); stopCakeWorker(); server.close(); await closeDatabase(); process.exit(0); };
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
