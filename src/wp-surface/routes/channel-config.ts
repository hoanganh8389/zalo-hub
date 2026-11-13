// @axis twin-agent-axis@1 surface channel
import { Hono } from "hono";
import { z } from "zod";
import { channelAxisOf } from "../../agent/channel-turn.js";
import { listAvailableTools } from "../../agent/tools/tool-registry.js";
import { bizcityChannelToolRows } from "../../channel-hook/channel-tool-groups.js";
import {
  bizcityConnectionView,
  bizcityDeleteConnection,
  bizcityGetConnection,
  bizcityListConnections,
  bizcityListRoutes,
  bizcityNewRouteId,
  bizcityPutConnection,
  bizcityPutRoute,
  bizcityRouteIdOk,
  MESSENGER,
  SHARED_ROUTE_ID,
} from "../../channel-hook/channel-store.js";
import { bizcityNotifyCustomer, notifySchema } from "../../channel-hook/channel-notify.js";
import { bizcityRelayUrlOk } from "../../channel-hook/fb-comment-relay.js";
import { bizcityGraphWhoAmI } from "../../channel-hook/fb-graph.js";
import { bizcityFbToInbound } from "../../channel-hook/fb-webhook-parse.js";
import { bizcityListTrace, bizcityTraceHealth } from "../../channel-hook/channel-trace-store.js";
import { getAccount } from "../../config/account-store.js";
import { getAgent } from "../../config/agent-store.js";
import { bindWebHomeKnowledge, ensureTenantGuruAgent, ensureWebHomeAccount } from "../../conversation/web-home-store.js";
import { fail } from "../errors.js";
import type { WpEnv } from "../middleware.js";

/**
 * PHASE-0.109 S109-B13/B14 — `channel-config@1`: the Hub (signed with the cell secret, tenant by `X-BizCity-Key-Id`) tells the cell which
 * Meta pages answer for the tenant, with which Guru, which tools, and the secrets the cell needs to verify Meta and call Graph.
 *
 *   PUT  /wp/channel/config              upsert one route (a Meta app) and/or pages; remove pages
 *   GET  /wp/channel/config              what the cell holds (booleans for secrets, never a value)
 *   GET  /wp/channel/tools?channel_ref=  the built-in tools that can reach a customer turn of this page, on / off / locked (S109-B14)
 *   GET  /wp/channel/preflight?channel_ref=  checks the setup screen shows (token works, Meta reached us, Guru reaches the cell)
 *
 * A secret in a PUT body is stored encrypted and is never returned. A page already bound to another tenant is refused 409 `channel_taken`.
 */
// [2026-10-14 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B13/B14

export const CHANNEL_CONFIG_CONTRACT_RE = /^channel-config@1\.\d+\.\d+$/;

const pageId = z.string().regex(/^[0-9]{5,30}$/);
const toolKey = z.string().regex(/^[a-z0-9_]{1,64}$/);

const routeSchema = z.object({
  route_id: z.string().refine(bizcityRouteIdOk, "route_id không hợp lệ").optional(),
  source: z.enum(["hub", "own"]),
  app_secret: z.string().min(8).max(200).optional(),
  verify_token: z.string().min(8).max(200).optional(),
  /** S109-L27: https URL the cell hands this app's comments back to; "" clears it */
  relay_url: z.string().max(300).refine((u) => u === "" || bizcityRelayUrlOk(u), "relay_url phải là https công khai").optional(),
});

const connectionSchema = z.object({
  platform: z.literal(MESSENGER),
  channel_ref: pageId,
  route_id: z.string().refine(bizcityRouteIdOk, "route_id không hợp lệ").default(SHARED_ROUTE_ID),
  enabled: z.boolean().default(true),
  guru_id: z.number().int().min(0).max(2_000_000_000).default(0),
  /** null / absent = nobody chose -> preset "Chăm khách"; an array (even empty) = the page owner's choice */
  tools_off: z.array(toolKey).max(200).nullable().default(null),
  /** undefined = keep, null = clear, string = replace */
  page_token: z.string().min(10).max(1000).nullable().optional(),
});

export const channelConfigSchema = z.object({
  contract: z.string().regex(CHANNEL_CONFIG_CONTRACT_RE),
  route: routeSchema.optional(),
  connections: z.array(connectionSchema).max(100).default([]),
  remove: z.array(z.object({ platform: z.literal(MESSENGER), channel_ref: pageId })).max(100).default([]),
});

export type ChannelConfigBody = z.infer<typeof channelConfigSchema>;

/** Tool keys that can reach a customer turn of ONE page of this tenant (the cell's own filters: customer role, no Zalo session, tenant plan, the Guru's off list) */
export async function bizcityAvailableChannelTools(keyId: number, channelRef: string): Promise<string[]> {
  const conn = await bizcityGetConnection(MESSENGER, channelRef);
  if (!conn || conn.tenantId !== keyId) return [];
  const home = await ensureWebHomeAccount(keyId);
  const agentId = await ensureTenantGuruAgent(keyId, conn.guruId);
  const account = (await getAccount(home.id)) ?? home;
  const agent = agentId ? await getAgent(agentId) : null;
  if (!agent) return [];
  // the axis of a customer turn on this channel, built by the same function the turn uses (no second copy of the rule)
  const probe = bizcityFbToInbound({ pageId: channelRef, psid: "0", mid: "probe", at: Date.now(), text: "x", imageUrls: [] }, keyId);
  const axis = channelAxisOf(probe, account, "customer");
  return listAvailableTools({ agent, account }, { axis, noZalo: true }).map((d) => d.key);
}

