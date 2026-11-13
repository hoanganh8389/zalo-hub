// @axis twin-agent-axis@1 surface channel
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { COMPOSIO_TOOLKITS, type ComposioToolkit } from "../../composio/composio-client.js";
import { READ_OP_NAMES, WRITE_KIND_NAMES } from "../../composio/composio-catalog.js";
import { bizcityListComposioActions, bizcityListComposioConnections, type ComposioActionStatus } from "../../composio/composio-store.js";
import { bizcityAdminRollup } from "../../composio/composio-admin-rollup.js"; // [2026-10-17 12:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-M6
import {
  bizcityActionView,
  bizcityComposioConnect,
  bizcityComposioDecide,
  bizcityComposioGetPostPolicy,
  bizcityComposioSetPostPolicy,
  bizcityComposioGetReport,
  bizcityComposioManagedPages,
  bizcityComposioReportNow,
  bizcityComposioSetReport,
  bizcityComposioPropose,
  bizcityComposioRead,
  bizcityComposioRefresh,
  bizcityComposioRemove,
  bizcityComposioAssignOwner,
  bizcitySheetBindCheck,
  bizcityComposioSetDefault,
  bizcityComposioSetPageMode,
  bizcityComposioSetPageYield,
  bizcityComposioSelectPages,
  bizcityComposioStatus,
  type Svc,
} from "../../composio/composio-service.js";
import { mayUseAction, scopeMode, type Who } from "../../composio/composio-user-scope.js";
import { fail } from "../errors.js";
import { logWp, type WpEnv } from "../middleware.js";

/**
 * PHASE-0.113 S113-B5 — `composio-connect@1`: the Hub (cell secret + `X-BizCity-Key-Id`) drives the tenant's Composio connections.
 * The site admin screen never sees a Composio key, a token or another tenant's id; it sees ids of ITS connections and Composio's
 * hosted consent URL (`redirect_url`) to open in the browser.
 *
 *   GET    /wp/composio/status                                  toolkits, connections, selected pages, pending drafts
 *   POST   /wp/composio/connect        {toolkit, callback_url}  -> {connected_account_id, redirect_url}
 *   POST   /wp/composio/refresh        {connected_account_id}   status after the OAuth return
 *   DELETE /wp/composio/connection?id=                          revoke at Composio + forget here
 *   GET    /wp/composio/facebook/pages?connection=              live managed pages (no token) + which are selected
 *   PUT    /wp/composio/facebook/pages {connected_account_id, page_ids[]}
 *   PUT    /wp/composio/pages/:pageId/auto {mode: manual|assisted|auto, guru_id?}   [2026-10-15 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B8: what the cell does with that page's customer messages
 *   GET    /wp/composio/report                                  [2026-10-16 10:57 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-R3: daily Fanpage report {enabled, hour, …}
 *   PUT    /wp/composio/report         {enabled?, hour?: 0-23|null}  change / cancel (null hour = default 20h)
 *   POST   /wp/composio/report/send                             send today's report to the owner's Zalo now (test)
 *   PUT    /wp/composio/default {connected_account_id}          [2026-10-16 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2: my default login for that toolkit
 *   PUT    /wp/composio/assign {connected_account_id, owner_user_ref}  admin: give a pre-049 login to a person
 *   POST   /wp/composio/read           {op, input}              whitelisted reads only
 *   POST   /wp/composio/actions        {kind, input}            a DRAFT (never sends)
 *   GET    /wp/composio/actions?status=&limit=
 *   POST   /wp/composio/actions/:id/approve {text?}             the only send path
 *   POST   /wp/composio/actions/:id/reject
 *
 * `actor` = a short label from the Hub (`X-BizCity-Actor`, e.g. the WP user id hash) for the trail; never trusted for authorization.
 */
// [2026-10-15 02:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B5

export const COMPOSIO_CONTRACT = "composio-connect@1.0.0";

const caId = z.string().regex(/^[A-Za-z0-9_-]{4,80}$/);
const actorOf = (h: string | undefined): string => (h && /^[A-Za-z0-9:_.-]{1,64}$/.test(h) ? `hub:${h}` : "hub");

function send<T>(c: Context, r: Svc<T>, status: 200 | 201 = 200) {
  if (!r.ok) return fail(c, r.status as ContentfulStatusCode, r.code, r.message, r.hint);
  return c.json({ ok: true, contract: COMPOSIO_CONTRACT, ...(r.data && typeof r.data === "object" && !Array.isArray(r.data) ? r.data : { data: r.data }) }, status);
}

async function body(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  return c.req.json().catch(() => null);
}

