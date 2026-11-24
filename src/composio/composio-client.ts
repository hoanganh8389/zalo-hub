// @axis twin-agent-axis@1 surface channel
import { env } from "../config/env.js";

/**
 * PHASE-0.113 S113-B1 — the cell's ONLY door to Composio (REST v3.1, no SDK: 6 calls, a frozen wire format, no lockfile change).
 * Composio is the connection layer (it keeps + refreshes the Gmail / Drive / Facebook OAuth tokens); the cell only ever holds ids.
 *
 *   - the project key lives in env `COMPOSIO_API_KEY` and only ever goes into the `x-api-key` header of this file;
 *   - the Composio user id is DERIVED from the cell tenant (`bzc_t<tenant>`), never taken from a body, a webhook or the model;
 *   - every tool result passes `bizcityScrubSecrets` before it leaves this file (FACEBOOK_LIST_MANAGED_PAGES returns page access tokens).
 *
 * One fetch seam (tests never touch the network), one error classifier. Nothing here logs arguments or results.
 */
// [2026-10-15 02:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B1

// [2026-10-16 02:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.112 S112-B14 — + googlesheets · googlecalendar · googlemeet · canva (tài liệu Composio đã đọc, doc 50): KẾT NỐI được; thao tác ghi/đọc của từng toolkit vào danh sách trắng theo từng playbook.
export type ComposioToolkit = "gmail" | "googledrive" | "facebook" | "googlesheets" | "googlecalendar" | "googlemeet" | "canva";
export const COMPOSIO_TOOLKITS: readonly ComposioToolkit[] = ["gmail", "googledrive", "facebook", "googlesheets", "googlecalendar", "googlemeet", "canva"];

/** Tên hiển thị trong thông báo lỗi */
export const COMPOSIO_TOOLKIT_LABEL: Readonly<Record<ComposioToolkit, string>> = { gmail: "Gmail", googledrive: "Google Drive", facebook: "Facebook", googlesheets: "Google Sheets", googlecalendar: "Google Calendar", googlemeet: "Google Meet", canva: "Canva" };

export type ComposioErrorKind = "disabled" | "auth" | "credit" | "permission" | "not_found" | "account_state" | "rate" | "bad_request" | "timeout" | "network" | "provider";
export type ComposioError = { kind: ComposioErrorKind; status: number; message: string };
export type ComposioResult<T> = { ok: true; data: T } | { ok: false; error: ComposioError };

export type ComposioFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text: () => Promise<string> }>;

const realFetch: ComposioFetch = (url, init) => fetch(url, init);
let seam: ComposioFetch = realFetch;

/** tests only */
export function bizcitySetComposioFetch(f: ComposioFetch | null): void {
  seam = f ?? realFetch;
  authConfigCache.clear();
}

/** `auto` = on when the project key is present; pure for tests */
export function composioEnabledFor(mode: "auto" | "on" | "off", apiKey: string): boolean {
  if (mode === "off") return false;
  if (mode === "on") return true;
  return apiKey.trim() !== "";
}

export function composioEnabled(): boolean {
  return composioEnabledFor(env.COMPOSIO_ENABLED, env.COMPOSIO_API_KEY);
}

/** The Composio identity of a cell tenant (the SHOP's logins and every login made before migration 049). A person's own login uses bizcityComposioPersonId. */
export function bizcityComposioUserId(tenantId: number): string {
  if (!Number.isSafeInteger(tenantId) || tenantId <= 0) throw new Error("tenant_required");
  return `bzc_t${tenantId}`;
}

/**
 * [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — the Composio user a login was created under, read from the ROW (login made before 049 ⇒ bzc_t<tenant>, stored by the migration). A row we cannot read
 * (no DB in a client-only test, unknown id) falls back to the tenant user: Composio then refuses a mismatched pair, never serves another person's login.
 */
async function storedUserId(tenantId: number, connectedAccountId: string): Promise<string> {
  try {
    const { bizcityComposioUserIdOf } = await import("./composio-store.js");
    return (await bizcityComposioUserIdOf(tenantId, connectedAccountId)) || bizcityComposioUserId(tenantId);
  } catch {
    return bizcityComposioUserId(tenantId);
  }
}

/** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — the Composio user of ONE person inside a tenant: bzc_t<tenant>_u<first 16 hex of user_ref>. Composio refuses a PRIVATE login to any other user id. */
export function bizcityComposioPersonId(tenantId: number, userRef: string): string {
  if (!Number.isSafeInteger(tenantId) || tenantId <= 0) throw new Error("tenant_required");
  if (!/^[0-9a-f]{64}$/.test(userRef)) throw new Error("user_ref_required");
  return `bzc_t${tenantId}_u${userRef.slice(0, 16)}`;
}

