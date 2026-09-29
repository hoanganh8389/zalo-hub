import { Hono } from "hono";
import { cloneFixture, loadFixture, type JsonObject } from "../load-fixture.js";

/**
 * mock-cell (P-2): cell zalo-hub giả cho Track B (Hub) - bề mặt `/wp/*` trả
 * thẳng từ `contracts/fixtures/`, trạng thái trong bộ nhớ.
 *
 * Cùng cổng với cell thật (01 §5.2, src/wp-surface/middleware.ts):
 *   - Bearer = cell secret cho MỌI `/wp/*` (sai ⇒ 401 unauthorized);
 *   - `X-BizCity-Key-Id` (số nguyên dương) cho mọi route trừ `/wp/health`,
 *     `/wp/metrics` (thiếu ⇒ 401 tenant_missing);
 *   - account id trong URL/body phải thuộc tenant của header (⇒ 404, không lộ).
 * `POST /wp/accounts` giữ `account_id` Hub sinh (D-L40). QR giả: lần poll
 * `qr-status` thứ 3 ⇒ `connected`. `PUT /wp/config` trả `version_applied`
 * theo luật T-7 (version cũ ⇒ `ignored:['stale_version']`).
 *
 * Thuần Hono: test gọi `cell.app.request()`; runner `scripts/mock-cell.ts`.
 */

export type MockCellOptions = {
  cellSecret?: string;
  cellId?: string;
  /** Số lần poll `qr-status` trước khi giả vờ đã quét (mặc định 3) */
  qrPollsToConnect?: number;
};

export type MockCellAccount = {
  id: string;
  keyId: number;
  clientInstanceId: string;
  label: string;
  status: "pending_qr" | "connected" | "expired" | "logged_out";
  zaloUid: string;
  aiEnabled: boolean;
  mode: "auto" | "hybrid" | "manual";
  draining: boolean;
  qrPolls: number;
};

export type MockCellEnv = { Variables: { keyId: number; clientInstanceId: string; requestId: string } };

export type MockCell = {
  app: Hono<MockCellEnv>;
  options: MockCellOptions;
  accounts(): MockCellAccount[];
  configVersion(keyId: number): number;
  reset(): void;
};

const CONTRACT = "zalo-hub-bridge/1.0";
const CELL_VERSION = "zalo-hub/0.80.0";
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const KNOWN_TUNING = new Set([
  "debounce_seconds",
  "daily_message_cap",
  "history_limit",
  "history_char_budget",
  "turn_timeout_seconds",
  "max_tool_steps",
  "human_delay_ms",
  "antispam_threshold",
  "antispam_window_seconds",
  "max_message_parts",
  "reasoning_effort",
  "pause_window_minutes",
]);
const IGNORED_AGENT_KEYS = ["vision_mode", "tts", "stt"];
const IGNORED_POLICY_KEYS = ["read_receipts", "antispam_enabled"];
/** Khoá icon hợp lệ (src/zalo/reaction-icons.ts) và trần vẽ ảnh mặc định của cell (env IMAGE_GEN_TIMEOUT_MS) */
const REACTION_KEYS = ["heart", "like", "haha", "wow", "cry", "angry"];
const IMAGE_GEN_TIMEOUT_MS = 600_000;
const ACTIONS: { name: string; scope: string; destructive: boolean }[] = [
  { name: "react", scope: "thread", destructive: false },
  { name: "send_sticker", scope: "thread", destructive: false },
  { name: "typing", scope: "thread", destructive: false },
  { name: "mark_seen", scope: "thread", destructive: false },
  { name: "undo", scope: "thread", destructive: false },
  { name: "create_poll", scope: "group", destructive: false },
  { name: "lock_poll", scope: "account", destructive: false },
  { name: "list_pending_members", scope: "group", destructive: false },
  { name: "get_group_admins", scope: "group", destructive: false },
  { name: "kick_member", scope: "group", destructive: true },
  { name: "transfer_group_owner", scope: "group", destructive: true },
  { name: "set_group_deputy", scope: "group", destructive: true },
  { name: "review_pending_member", scope: "group", destructive: true },
  { name: "set_member_blocked", scope: "group", destructive: true },
  { name: "set_invite_link", scope: "group", destructive: true },
  { name: "rename_group", scope: "group", destructive: true },
  { name: "change_group_avatar", scope: "group", destructive: true },
  { name: "pin_note", scope: "group", destructive: true },
  { name: "create_group", scope: "account", destructive: true },
  { name: "add_group_members", scope: "group", destructive: true },
];