/**
 * [2026-10-16 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — WHO is calling: the Hub forwards `x-bizcity-user-ref` (the site's user_hash, 64 hex) and `x-bizcity-admin: 1` (the site checked manage_options).
 * Neither is a secret; both ride the already-authenticated Hub↔cell channel. A malformed ref counts as "not sent".
 */
function whoOf(c: Context<WpEnv>, interactive = true): Who {
  const ref = (c.req.header("x-bizcity-user-ref") ?? "").trim().toLowerCase();
  return { tenantId: c.get("tenant").keyId, userRef: /^[0-9a-f]{64}$/.test(ref) ? ref : "", admin: c.req.header("x-bizcity-admin") === "1", interactive };
}

/** enforce: a caller without a person is refused; compat: let it through (only shop rows are visible) */
function needPerson(c: Context<WpEnv>, who: Who) {
  if (who.userRef === "" && scopeMode() === "enforce") return fail(c, 400, "user_ref_required", "Thiếu danh tính người dùng (x-bizcity-user-ref).", "Cập nhật website lên bản mới.");
  return null;
}

export const composioRoutes = new Hono<WpEnv>();

composioRoutes.get("/composio/status", async (c) => {
  const who = whoOf(c);
  const no = needPerson(c, who);
  if (no) return no;
  return c.json({ ok: true, contract: COMPOSIO_CONTRACT, read_ops: READ_OP_NAMES, write_kinds: WRITE_KIND_NAMES, ...(await bizcityComposioStatus(who.tenantId, who, c.req.query("all") === "1")) });
});

