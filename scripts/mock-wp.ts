import { serve } from "@hono/node-server";
import { buildMockWp } from "../contracts/mocks/mock-wp/index.js";

/**
 * Chạy mock-wp trên cổng (P-2): site WP giả nhận callback Hub relay.
 *   MOCK_WP_PORT=3992 MOCK_WP_CALLBACK_TOKEN=<token> pnpm mock:wp
 * Token rỗng = nhận mọi Bearer. Đọc lại: GET /received · xoá: DELETE /received.
 * callback_url cho account: http://127.0.0.1:3992/wp-json/bizcity-channel/v1/zalo-bridge/inbound
 */
const port = Number(process.env.MOCK_WP_PORT ?? 3992);
const wp = buildMockWp({ callbackToken: process.env.MOCK_WP_CALLBACK_TOKEN || undefined });

serve({ fetch: wp.app.fetch, port, hostname: process.env.MOCK_WP_HOST ?? "127.0.0.1" }, (info) => {
  console.log(`mock-wp: http://${info.address}:${info.port}${wp.options.basePath}/inbound (token=${wp.options.callbackToken ? "required" : "any"}) · GET/DELETE /received`);
});
