import { reconcileTenant } from "../config-reconciler.js";
import { Hono } from "hono";
import { env } from "../../config/env.js";
import { catalogSelfCheckSummary } from "../../contracts/catalog-selfcheck.js";
import { CELL_VERSION } from "../errors.js";
import type { WpEnv } from "../middleware.js";
import { evaluate, getSnapshot } from "../../brain-core/entitlement/store.js";
import { providersHealth } from "../../brain-core/platform/providers-health.js";
import { accountBelongsToTenant } from "../../tenant/tenant-registry.js";

/**
 * Ping hai chiều Hub ↔ cell (tài liệu 19 §3). Hub gọi `POST /wp/hub-ping {nonce}` (Bearer cell secret, như mọi `/wp/*`);
 * cell dùng CHÍNH cấu hình nó gửi event thật (`HUB_BASE_URL` + `CELL_SECRET`) để gọi ngược:
 *
 *   C1 `POST <HUB_BASE_URL>/zalo-hub/cell-ping {nonce}` - Hub nhận diện cell bằng secret và trả lại nonce
 *      ⇒ chứng minh đường cell → Hub của hub-sink/outbox sống và trỏ ĐÚNG Hub đã gọi nó (nonce khớp).
 *   PHASE-0.81 A8.4 (D-S81-1): lượt tenant không còn đi Branch 21 nên hai phép kiểm sau đổi nguồn:
 *   C2 `openrouter` - khoá nền tảng của cell tới được OpenRouter không (`GET <openrouter>/models`, cache 30 s, C-6).
 *      Không tiêu token; chỉ trả configured/reachable/latency/last_error (không khoá).
 *   C3 (tuỳ chọn, khi Hub gửi `probe:{key_id,account_id}`) `snapshot` - cell có snapshot C-1 của key đó chưa, còn hạn
 *      không, `allowed` không, và account có thuộc key trên CHÍNH cell này không. `verdict` = đúng lý do cổng A2.4 trả.
 *
 * Không trả secret, không trả body thô của Hub ngoài vài trường nhận diện. Timeout ngắn để nút trên Hub không treo.
 */

type Fetch = typeof fetch;

async function goi(f: Fetch, url: string, init: RequestInit, timeoutMs: number) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await f(url, { ...init, signal: ctl.signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, latency_ms: Date.now() - t0, body, error: "" };
  } catch (err) {
    return { status: 0, latency_ms: Date.now() - t0, body: null, error: err instanceof Error ? err.name === "AbortError" ? "timeout" : err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

const chon = (o: unknown, keys: string[]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  if (o && typeof o === "object") for (const k of keys) if (k in o) out[k] = (o as Record<string, unknown>)[k];
  return out;
};

export function makeHubPingRoutes(fetchImpl: () => Fetch = () => fetch) {
  return new Hono<WpEnv>().post("/hub-ping", async (c) => {
    const req = (await c.req.json().catch(() => null)) as { nonce?: unknown; probe?: { key_id?: unknown; account_id?: unknown } } | null;
    const nonce = typeof req?.nonce === "string" ? req.nonce.slice(0, 128) : "";
    const probeKey = Number(req?.probe?.key_id);
    const rawAccount = req?.probe?.account_id;
    const probeAccount = typeof rawAccount === "string" || typeof rawAccount === "number" ? String(rawAccount).slice(0, 64) : "";
    const base = env.HUB_BASE_URL.replace(/\/+$/, "");
    const f = fetchImpl();

    const ping = await goi(
      f,
      `${base}/zalo-hub/cell-ping`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.CELL_SECRET}`,
          "x-bizcity-cell-id": env.CELL_ID,
        },
        body: JSON.stringify({ nonce, cell_version: CELL_VERSION, contract: "zalo-hub-bridge/1.0", ...catalogSelfCheckSummary() }),
      },
      8_000,
    );
    const or = (await providersHealth({ fetch: f })).providers.find((p) => p.id === "openrouter")!;

    let snapshot: Record<string, unknown> | undefined;
    if (Number.isInteger(probeKey) && probeKey > 0 && probeAccount !== "") {
      const snap = await getSnapshot(probeKey);
      const quyen = await evaluate(probeKey);
      snapshot = {
        present: snap !== null,
        allowed: snap?.allowed ?? false,
        reason: snap?.reason ?? "",
        budget_state: snap?.budget.state ?? "",
        updated_at: snap?.updated_at ?? "",
        expires_at: snap?.expires_at ?? "",
        account_on_key: accountBelongsToTenant(probeAccount, probeKey),
        verdict: quyen.ok ? "ok" : `ai_denied:${quyen.reason}`,
      };
    }

    // R7 (D-ZA-2): đối soát cấu hình của key thử NGAY - vừa là phép kiểm (site ↔ Hub ↔ cell có cùng version không),
    // vừa tự sửa (thiếu thì kéo về). Chỉ trả mã + version, không trả nội dung cấu hình.
    let reconcile: { code: string; version?: number } | undefined;
    if (Number.isInteger(probeKey) && probeKey > 0 && probeAccount !== "") {
      reconcile = await reconcileTenant(probeKey, { fetch: f }).catch((err: unknown) => ({ code: err instanceof Error ? `error:${err.message.slice(0, 80)}` : "error" }));
    }

    const hubBody = chon(ping.body, ["ok", "code", "nonce", "cell_id", "claimed_cell_id", "cell_id_match", "contract", "hub_version", "router_schema", "master_schema", "server_time", "branch21"]);
    return c.json({
      ok: ping.status === 200 && hubBody.ok === true && hubBody.nonce === nonce,
      cell_id: env.CELL_ID,
      version: CELL_VERSION,
      hub_base_host: (() => {
        try {
          return new URL(base).host;
        } catch {
          return "";
        }
      })(),
      cell_secret_set: env.CELL_SECRET !== "",
      hub_ping: { status: ping.status, latency_ms: ping.latency_ms, error: ping.error, body: hubBody },
      openrouter: { configured: or.configured, reachable: or.reachable, latency_ms: or.latency_ms, last_error: or.last_error },
      ...(snapshot ? { snapshot } : {}),
      ...(reconcile ? { config_reconcile: reconcile } : {}),
    });
  });
}

export const hubPingRoutes = makeHubPingRoutes();
