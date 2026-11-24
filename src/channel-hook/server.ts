import { serve, type ServerType } from "@hono/node-server";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { bizcityReplayChannelJournal } from "./channel-care-runner.js";
import { makeFbHookApp } from "./fb-hook-routes.js";

const log = createLogger("fb-hook");

let server: ServerType | undefined;

/**
 * PHASE-0.109 S109-O1/B8 — opens the customer-care webhook on `FB_HOOK_HOST:FB_HOOK_PORT` (loopback by default; Apache ProxyPass
 * `bizcity.vn/fb-hook/` -> here). Only a Hub-attached cell (CELL_SECRET) has channel connections, so without it nothing is opened.
 * Also replays the channel messages the batcher had journaled when the previous process stopped.
 */
// [2026-10-14 07:32 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-O1/B8
export async function startFbHook(): Promise<void> {
  if (!env.CELL_SECRET || env.FB_HOOK_PORT <= 0) return;
  server = serve({ fetch: makeFbHookApp().fetch, port: env.FB_HOOK_PORT, hostname: env.FB_HOOK_HOST }, (info) => log.info({ host: env.FB_HOOK_HOST, port: info.port }, "Cổng webhook kênh chăm sóc sẵn sàng"));
  await bizcityReplayChannelJournal().catch((err) => log.error({ err }, "Nạp lại journal kênh chăm sóc lỗi"));
}

export function stopFbHook(): void {
  server?.close();
  server = undefined;
}
