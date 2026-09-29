import { serve } from "@hono/node-server";
import { buildMockHub, type MockHubOptions } from "../contracts/mocks/mock-hub/index.js";

/**
 * Chạy mock-hub trên cổng (P-2):
 *   MOCK_HUB_PORT=3990 MOCK_HUB_CELL_SECRET=mock-cell-secret pnpm mock:hub
 * Nút hỏng qua env lúc khởi động hoặc `PUT /__mock/options` lúc chạy:
 *   MOCK_HUB_FAIL_RATE=0.01            # 1% 502 ở /inbound
 *   MOCK_HUB_OUTAGE_SECONDS=120        # 503 trong 2 phút đầu
 *   MOCK_HUB_DENIED_KEYS=123:ai_disabled,124:key_inactive
 *   MOCK_HUB_TOOL_CALL=get_time        # trả tool_call khi request có tools
 * Trỏ cell vào đây: HUB_BASE_URL=http://127.0.0.1:3990/wp-json/bizcity/v1 CELL_SECRET=mock-cell-secret
 */
const port = Number(process.env.MOCK_HUB_PORT ?? 3990);
const deniedKeys: Record<string, string> = {};
for (const pair of (process.env.MOCK_HUB_DENIED_KEYS ?? "").split(",")) {
  const [k, reason] = pair.split(":").map((s) => s.trim());
  if (k) deniedKeys[k] = reason || "ai_disabled";
}
const outageSeconds = Number(process.env.MOCK_HUB_OUTAGE_SECONDS ?? 0);
const options: MockHubOptions = {
  cellSecret: process.env.MOCK_HUB_CELL_SECRET ?? "mock-cell-secret",
  failRate: Number(process.env.MOCK_HUB_FAIL_RATE ?? 0) || 0,
  ...(outageSeconds > 0 ? { outageUntil: Date.now() + outageSeconds * 1000 } : {}),
  deniedKeys,
  toolCall: process.env.MOCK_HUB_TOOL_CALL ? { name: process.env.MOCK_HUB_TOOL_CALL, arguments: { tz: "Asia/Ho_Chi_Minh" } } : null,
};
const hub = buildMockHub(options);

serve({ fetch: hub.app.fetch, port, hostname: process.env.MOCK_HUB_HOST ?? "127.0.0.1" }, (info) => {
  console.log(`mock-hub: http://${info.address}:${info.port}${options.basePath ?? "/wp-json/bizcity/v1"} (secret=${options.cellSecret}, failRate=${options.failRate}, denied=${JSON.stringify(deniedKeys)})`);
  console.log(`  GET /__mock/events · DELETE /__mock/events · PUT /__mock/options {"outageUntil":<ms>,"failRate":0.01,"deniedKeys":{"123":"ai_disabled"}}`);
});
