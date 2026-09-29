import { serve, type ServerType } from "@hono/node-server";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { buildWpApp } from "./app.js";
import { attachRealRuntime } from "./runtime.js";

const log = createLogger("wp-surface");

let server: ServerType | undefined;

/**
 * Mở bề mặt `/wp/*` trên `WP_SURFACE_HOST:WP_SURFACE_PORT` - mặc định loopback
 * (D-L38: Hub cùng máy gọi qua loopback; cell ở VPS khác đặt host = IP mạng
 * riêng). KHÔNG bao giờ ra tên miền công khai (Apache chặn `/wp`).
 * `CELL_SECRET` rỗng ⇒ không mở (bản cài đơn chủ).
 */
export async function startWpSurface(): Promise<void> {
  if (!env.CELL_SECRET) {
    log.info("CELL_SECRET trống - không mở bề mặt /wp/* (chạy như Libe đơn chủ)");
    return;
  }
  await attachRealRuntime();
  server = serve(
    { fetch: buildWpApp().fetch, port: env.WP_SURFACE_PORT, hostname: env.WP_SURFACE_HOST },
    (info) => log.info({ host: env.WP_SURFACE_HOST, port: info.port, cellId: env.CELL_ID }, "Bề mặt /wp/* sẵn sàng cho Hub"),
  );
}

export function stopWpSurface(): void {
  server?.close();
  server = undefined;
}