/** HTTP status of a failed Composio call -> what the cell does about it */
export function bizcityClassifyComposioStatus(status: number): ComposioErrorKind {
  if (status === 401) return "auth";
  if (status === 402) return "credit";
  if (status === 403) return "permission";
  if (status === 404 || status === 410) return "not_found";
  if (status === 422) return "account_state";
  if (status === 429) return "rate";
  if (status === 400 || status === 413) return "bad_request";
  if (status === 408) return "timeout";
  return "provider";
}

const SECRET_KEY_RE = /(^|_)(access_token|refresh_token|id_token|token|client_secret|api_key|password|secret|authorization|cookie)$/i;

/** Drops every token-like field at any depth (page access tokens, oauth state). Bounded depth / breadth so a hostile payload cannot hang the cell. */
export function bizcityScrubSecrets(v: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (Array.isArray(v)) return v.slice(0, 500).map((x) => bizcityScrubSecrets(x, depth + 1));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (++n > 300) break;
      if (SECRET_KEY_RE.test(k)) continue;
      out[k] = bizcityScrubSecrets(x, depth + 1);
    }
    return out;
  }
  return v;
}

async function call<T>(method: string, path: string, body: unknown, timeoutMs: number): Promise<ComposioResult<T>> {
  if (!composioEnabled()) return { ok: false, error: { kind: "disabled", status: 0, message: "composio_disabled" } };
  if (env.COMPOSIO_API_KEY.trim() === "") return { ok: false, error: { kind: "auth", status: 0, message: "composio_key_missing" } };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await seam(`${env.COMPOSIO_BASE_URL.replace(/\/+$/, "")}${path}`, {
      method,
      headers: { "content-type": "application/json", accept: "application/json", "x-api-key": env.COMPOSIO_API_KEY },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: ctl.signal,
    });
    let data: unknown = null;
    try {
      data = JSON.parse(await res.text());
    } catch {
      /* non-JSON: judged by status */
    }
    if (res.status >= 400) {
      const e = data && typeof data === "object" ? ((data as Record<string, unknown>).error as Record<string, unknown> | undefined) : undefined;
      const msg = e && typeof e.message === "string" ? e.message : `HTTP ${res.status}`;
      return { ok: false, error: { kind: bizcityClassifyComposioStatus(res.status), status: res.status, message: msg.slice(0, 700) } };
    }
    return { ok: true, data: data as T };
  } catch (err) {
    const timeout = err instanceof Error && err.name === "AbortError";
    return { ok: false, error: { kind: timeout ? "timeout" : "network", status: 0, message: timeout ? "timeout" : "network" } };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- auth configs: one per toolkit, Composio-managed unless env pins one ---------------- */

const authConfigCache = new Map<ComposioToolkit, string>();

function pinnedAuthConfig(toolkit: ComposioToolkit): string {
  if (toolkit === "gmail") return env.COMPOSIO_AUTH_CONFIG_GMAIL.trim();
  if (toolkit === "googledrive") return env.COMPOSIO_AUTH_CONFIG_GOOGLEDRIVE.trim();
  if (toolkit === "facebook") return env.COMPOSIO_AUTH_CONFIG_FACEBOOK.trim();
  // toolkit mới: ghim bằng biến COMPOSIO_AUTH_CONFIG_<TOOLKIT> (không bắt buộc; không có ⇒ cell tự dùng config managed của Composio)
  return (process.env[`COMPOSIO_AUTH_CONFIG_${toolkit.toUpperCase()}`] ?? "").trim();
}

type AuthConfigList = { items?: { id?: string; status?: string; is_composio_managed?: boolean; toolkit?: { slug?: string } }[] };

/** env pin -> cached -> an existing ENABLED managed config of the project -> create one managed config (first connect only) */
export async function bizcityComposioAuthConfig(toolkit: ComposioToolkit): Promise<ComposioResult<string>> {
  const pinned = pinnedAuthConfig(toolkit);
  if (pinned) return { ok: true, data: pinned };
  const cached = authConfigCache.get(toolkit);
  if (cached) return { ok: true, data: cached };
  const list = await call<AuthConfigList>("GET", `/auth_configs?toolkit_slug=${encodeURIComponent(toolkit)}&is_composio_managed=true&limit=50`, undefined, 10_000);
  if (!list.ok) return list;
  const found = (list.data.items ?? []).find((a) => a.is_composio_managed && a.status !== "DISABLED" && (a.toolkit?.slug ?? toolkit) === toolkit && typeof a.id === "string");
  if (found?.id) {
    authConfigCache.set(toolkit, found.id);
    return { ok: true, data: found.id };
  }
  const made = await call<{ auth_config?: { id?: string } }>("POST", "/auth_configs", { toolkit: { slug: toolkit }, auth_config: { type: "use_composio_managed_auth" } }, 15_000);
  if (!made.ok) return made;
  const id = made.data.auth_config?.id;
  if (!id) return { ok: false, error: { kind: "provider", status: 0, message: "auth_config_missing" } };
  authConfigCache.set(toolkit, id);
  return { ok: true, data: id };
}

/* ---------------- connected accounts ---------------- */

export type ComposioLink = { connectedAccountId: string; redirectUrl: string; expiresAt: string };

/** [2026-10-16 07:36 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-LB1 — `composioUserId` = the Composio user the new login is created under (a person: bzc_t<tenant>_u<16 hex of user_ref>; the shop's Facebook: bzc_t<tenant>) */
export async function bizcityComposioCreateLink(tenantId: number, toolkit: ComposioToolkit, callbackUrl: string, composioUserId: string = bizcityComposioUserId(tenantId)): Promise<ComposioResult<ComposioLink>> {
  const ac = await bizcityComposioAuthConfig(toolkit);
  if (!ac.ok) return ac;
  const r = await call<{ connected_account_id?: string; redirect_url?: string; expires_at?: string }>(
    "POST",
    "/connected_accounts/link",
    { auth_config_id: ac.data, user_id: composioUserId, ...(callbackUrl ? { callback_url: callbackUrl } : {}) },
    15_000,
  );
  if (!r.ok) return r;
  if (!r.data.connected_account_id || !r.data.redirect_url) return { ok: false, error: { kind: "provider", status: 0, message: "link_incomplete" } };
  return { ok: true, data: { connectedAccountId: r.data.connected_account_id, redirectUrl: r.data.redirect_url, expiresAt: r.data.expires_at ?? "" } };
}

export type ComposioAccountState = { id: string; toolkit: string; status: string; disabled: boolean; statusReason: string };

/**
 * Reads one connected account AND proves it belongs to this tenant: Composio no longer returns `user_id` on a get,
 * so ownership is checked by listing with `user_ids=[bzc_t<tenant>]` filtered to that one id.
 */
export async function bizcityComposioGetAccount(tenantId: number, connectedAccountId: string, composioUserId?: string): Promise<ComposioResult<ComposioAccountState | null>> {
  const uid = composioUserId || (await storedUserId(tenantId, connectedAccountId));
  const q = `user_ids=${encodeURIComponent(uid)}&connected_account_ids=${encodeURIComponent(connectedAccountId)}&limit=1`;
  const r = await call<{ items?: { id?: string; status?: string; is_disabled?: boolean; status_reason?: string | null; toolkit?: { slug?: string } }[] }>("GET", `/connected_accounts?${q}`, undefined, 10_000);
  if (!r.ok) return r;
  const it = (r.data.items ?? []).find((x) => x.id === connectedAccountId);
  if (!it) return { ok: true, data: null };
  return { ok: true, data: { id: connectedAccountId, toolkit: it.toolkit?.slug ?? "", status: String(it.status ?? ""), disabled: !!it.is_disabled, statusReason: String(it.status_reason ?? "").slice(0, 200) } };
}

export async function bizcityComposioDeleteAccount(connectedAccountId: string): Promise<ComposioResult<true>> {
  const r = await call<unknown>("DELETE", `/connected_accounts/${encodeURIComponent(connectedAccountId)}`, undefined, 10_000);
  if (!r.ok && r.error.kind !== "not_found") return r;
  return { ok: true, data: true };
}

/* ---------------- tool execution ---------------- */

/**
 * Runs ONE whitelisted tool (the caller — composio-catalog — decides which slugs exist) on ONE connected account of ONE tenant.
 * Both `connected_account_id` AND `user_id` go to Composio, so a mismatched pair is refused there too (second lock after the cell's own table).
 */
export async function bizcityComposioExecute(tenantId: number, connectedAccountId: string, toolSlug: string, args: Record<string, unknown>, timeoutMs: number): Promise<ComposioResult<unknown>> {
  if (!/^[A-Z][A-Z0-9_]{2,80}$/.test(toolSlug)) return { ok: false, error: { kind: "bad_request", status: 0, message: "bad_tool_slug" } };
  const uid = await storedUserId(tenantId, connectedAccountId);
  const r = await call<{ data?: unknown; error?: string | null; successful?: boolean }>(
    "POST",
    `/tools/execute/${toolSlug}`,
    { connected_account_id: connectedAccountId, user_id: uid, arguments: args },
    timeoutMs,
  );
  if (!r.ok) return r;
  if (r.data.successful === false) return { ok: false, error: { kind: "provider", status: 200, message: String(r.data.error ?? "tool_failed").slice(0, 700) } };
  return { ok: true, data: bizcityScrubSecrets(r.data.data ?? null) };
}