type Status = 400 | 401 | 404 | 409 | 500;

/** Bao lỗi 4 trường (R-ERROR-UX) - chép `src/wp-surface/errors.ts` */
function fail(code: string, message: string, status: Status, hint = ""): Response {
  return Response.json(
    { ok: false, success: false, code, error: code, message, hint, help_code: status >= 500 ? "gateway_degraded" : code === "invalid_param" ? "invalid_param_generic" : `zalo_hub_${code}` },
    { status },
  );
}

function projectAccount(a: MockCellAccount) {
  return {
    id: a.id,
    label: a.label,
    type: "personal" as const,
    status: a.status,
    zaloUid: a.zaloUid || null,
    zaloOaId: null,
    provider: "zalo_hub" as const,
    ai_enabled: a.aiEnabled,
    mode: a.mode,
    agent_ref: "",
    draining: a.draining,
  };
}

function bearerOf(auth: string | undefined): string {
  const h = auth ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

export function buildMockCell(init: MockCellOptions = {}): MockCell {
  const options: MockCellOptions = { cellSecret: "mock-cell-secret", cellId: "zh-mock-1", qrPollsToConnect: 3, ...init };
  let accounts = new Map<string, MockCellAccount>();
  let configVersions = new Map<number, number>();
  let outbound = new Map<string, { hash: string; response: JsonObject }>();
  let seq = 0;

  const qrFixture = loadFixture("qr_status");
  const qrBase64 = String((qrFixture.response as JsonObject).qr_base64);
  const connectedUid = String(((qrFixture.connected ?? {}) as JsonObject).zalo_uid ?? "9123456780");

  const app = new Hono<{ Variables: { keyId: number; clientInstanceId: string; requestId: string } }>();

  app.use("/wp/*", async (c, next) => {
    if (bearerOf(c.req.header("authorization")) !== options.cellSecret) {
      return c.json({ ok: false, error: "unauthorized", code: "unauthorized" }, 401);
    }
    await next();
  });

  app.get("/wp/health", (c) =>
    c.json({
      ok: true,
      version: CELL_VERSION,
      contract: CONTRACT,
      cell_id: options.cellId,
      uptime_s: 1,
      accounts: { total: accounts.size, connected: [...accounts.values()].filter((a) => a.status === "connected").length, personal: accounts.size, oa: 0 },
      store: { driver: "memory", ok: true },
      outbox: { pending: 0, dead: 0 },
      mock: true,
    }),
  );
  app.get("/wp/metrics", (c) => {
    c.header("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return c.body(`# HELP zalohub_outbox_pending Event chờ gửi Hub\n# TYPE zalohub_outbox_pending gauge\nzalohub_outbox_pending 0\n`);
  });

  // ── cổng tenant ──
  app.use("/wp/*", async (c, next) => {
    const rawKey = (c.req.header("x-bizcity-key-id") ?? "").trim();
    if (!/^[1-9]\d{0,17}$/.test(rawKey)) return fail("tenant_missing", "Thiếu hoặc sai X-BizCity-Key-Id", 401, "Hub phải gửi exact key_id của site.");
    c.set("keyId", Number(rawKey));
    c.set("clientInstanceId", (c.req.header("x-bizcity-client-instance") ?? "").trim());
    const requestId = (c.req.header("x-bizcity-request-id") ?? "").trim() || `mock-${++seq}`;
    c.set("requestId", requestId);
    c.header("X-BizCity-Request-Id", requestId);
    await next();
  });

  const own = (keyId: number, id: string): MockCellAccount | null => {
    const a = accounts.get(id);
    return a && a.keyId === keyId ? a : null;
  };
  const notFound = () => fail("account_not_found", "bridge account not found", 404);

  // ── accounts ──
  app.get("/wp/accounts", (c) => {
    const keyId = c.get("keyId");
    return c.json({ ok: true, accounts: [...accounts.values()].filter((a) => a.keyId === keyId).map(projectAccount) });
  });
  app.post("/wp/accounts", async (c) => {
    const keyId = c.get("keyId");
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label || label.length > 100) return c.json({ ok: false, error: "label_required" }, 400);
    const rawId = body.account_id === undefined ? "" : String(body.account_id);
    if (rawId && !ID_RE.test(rawId)) return c.json({ ok: false, error: "label_required", issues: [{ path: ["account_id"], message: "invalid" }] }, 400);
    const id = rawId || `${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
    if (accounts.has(id)) return fail("account_exists", "account id đã tồn tại", 409);
    const acc: MockCellAccount = { id, keyId, clientInstanceId: c.get("clientInstanceId"), label, status: "pending_qr", zaloUid: "", aiEnabled: true, mode: "auto", draining: false, qrPolls: 0 };
    accounts.set(id, acc);
    return c.json({ ok: true, account: projectAccount(acc) });
  });
  app.delete("/wp/accounts/:id", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    accounts.delete(acc.id);
    return c.json({ ok: true });
  });
  app.put("/wp/accounts/:id/ai-enabled", async (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    const body = (await c.req.json().catch(() => null)) as { enabled?: unknown } | null;
    if (!body || typeof body.enabled !== "boolean") return fail("invalid_param", "enabled must be boolean", 400);
    acc.aiEnabled = body.enabled;
    return c.json({ ok: true, account_id: acc.id, ai_enabled: body.enabled });
  });

  // ── QR ──
  app.post("/wp/accounts/:id/qr", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    if (acc.draining) return fail("account_draining", "account đang chuyển cell", 409);
    acc.status = "pending_qr";
    acc.qrPolls = 0;
    return c.json({ ok: true, qr_base64: qrBase64 });
  });
  app.post("/wp/accounts/:id/qr/reset", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    acc.status = "pending_qr";
    acc.zaloUid = "";
    acc.qrPolls = 0;
    return c.json({ ok: true, qr_base64: qrBase64, reset: true });
  });
  app.get("/wp/accounts/:id/qr-status", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    if (acc.status === "pending_qr") {
      acc.qrPolls++;
      if (acc.qrPolls >= (options.qrPollsToConnect ?? 3)) {
        acc.status = "connected";
        acc.zaloUid = connectedUid;
      }
    }
    if (acc.status === "connected") {
      return c.json({ ok: true, status: "connected", session_live: true, runtime_status: "connected", zalo_uid: acc.zaloUid, bridge_version: CELL_VERSION });
    }
    const pending = acc.status === "pending_qr";
    return c.json({
      ok: true,
      status: acc.status,
      session_live: false,
      runtime_status: "session_unavailable",
      ...(pending ? { qr_base64: qrBase64 } : {}),
      zalo_uid: acc.zaloUid,
      bridge_version: CELL_VERSION,
    });
  });

  // ── group / profile / history (1a + 1c-7) ──
  app.get("/wp/accounts/:id/group-members", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    const groupId = (c.req.query("groupId") ?? "").trim();
    if (!groupId) return c.json({ ok: false, error: "invalid_group_members_request" }, 400);
    return c.json({ ok: true, success: true, account_id: acc.id, group_id: groupId, members: [], provider_method: "mock" });
  });
  app.get("/wp/accounts/:id/group-info", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    const groupId = (c.req.query("groupId") ?? "").trim();
    if (!groupId) return c.json({ ok: false, error: "invalid_group_info_request" }, 400);
    return c.json({ ok: true, success: true, account_id: acc.id, group_id: groupId, group_name: "Nhóm mock", avatar_url: "", total_member: 3, provider_method: "mock" });
  });
  app.get("/wp/accounts/:id/user-profile", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    const userId = (c.req.query("userId") ?? "").trim();
    if (!/^\d{5,32}$/.test(userId)) return c.json({ ok: false, error: "invalid_user_profile_request" }, 400);
    return c.json({ ok: true, success: true, account_id: acc.id, display_name: "Khách mock", avatar_url: "", provider_method: "mock" });
  });
  app.get("/wp/accounts/:id/history/groups", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    return c.json({ ok: true, success: true, experimental: true, scope: { account_id: acc.id, thread_kind: "group" }, groups: [] });
  });
  app.get("/wp/accounts/:id/history/group", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    return c.json({ ok: true, success: true, experimental: true, scope: { account_id: acc.id, thread_kind: "group" }, page: { messages: [] }, next_cursor: null, has_more: false });
  });

  // ── outbound (parity zca + idempotency) ──
  app.post("/wp/outbound", async (c) => {
    const keyId = c.get("keyId");
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const accountId = String(body.account_id ?? "").trim();
    const recipient = typeof body.recipient === "string" ? body.recipient.trim() : "";
    const text = typeof body.text === "string" ? body.text : "";
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    const idem = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    if (!accountId) return c.json({ ok: false, error: "invalid_account_id" }, 400);
    if (!recipient) return c.json({ ok: false, error: "recipient_required" }, 400);
    if (!idem) return c.json({ ok: false, success: false, code: "idempotency_key_required", error: "idempotency_key_required" }, 400);
    if (!text && attachments.length === 0) return c.json({ ok: false, error: "text_or_attachment_required" }, 400);
    const acc = own(keyId, accountId);
    if (!acc) return notFound();
    if (acc.status !== "connected") return c.json({ ok: false, error: "no_session", code: "no_session" }, 409);
    const hash = JSON.stringify({ accountId, recipient, text, attachments, thread_kind: body.thread_kind ?? "user" });
    const key = `${keyId}:${accountId}:${idem}`;
    const prev = outbound.get(key);
    if (prev) {
      if (prev.hash !== hash) return c.json({ ok: false, success: false, code: "idempotency_conflict", error: "idempotency_conflict" }, 409);
      return c.json({ ...prev.response, idempotency_replayed: true });
    }
    const messageId = `mock-${(++seq).toString().padStart(6, "0")}`;
    const response: JsonObject = {
      ok: true,
      success: true,
      queued: false,
      message_id: messageId,
      message_ids: [messageId],
      idempotency_replayed: false,
      quote_applied: Boolean(body.quote),
      paused_until: null,
    };
    outbound.set(key, { hash, response });
    return c.json(response);
  });
  app.post("/wp/friend-request", async (c) => {
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const acc = own(c.get("keyId"), String(body.account_id ?? ""));
    if (!acc) return notFound();
    return c.json({ ok: true });
  });
  app.post("/wp/group-invite", async (c) => {
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const acc = own(c.get("keyId"), String(body.account_id ?? ""));
    if (!acc) return notFound();
    return c.json({ ok: true });
  });

  // ── config_bundle ──
  app.put("/wp/config", async (c) => {
    const keyId = c.get("keyId");
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || body.contract !== CONTRACT || !Number.isInteger(body.version) || Number(body.version) < 1 || !Number.isInteger(body.key_id)) {
      return fail("invalid_bundle", "config_bundle không hợp lệ", 400, "contract/version/key_id");
    }
    if (Number(body.key_id) !== keyId) return fail("invalid_bundle", "key_id trong bundle khác tenant của header", 400);
    const version = Number(body.version);
    const current = configVersions.get(keyId) ?? 0;
    const applied = { agents: [] as string[], accounts: [] as string[] };
    if (version <= current) return c.json({ ok: true, version_applied: current, ignored: ["stale_version"], warnings: [], applied });

    const ignored = new Set<string>();
    const warnings: string[] = [];
    for (const a of (Array.isArray(body.agents) ? body.agents : []) as Record<string, unknown>[]) {
      const ref = String(a.ref ?? "");
      for (const k of IGNORED_AGENT_KEYS) if (a[k] !== undefined) ignored.add(`agents.${ref}.${k}`);
      applied.agents.push(ref);
    }
    const tuning = (body.tuning ?? {}) as Record<string, unknown>;
    const accs = (Array.isArray(body.accounts) ? body.accounts : []) as Record<string, unknown>[];
    for (const acc of accs) {
      const id = String(acc.account_id ?? "");
      if (!own(keyId, id)) {
        warnings.push(`accounts.${id}: không thuộc tenant - bỏ qua`);
        continue;
      }
      const policy = (acc.policy ?? {}) as Record<string, unknown>;
      for (const k of IGNORED_POLICY_KEYS) if (policy[k] !== undefined) ignored.add(`accounts.${id}.policy.${k}`);
      if (policy.react_icon !== undefined && !REACTION_KEYS.includes(String(policy.react_icon))) {
        warnings.push(`accounts.${id}.policy.react_icon: "${String(policy.react_icon)}" không hợp lệ`);
      }
      if (typeof acc.mode === "string") accounts.get(id)!.mode = acc.mode as MockCellAccount["mode"];
      if (typeof acc.label === "string" && acc.label.trim()) accounts.get(id)!.label = acc.label.trim();
      for (const k of Object.keys({ ...tuning, ...((acc.tuning ?? {}) as Record<string, unknown>) })) if (!KNOWN_TUNING.has(k)) ignored.add(`tuning.${k}`);
      applied.accounts.push(id);
    }
    if (accs.length === 0) for (const k of Object.keys(tuning)) if (!KNOWN_TUNING.has(k)) ignored.add(`tuning.${k}`);
    // Ràng buộc chéo như cell thật (config-bundle.ts): trần lượt phải > trần vẽ ảnh, chỉ cảnh báo
    if (tuning.turn_timeout_seconds !== undefined && Number(tuning.turn_timeout_seconds) * 1000 <= IMAGE_GEN_TIMEOUT_MS) {
      warnings.push("tuning.turn_timeout_seconds thấp hơn trần vẽ ảnh của cell - tool vẽ ảnh đã tắt cho tenant nên không ảnh hưởng");
    }
    configVersions.set(keyId, version);
    return c.json({ ok: true, version_applied: version, ignored: [...ignored].sort(), warnings, applied });
  });

  // ── actions ──
  app.get("/wp/actions", (c) => c.json({ ok: true, success: true, version: CELL_VERSION, actions: ACTIONS, reactions: REACTION_KEYS }));
  app.post("/wp/accounts/:id/actions/:action", async (c) => {
    const name = c.req.param("action");
    const spec = ACTIONS.find((a) => a.name === name);
    if (!spec) return fail("unknown_action", `unknown action: ${name}`, 404, "GET /wp/actions lists what this cell supports.");
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    if (acc.status !== "connected") return fail("no_session", "the Zalo session is not connected", 409, "Scan the QR code again for this number.");
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return c.json({ ok: true, success: true, action: name, thread_id: String(body.thread_id ?? body.threadId ?? ""), mock: true });
  });

  // ── brain/* từ fixture ──
  const brainScope = (c: { req: { query: (k: string) => string | undefined }; get: (k: "keyId") => number }) => {
    const accountId = c.req.query("account_id");
    if (!accountId) return true;
    return Boolean(own(c.get("keyId"), accountId));
  };
  app.get("/wp/brain/threads", (c) => {
    if (!brainScope(c)) return notFound();
    return c.json(cloneFixture(loadFixture("brain.threads").response!));
  });
  app.get("/wp/brain/threads/:t/messages", (c) => {
    if (!c.req.query("account_id") || !brainScope(c)) return notFound();
    return c.json({ ok: true, items: [] });
  });
  app.get("/wp/brain/threads/:t/traces", (c) => {
    if (!c.req.query("account_id") || !brainScope(c)) return notFound();
    const r = cloneFixture(loadFixture("brain.traces").response!) as JsonObject;
    const turns = (r.turns as JsonObject[]).map(({ accountId: _a, threadId: _t, displayName: _d, ...rest }) => rest);
    return c.json({ ok: true, turns, has_more: false, next_cursor: null });
  });
  app.get("/wp/brain/traces", (c) => {
    if (!brainScope(c)) return notFound();
    return c.json(cloneFixture(loadFixture("brain.traces").response!));
  });
  app.get("/wp/brain/traces/:turn", (c) => {
    const detail = cloneFixture(loadFixture("brain.traces").detail as JsonObject) as { response: JsonObject };
    const turnId = Number(c.req.param("turn"));
    if (!Number.isInteger(turnId) || turnId <= 0) return fail("invalid_param", "turn phải là số nguyên dương", 400);
    if (turnId !== Number(detail.response.turn_id)) return fail("turn_not_found", "trace không tồn tại", 404);
    return c.json(detail.response);
  });
  for (const route of ["memories", "contacts", "schedule"]) {
    app.get(`/wp/brain/${route}`, (c) => {
      if (!brainScope(c)) return notFound();
      return c.json(route === "schedule" ? { ok: true, items: [], timezone: "Asia/Ho_Chi_Minh" } : { ok: true, items: [], has_more: false });
    });
  }
  app.get("/wp/brain/overview", (c) => {
    if (!brainScope(c)) return notFound();
    const keyId = c.get("keyId");
    const list = [...accounts.values()].filter((a) => a.keyId === keyId && (!c.req.query("account_id") || a.id === c.req.query("account_id")));
    return c.json({
      ok: true,
      accounts: list.map((a) => ({ account_id: a.id, label: a.label, enabled: true, online: a.status === "connected", status: a.status, ai_enabled: a.aiEnabled, mode: a.mode, stats: {}, usage_7d: [] })),
      timezone: "Asia/Ho_Chi_Minh",
      cell_id: options.cellId,
    });
  });
  app.get("/wp/brain/tools", (c) => {
    if (!c.req.query("account_id") || !brainScope(c)) return notFound();
    return c.json({ ok: true, items: [{ key: "get_datetime", label: "Giờ hiện tại", description: "", group: "core", enabled: true, disabled_by_agent: false, disabled_by_account: false, available: true }] });
  });
  app.get("/wp/brain/tuning-registry", (c) => {
    if (!c.req.query("account_id") || !brainScope(c)) return notFound();
    return c.json({ ok: true, groups: [], defs: {}, values: [] });
  });
  const bodyAccount = async (c: { req: { json: () => Promise<unknown> }; get: (k: "keyId") => number }) => {
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const id = typeof body.account_id === "string" ? body.account_id : "";
    return { body, acc: id ? own(c.get("keyId"), id) : null };
  };
  app.post("/wp/brain/threads/:t/pause", async (c) => {
    const { body, acc } = await bodyAccount(c);
    if (!acc) return notFound();
    const minutes = Number(body.minutes ?? 30);
    return c.json({ ok: true, paused_until: new Date(Date.now() + Math.max(1, minutes) * 60_000).toISOString() });
  });
  app.post("/wp/brain/threads/:t/resume", async (c) => {
    const { acc } = await bodyAccount(c);
    if (!acc) return notFound();
    return c.json({ ok: true, paused_until: null });
  });
  app.put("/wp/brain/threads/:t/bot", async (c) => {
    const { body, acc } = await bodyAccount(c);
    if (!acc) return notFound();
    if (typeof body.enabled !== "boolean") return fail("invalid_param", "cần account_id + enabled", 400);
    return c.json({ ok: true, bot_enabled: body.enabled });
  });
  app.post("/wp/brain/threads/:t/wipe", async (c) => {
    const { acc } = await bodyAccount(c);
    if (!acc) return notFound();
    return c.json({ ok: true, messages: 0, memories: 0, pending_dropped: 0 });
  });
  app.delete("/wp/brain/memories/:id", (c) => {
    if (!c.req.query("account_id") || !brainScope(c)) return notFound();
    return c.json({ ok: true });
  });

  // ── tenant admin / drain (1c-5, 1c-9) ──
  app.get("/wp/tenants/me", (c) => {
    const keyId = c.get("keyId");
    return c.json({ ok: true, key_id: keyId, client_instance_id: c.get("clientInstanceId"), status: "active", config_version: configVersions.get(keyId) ?? 0, accounts: [...accounts.values()].filter((a) => a.keyId === keyId).length });
  });
  app.get("/wp/diagnostics", (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ ok: false, error: "account_id_required" }, 400);
    const acc = own(c.get("keyId"), accountId);
    if (!acc) return notFound();
    return c.json({ ok: true, success: true, contract_version: "1.0", checked_at: new Date().toISOString(), process: { status: "alive", uptime_s: 1, cell_id: options.cellId }, service: { status: acc.status === "connected" ? "healthy" : "session_disconnected", account_status: acc.status, ai_enabled: acc.aiEnabled, mode: acc.mode, draining: acc.draining }, scope: { account_id: acc.id, account_found: true }, outbox: { pending: 0, sent: 0, dead: 0, oldestPendingAt: null }, summary: { returned: 0, error_count: 0, retry_count: 0, dead_letter_count: 0 }, events: [], next_cursor: null });
  });
  app.delete("/wp/tenants/:id", (c) => {
    const keyId = c.get("keyId");
    if (Number(c.req.param("id")) !== keyId) return fail("tenant_not_found", "Tenant không tồn tại", 404);
    const ids = [...accounts.values()].filter((a) => a.keyId === keyId).map((a) => a.id);
    for (const id of ids) accounts.delete(id);
    configVersions.delete(keyId);
    return c.json({ ok: true, key_id: keyId, deleted_accounts: ids, deleted: { accounts: ids.length } });
  });
  app.post("/wp/accounts/:id/drain", (c) => {
    const acc = own(c.get("keyId"), c.req.param("id"));
    if (!acc) return notFound();
    acc.draining = true;
    return c.json({ ok: true, account_id: acc.id, draining: true, pending_outbox: 0, dead_outbox: 0 });
  });

  // ── OA ở lại zca ──
  app.all("/wp/oa/*", (c) => c.json({ ok: false, code: "not_supported", error: "not_supported", message: "Zalo OA không hỗ trợ trên zalo-hub - dùng zca" }, 400));
  app.all("/wp/*", (c) => c.json({ ok: false, error: "not_found", code: "not_found" }, 404));
  app.all("*", (c) => c.json({ ok: false, error: "not_found" }, 404));

  return {
    app,
    options,
    accounts: () => [...accounts.values()].map((a) => ({ ...a })),
    configVersion: (keyId) => configVersions.get(keyId) ?? 0,
    reset: () => {
      accounts = new Map();
      configVersions = new Map();
      outbound = new Map();
      seq = 0;
    },
  };
}
