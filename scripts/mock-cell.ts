import { serve } from "@hono/node-server";
import { buildMockCell } from "../contracts/mocks/mock-cell/index.js";

/**
 * Chạy mock-cell trên cổng (P-2, Track B):
 *   MOCK_CELL_PORT=3991 MOCK_CELL_SECRET=mock-cell-secret pnpm mock:cell
 * Đăng ký vào Hub dev:
 *   wp bizcity zalo-hub cells add zh-mock-1 --base_url=http://127.0.0.1:3991 --secret=mock-cell-secret --region=hn --capacity=50
 */
const port = Number(process.env.MOCK_CELL_PORT ?? 3991);
const cell = buildMockCell({
  cellSecret: process.env.MOCK_CELL_SECRET ?? "mock-cell-secret",
  cellId: process.env.MOCK_CELL_ID ?? "zh-mock-1",
  qrPollsToConnect: Number(process.env.MOCK_CELL_QR_POLLS ?? 3) || 3,
});

serve({ fetch: cell.app.fetch, port, hostname: process.env.MOCK_CELL_HOST ?? "127.0.0.1" }, (info) => {
  console.log(`mock-cell: http://${info.address}:${info.port}/wp/health (secret=${cell.options.cellSecret}, cell_id=${cell.options.cellId})`);
});