export const channelConfigRoutes = new Hono<WpEnv>();

channelConfigRoutes.put("/channel/config", async (c) => {
  const keyId = c.get("tenant").keyId;
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return fail(c, 400, "invalid_param", "Body không phải JSON", "Gửi channel-config@1 dạng JSON.");
  }
  const parsed = channelConfigSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(c, 400, "invalid_param", "Body channel-config@1 không hợp lệ", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const body = parsed.data;

  let routeId: string | null = null;
  if (body.route) {
    routeId = body.route.route_id ?? (body.route.source === "own" ? bizcityNewRouteId() : SHARED_ROUTE_ID);
    if (routeId === SHARED_ROUTE_ID && body.route.source !== "hub") return fail(c, 400, "invalid_param", "route shared chỉ dành cho app BizCity", "source phải là hub.");
    if (routeId === SHARED_ROUTE_ID && (body.route.app_secret || body.route.verify_token)) {
      return fail(c, 400, "invalid_param", "App BizCity dùng bí mật của cell, không nhận từ site", "Bỏ app_secret / verify_token khỏi route shared.");
    }
    if (routeId !== SHARED_ROUTE_ID) {
      const r = await bizcityPutRoute(keyId, routeId, { source: body.route.source, appSecret: body.route.app_secret, verifyToken: body.route.verify_token, relayUrl: body.route.relay_url });
      if (r === "taken") return fail(c, 409, "route_taken", "route_id thuộc tenant khác", "Tạo route mới (bỏ route_id).");
    }
  }
  for (const k of body.connections) {
    if (k.route_id !== SHARED_ROUTE_ID && !(await bizcityListRoutes(keyId)).some((r) => r.route_id === k.route_id) && k.route_id !== routeId) {
      return fail(c, 400, "invalid_param", "route_id chưa tồn tại cho tenant này", "Gửi route cùng lượt hoặc tạo route trước.");
    }
    const r = await bizcityPutConnection(keyId, { platform: k.platform, channelRef: k.channel_ref, routeId: k.route_id, enabled: k.enabled, guruId: k.guru_id, toolsOff: k.tools_off, pageToken: k.page_token, delivery: "graph" }); // [2026-10-15 06:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114: the Hub contract is the Dev (webhook) path; it takes a page over from Composio polling
    if (r === "taken") return fail(c, 409, "channel_taken", "Page này đã gắn với site khác", "Mỗi Fanpage chỉ gắn một site.");
  }
  for (const k of body.remove) await bizcityDeleteConnection(keyId, k.platform, k.channel_ref);
  // S109-B5: the notebooks of each page's Guru (read through the Hub's web gate, bound, synced) - not awaited, best effort, the periodic reconcile retries
  const guruRefs = [...new Set(body.connections.filter((k) => k.enabled && k.guru_id > 0).map((k) => `guru:${k.guru_id}`))];
  if (guruRefs.length) {
    const home = await ensureWebHomeAccount(keyId);
    for (const guruRef of guruRefs) void bindWebHomeKnowledge(keyId, home.id, { guruRef, force: true });
  }

  return c.json({
    ok: true,
    contract: "channel-config@1.0.0",
    ...(routeId ? { route_id: routeId, callback_path: `/fb-hook/${routeId}` } : {}),
    connections: (await bizcityListConnections(keyId)).map(bizcityConnectionView),
  });
});

channelConfigRoutes.get("/channel/config", async (c) => {
  const keyId = c.get("tenant").keyId;
  return c.json({ ok: true, contract: "channel-config@1.0.0", routes: await bizcityListRoutes(keyId), connections: (await bizcityListConnections(keyId)).map(bizcityConnectionView) });
});

/**
 * [2026-10-15 Johnny Chu - Chu Hoàng Anh] PHASE-0.115 S115-W5 — `POST /wp/channel/notify` (channel-notify@1): the site says an order of a customer of this tenant was paid / underpaid; the cell tells the customer on Messenger.
 * 200 `{ok, status}`: sent | duplicate (same key) | window_closed (24 h) | no_thread. The tenant is the Hub-signed key; the page must belong to it.
 */
channelConfigRoutes.post("/channel/notify", async (c) => {
  const keyId = c.get("tenant").keyId;
  const body = await c.req.json().catch(() => null);
  const parsed = notifySchema.safeParse(body);
  if (!parsed.success) return fail(c, 400, "invalid_param", "Body không đúng channel-notify@1.", "Gửi {contract, idempotency_key, kind, platform, channel_ref, platform_uid, order_id, ...}.");
  const r = await bizcityNotifyCustomer(keyId, parsed.data);
  if (r.status === "channel_not_found") return fail(c, 404, "channel_not_found", "Cell chưa có page này", "Gửi channel-config trước.");
  if (r.status === "in_progress" || r.status === "send_failed") return fail(c, 503, "notify_retry", "Chưa gửi được thông báo.", "Thử lại cùng idempotency_key.");
  return c.json({ ok: r.ok || r.status === "window_closed" || r.status === "no_thread", status: r.status });
});