// [2026-10-16 07:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — make one of MY logins my default for its toolkit
composioRoutes.put("/composio/default", async (c) => {
  const p = z.object({ connected_account_id: caId }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần connected_account_id.", "");
  const who = whoOf(c);
  const no = needPerson(c, who);
  if (no) return no;
  const t = c.get("tenant");
  return send(c, await bizcityComposioSetDefault(t.keyId, p.data.connected_account_id, who, actorOf(c.req.header("x-bizcity-actor")), t.requestId));
});

// [2026-10-16 10:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-S1 — before binding a sheet: does row 1 of the chosen tab match the cash-book template? (the cell never edits the tab)
composioRoutes.post("/composio/sheets/bind-check", async (c) => {
  const who = whoOf(c);
  const no = needPerson(c, who);
  if (no) return no;
  return send(c, await bizcitySheetBindCheck(who.tenantId, who, await body(c)));
});

// [2026-10-16 08:38 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB2 — an admin gives a pre-049 login (no owner) to a person
composioRoutes.put("/composio/assign", async (c) => {
  const p = z.object({ connected_account_id: caId, owner_user_ref: z.string().regex(/^[0-9a-f]{64}$/) }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần connected_account_id + owner_user_ref (64 hex).", "");
  const t = c.get("tenant");
  return send(c, await bizcityComposioAssignOwner(t.keyId, p.data.connected_account_id, p.data.owner_user_ref, whoOf(c), actorOf(c.req.header("x-bizcity-actor")), t.requestId));
});

composioRoutes.post("/composio/connect", async (c) => {
  const p = z.object({ toolkit: z.enum(COMPOSIO_TOOLKITS as unknown as [ComposioToolkit, ...ComposioToolkit[]]), callback_url: z.string().max(500).default("") }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần toolkit (gmail | googledrive | facebook | googlesheets | googlecalendar | googlemeet | canva).", "");
  const t = c.get("tenant");
  const r = await bizcityComposioConnect(t.keyId, p.data.toolkit, p.data.callback_url, actorOf(c.req.header("x-bizcity-actor")), t.requestId, whoOf(c));
  if (r.ok) logWp(c, "composio.connect", { toolkit: p.data.toolkit });
  return send(c, r, 201);
});

composioRoutes.post("/composio/refresh", async (c) => {
  // [2026-10-18 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 S122-B5 — `notify_owner` (owner panel only) + ≤ 3 suggestions from the manifest ⇒ small-win note when the login just became ACTIVE
  const p = z.object({ connected_account_id: caId, notify_owner: z.boolean().optional(), suggestions: z.array(z.string().max(160)).max(5).optional() }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần connected_account_id.", "");
  const notify = p.data.notify_owner ? { suggestions: p.data.suggestions ?? [] } : undefined;
  return send(c, await bizcityComposioRefresh(c.get("tenant").keyId, p.data.connected_account_id, whoOf(c), notify));
});

composioRoutes.delete("/composio/connection", async (c) => {
  const id = c.req.query("id") ?? "";
  if (!caId.safeParse(id).success) return fail(c, 400, "invalid_param", "Cần ?id=<connected_account_id>.", "");
  const t = c.get("tenant");
  return send(c, await bizcityComposioRemove(t.keyId, id, actorOf(c.req.header("x-bizcity-actor")), t.requestId, whoOf(c)));
});

composioRoutes.get("/composio/facebook/pages", async (c) => {
  const id = c.req.query("connection") ?? "";
  if (!caId.safeParse(id).success) return fail(c, 400, "invalid_param", "Cần ?connection=<connected_account_id>.", "");
  const r = await bizcityComposioManagedPages(c.get("tenant").keyId, id);
  if (!r.ok) return fail(c, r.status as ContentfulStatusCode, r.code, r.message, r.hint);
  return c.json({ ok: true, contract: COMPOSIO_CONTRACT, pages: r.data });
});

composioRoutes.put("/composio/facebook/pages", async (c) => {
  const p = z.object({ connected_account_id: caId, page_ids: z.array(z.string().regex(/^[0-9]{5,30}$/)).max(50), notify_owner: z.boolean().optional(), suggestions: z.array(z.string().max(160)).max(5).optional() }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần connected_account_id + page_ids[].", "");
  const t = c.get("tenant");
  // [2026-10-18 10:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.122 W4 — `notify_owner` (owner panel only): the person who picked the page is the one to be told
  const notify = p.data.notify_owner ? { suggestions: p.data.suggestions ?? [], ownerUserRef: whoOf(c).userRef } : undefined;
  return send(c, await bizcityComposioSelectPages(t.keyId, p.data.connected_account_id, [...new Set(p.data.page_ids)], actorOf(c.req.header("x-bizcity-actor")), t.requestId, notify));
});

composioRoutes.put("/composio/pages/:pageId/auto", async (c) => {
  const pageId = c.req.param("pageId");
  if (!/^[0-9]{5,30}$/.test(pageId)) return fail(c, 400, "invalid_param", "page_id không hợp lệ.", "");
  // [2026-10-15 07:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.114 S114-B19: `mode` and/or `yield_minutes` (null = back to the default) — the same path the Hub and the site already allow
  const p = z
    .object({ mode: z.enum(["manual", "assisted", "auto"]).optional(), guru_id: z.number().int().min(0).max(2_000_000_000).optional(), yield_minutes: z.number().int().min(1).max(1440).nullable().optional() })
    .refine((v) => v.mode !== undefined || v.yield_minutes !== undefined, "Cần mode hoặc yield_minutes")
    .safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần {mode: manual | assisted | auto} và/hoặc {yield_minutes: 1–1440 | null}.", "");
  const t = c.get("tenant");
  const actor = actorOf(c.req.header("x-bizcity-actor"));
  const out: Record<string, unknown> = { page_id: pageId };
  if (p.data.mode !== undefined) {
    const r = await bizcityComposioSetPageMode(t.keyId, pageId, p.data.mode, p.data.guru_id ?? null, actor, t.requestId);
    if (!r.ok) return send(c, r);
    logWp(c, "composio.page.mode", { mode: p.data.mode });
    Object.assign(out, r.data);
  }
  if (p.data.yield_minutes !== undefined) {
    const r = await bizcityComposioSetPageYield(t.keyId, pageId, p.data.yield_minutes, actor, t.requestId);
    if (!r.ok) return send(c, r);
    logWp(c, "composio.page.yield", { minutes: p.data.yield_minutes });
    Object.assign(out, r.data);
  }
  return send(c, { ok: true, data: out });
});

composioRoutes.get("/composio/report", async (c) => c.json({ ok: true, contract: COMPOSIO_CONTRACT, report: await bizcityComposioGetReport(c.get("tenant").keyId) }));

composioRoutes.put("/composio/report", async (c) => {
  const p = z
    .object({ enabled: z.boolean().optional(), hour: z.number().int().min(0).max(23).nullable().optional() })
    .refine((v) => v.enabled !== undefined || v.hour !== undefined, "Cần enabled hoặc hour")
    .safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần {enabled: true|false} và/hoặc {hour: 0–23 | null}.", "");
  const t = c.get("tenant");
  const r = await bizcityComposioSetReport(t.keyId, p.data, actorOf(c.req.header("x-bizcity-actor")), t.requestId);
  if (r.ok) logWp(c, "composio.report.set", { enabled: p.data.enabled ?? null, hour: p.data.hour ?? null });
  return send(c, r.ok ? { ok: true, data: { report: r.data } } : r);
});

// [2026-10-17 16:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-L6 — Fanpage posts: approval switch (default: post at once)
composioRoutes.get("/composio/post-policy", async (c) => c.json({ ok: true, contract: COMPOSIO_CONTRACT, post_policy: await bizcityComposioGetPostPolicy(c.get("tenant").keyId) }));
composioRoutes.put("/composio/post-policy", async (c) => {
  const p = z.object({ approval: z.boolean().nullable() }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần {approval: true|false|null}.", "");
  const t = c.get("tenant");
  const r = await bizcityComposioSetPostPolicy(t.keyId, p.data.approval, actorOf(c.req.header("x-bizcity-actor")), t.requestId);
  return send(c, r.ok ? { ok: true, data: { post_policy: r.data } } : r);
});

composioRoutes.post("/composio/report/send", async (c) => {
  const t = c.get("tenant");
  return send(c, await bizcityComposioReportNow(t.keyId, actorOf(c.req.header("x-bizcity-actor")), t.requestId));
});

composioRoutes.post("/composio/read", async (c) => {
  const p = z.object({ op: z.string().max(40), input: z.record(z.string(), z.unknown()).default({}) }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần {op, input}.", "");
  const who = whoOf(c);
  const no = needPerson(c, who);
  if (no) return no;
  return send(c, await bizcityComposioRead(who.tenantId, p.data.op, p.data.input, null, { ...who, ...(typeof p.data.input.connection === "string" ? { hint: p.data.input.connection } : {}) }));
});

composioRoutes.post("/composio/actions", async (c) => {
  const p = z.object({ kind: z.string().max(40), input: z.record(z.string(), z.unknown()).default({}) }).safeParse(await body(c));
  if (!p.success) return fail(c, 400, "invalid_param", "Cần {kind, input}.", "");
  const t = c.get("tenant");
  const r = await bizcityComposioPropose(t.keyId, p.data.kind, p.data.input, actorOf(c.req.header("x-bizcity-actor")), t.requestId, "", whoOf(c));
  if (!r.ok) return fail(c, r.status as ContentfulStatusCode, r.code, r.message, r.hint);
  return c.json({ ok: true, contract: COMPOSIO_CONTRACT, action: r.data }, 201);
});

const STATUSES: ComposioActionStatus[] = ["pending", "sending", "sent", "failed", "rejected", "expired"];

composioRoutes.get("/composio/actions", async (c) => {
  const st = c.req.query("status") ?? "";
  if (st !== "" && !STATUSES.includes(st as ComposioActionStatus)) return fail(c, 400, "invalid_param", "status không hợp lệ.", STATUSES.join(" | "));
  const limit = Number.parseInt(c.req.query("limit") ?? "50", 10) || 50;
  const who = whoOf(c);
  const rows = (await bizcityListComposioActions(c.get("tenant").keyId, st as ComposioActionStatus | "", limit)).filter((a) => mayUseAction(who, a));
  return c.json({ ok: true, contract: COMPOSIO_CONTRACT, actions: rows.map(bizcityActionView) });
});

// [2026-10-17 12:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-M6 (doc 80 §6) — admin "Người dùng": logins + pending drafts PER PERSON,
// metadata only (masked labels, counts). Only a caller the site marked admin (`x-bizcity-admin: 1`, set by the site after can_manage()).
composioRoutes.get("/composio/admin/rollup", async (c) => {
  const who = whoOf(c, false);
  if (!who.admin) return fail(c, 403, "admin_only", "Chỉ quản trị website được xem bảng này.", "Mở bằng tài khoản quản trị.");
  const conns = await bizcityListComposioConnections(who.tenantId);
  const pending = await bizcityListComposioActions(who.tenantId, "pending", 200);
  return c.json({ ok: true, ...bizcityAdminRollup(conns, pending), as_of: new Date().toISOString() });
});

composioRoutes.post("/composio/actions/:id/:decision", async (c) => {
  const id = c.req.param("id");
  const decision = c.req.param("decision");
  if (!/^act_[A-Za-z0-9_-]{8,40}$/.test(id) || (decision !== "approve" && decision !== "reject")) return fail(c, 404, "not_found", "Không có đường này.", "");
  const p = z.object({ text: z.string().max(20_000).optional() }).safeParse((await body(c)) ?? {});
  if (!p.success) return fail(c, 400, "invalid_param", "text phải là chuỗi.", "");
  const t = c.get("tenant");
  const r = await bizcityComposioDecide(t.keyId, id, decision, actorOf(c.req.header("x-bizcity-actor")), p.data.text ?? null, t.requestId, null, whoOf(c));
  if (!r.ok) return fail(c, r.status as ContentfulStatusCode, r.code, r.message, r.hint);
  logWp(c, `composio.action.${decision}`, { kind: r.data.kind, status: r.data.status });
  return c.json({ ok: true, contract: COMPOSIO_CONTRACT, action: r.data });
});
