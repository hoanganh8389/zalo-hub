import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Bao lỗi 4 trường của BizCity (R-ERROR-UX, parity `wpActionRoutes.ts`):
 * `code/message/hint/help_code`, kèm `ok:false, success:false, error:code` để
 * client cũ (đọc `error`) và client mới (đọc `code`) đều hiểu.
 */
export function fail(c: Context, status: ContentfulStatusCode, code: string, message: string, hint = "") {
  return c.json(
    {
      ok: false,
      success: false,
      code,
      error: code,
      message,
      hint,
      help_code: status >= 500 ? "gateway_degraded" : code === "invalid_param" ? "invalid_param_generic" : `zalo_hub_${code}`,
    },
    status,
  );
}

/** Phiên bản cell - hiện ở health/qr-status như `bridge_version` của zca */
export const CELL_VERSION = "zalo-hub/0.80.0";