channelConfigRoutes.get("/channel/tools", async (c) => {
  const keyId = c.get("tenant").keyId;
  const ref = c.req.query("channel_ref") ?? "";
  if (!pageId.safeParse(ref).success) return fail(c, 400, "invalid_param", "Thiếu channel_ref", "Truyền ?channel_ref=<page id>.");
  const conn = await bizcityGetConnection(MESSENGER, ref);
  if (!conn || conn.tenantId !== keyId) return fail(c, 404, "channel_not_found", "Cell chưa có page này", "Gửi channel-config trước.");
  const available = await bizcityAvailableChannelTools(keyId, ref);
  return c.json({ ok: true, contract: "channel-tools@1.0.0", platform: MESSENGER, channel_ref: ref, tools_configured: conn.toolsConfigured, tools: bizcityChannelToolRows(available, conn, MESSENGER) });
});

channelConfigRoutes.get("/channel/preflight", async (c) => {
  const keyId = c.get("tenant").keyId;
  const ref = c.req.query("channel_ref") ?? "";
  if (!pageId.safeParse(ref).success) return fail(c, 400, "invalid_param", "Thiếu channel_ref", "Truyền ?channel_ref=<page id>.");
  const conn = await bizcityGetConnection(MESSENGER, ref);
  if (!conn || conn.tenantId !== keyId) return fail(c, 404, "channel_not_found", "Cell chưa có page này", "Gửi channel-config trước.");
  const routes = await bizcityListRoutes(keyId);
  const route = conn.routeId === SHARED_ROUTE_ID ? null : routes.find((r) => r.route_id === conn.routeId);
  const checks: { id: string; state: "ok" | "fail"; message: string; hint: string; help_code: string }[] = [];
  const add = (id: string, ok: boolean, message: string, hint: string): void => void checks.push({ id, state: ok ? "ok" : "fail", message, hint, help_code: `S109-${id.toUpperCase().replace(/_/g, "-")}` });

  add("token", conn.pageToken !== "", "Cell đã có token của page", "Kết nối lại Facebook để cell nhận token mới.");
  if (conn.pageToken) {
    const who = await bizcityGraphWhoAmI(conn.pageToken);
    add("token_valid", who.ok && String(who.data.id ?? "") === ref, "Token còn hiệu lực và đúng page", "Token hết hạn hoặc thuộc page khác — kết nối lại Facebook.");
  }
  add("route", conn.routeId === SHARED_ROUTE_ID || (!!route && route.has_app_secret && route.has_verify_token), "Cell có App Secret và Verify token", conn.routeId === SHARED_ROUTE_ID ? "App BizCity chưa được cấu hình trên cell." : "Dán App ID, App Secret của app Meta.");
  add("webhook", conn.lastInAt !== "", "Facebook đã gọi tới máy trả lời", "Mở app Meta › Webhooks › Page, dán Callback URL + Verify token, đăng ký trường messages.");
  add("enabled", conn.enabled, "Page đang bật trả lời", "Bật “AI trả lời” cho page.");
  const agentId = await ensureTenantGuruAgent(keyId, conn.guruId).catch(() => null);
  add("guru", !!agentId, "Trợ lý (Guru) của page tới được cell", "Chọn Guru cho page ở bước ③.");
  return c.json({ ok: true, contract: "channel-preflight@1.0.0", platform: MESSENGER, channel_ref: ref, last_in_at: conn.lastInAt || null, health: await bizcityTraceHealth(keyId, MESSENGER, ref), checks });
});

/**
 * [2026-10-14 08:50 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B16 — `GET /wp/channel/trace?channel_ref=&limit=` (channel-trace@1): the last turns of ONE page, newest first —
 * milliseconds per leg (gather = from the customer's first message to the cluster closing, turn = the model, send = Graph), the result, a masked customer. No text, no PSID.
 */
channelConfigRoutes.get("/channel/trace", async (c) => {
  const keyId = c.get("tenant").keyId;
  const ref = c.req.query("channel_ref") ?? "";
  if (!pageId.safeParse(ref).success) return fail(c, 400, "invalid_param", "Thiếu channel_ref", "Truyền ?channel_ref=<page id>.");
  const conn = await bizcityGetConnection(MESSENGER, ref);
  if (!conn || conn.tenantId !== keyId) return fail(c, 404, "channel_not_found", "Cell chưa có page này", "Gửi channel-config trước.");
  const limit = Math.min(100, Math.max(1, Number.parseInt(c.req.query("limit") ?? "20", 10) || 20));
  return c.json({ ok: true, contract: "channel-trace@1.0.0", platform: MESSENGER, channel_ref: ref, health: await bizcityTraceHealth(keyId, MESSENGER, ref), rows: await bizcityListTrace(keyId, MESSENGER, ref, limit) });
});
