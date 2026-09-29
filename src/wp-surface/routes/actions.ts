import { Hono } from "hono";
import { ThreadType } from "zca-js";
import { audit } from "../../tenant/audit-log.js";
import { incCounter } from "../../shared/metrics.js";
import { CELL_VERSION, fail } from "../errors.js";
import { accountOfTenant, notFoundAccount, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";
import { ACTION_SPECS, ActionError, REACTION_KEYS, parseActionParams, runZaloAction } from "../zalo-actions.js";

/**
 * 1c-7 · `GET /wp/actions` (quảng bá năng lực) và
 * `POST /wp/accounts/:id/actions/:action` - parity `wpActionRoutes.ts` của zca.
 */

const THREAD_ID_RE = /^\d{3,32}$/;

function providerBucket(err: unknown): string {
  const m = err instanceof Error ? err.message.toLowerCase() : "";
  if (/permission|forbidden|not admin|không có quyền/.test(m)) return "permission_denied";
  if (/timeout|timed out|aborted/.test(m)) return "timeout";
  if (/invalid|tham số/.test(m)) return "invalid_request";
  return "provider_exception";
}

export const actionRoutes = new Hono<WpEnv>()
  .get("/actions", (c) =>
    c.json({
      ok: true,
      success: true,
      version: CELL_VERSION,
      actions: Object.entries(ACTION_SPECS).map(([name, spec]) => ({ name, scope: spec.scope, destructive: spec.destructive })),
      reactions: REACTION_KEYS,
    }),
  )

  .post("/accounts/:id/actions/:action", async (c) => {
    const t = c.get("tenant");
    const name = String(c.req.param("action") ?? "");
    const spec = Object.prototype.hasOwnProperty.call(ACTION_SPECS, name) ? ACTION_SPECS[name] : undefined;
    if (!spec) return fail(c, 404, "unknown_action", `unknown action: ${name}`, "GET /wp/actions lists what this cell supports.");
    const acc = await accountOfTenant(c, c.req.param("id"));
    if (!acc) return notFoundAccount(c);

    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    let target: { threadId: string; kind: ThreadType };
    if (spec.scope === "thread") {
      const threadId = String(body.thread_id ?? "").trim();
      if (!THREAD_ID_RE.test(threadId)) return fail(c, 400, "invalid_param", "thread_id is required");
      target = { threadId, kind: String(body.thread_kind ?? "user") === "group" ? ThreadType.Group : ThreadType.User };
    } else if (spec.scope === "group") {
      const groupId = String(body.group_id ?? body.thread_id ?? "").trim();
      if (!THREAD_ID_RE.test(groupId)) return fail(c, 400, "invalid_param", "group_id is required");
      target = { threadId: groupId, kind: ThreadType.Group };
    } else {
      target = { threadId: "account", kind: ThreadType.User };
    }

    let params: Record<string, unknown>;
    try {
      params = parseActionParams(name, body);
    } catch (err) {
      if (err instanceof ActionError) return fail(c, err.httpStatus, err.code, err.message);
      throw err;
    }

    const api = wpRuntime().getRunningAccountApi(acc.id);
    if (!api) return fail(c, 409, "no_session", "the Zalo session is not connected", "Scan the QR code again for this number.");

    try {
      const result = await runZaloAction(api, name, params, target);
      if (spec.destructive) {
        await audit({ tenantId: t.keyId, accountId: acc.id, action: `zalo.${name}`, detail: { target: target.threadId }, requestId: t.requestId });
      }
      incCounter("zalohub_actions_total", { tenant: t.keyId, action: name, result: "ok" });
      return c.json({ ok: true, success: true, action: name, ...result });
    } catch (err) {
      if (err instanceof ActionError) return fail(c, err.httpStatus, err.code, err.message);
      const bucket = providerBucket(err);
      incCounter("zalohub_actions_total", { tenant: t.keyId, action: name, result: bucket });
      incCounter("zalohub_zalo_errors_total", { tenant: t.keyId, op: name });
      return fail(
        c,
        502,
        bucket,
        `Zalo rejected the action: ${err instanceof Error ? err.message.slice(0, 200) : "unknown error"}`,
        bucket === "permission_denied" ? "The Zalo account must be the group owner/deputy for this action." : "",
      );
    }
  });
