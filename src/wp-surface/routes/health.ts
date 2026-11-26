import { Hono } from "hono";
import { listAccounts, listAccountsOfTenant } from "../../config/account-store.js";
import { env } from "../../config/env.js";
import { catalogSelfCheckSummary } from "../../contracts/catalog-selfcheck.js";
import { getDb, storeDriver } from "../../db/index.js";
import { outboxStats } from "../../hub-sink/outbox-store.js";
import { activeThreadCount } from "../../middleware/message-batcher.js";
import { pendingSendThreadCount } from "../../middleware/rate-limiter.js";
import { documentSemaphoreSnapshot } from "../../documents/document-semaphore.js";
import { renderPrometheus } from "../../shared/metrics.js";
import { listAudit } from "../../tenant/audit-log.js";
import { quotaSnapshot } from "../../tenant/tenant-quota.js";
import { CELL_VERSION } from "../errors.js";
import { accountOfTenant, notFoundAccount, requireTenant, type WpEnv } from "../middleware.js";
import { wpRuntime } from "../runtime.js";
import { fbDiagnostics, isFbAccountRunning } from "../../facebook/fb-account-manager.js";

const startedAt = Date.now();

/**
 * `/wp/health` (parity zca: `ok, version, uptime_s, accounts{total,connected,
 * personal,oa}`) + phần riêng của cell (`cell_id`, `store`, `outbox`).
 * `/wp/diagnostics` theo account của tenant (D-L13: kèm độ sâu outbox).
 * `/wp/metrics` (1c-5): text Prometheus toàn cell - chỉ cần cell secret.
 */
export const healthRoutes = new Hono<WpEnv>()
  .get("/health", async (c) => {
    const all = await listAccounts();
    const rt = wpRuntime();
    let connected = 0;
    for (const a of all) if (rt.isAccountRunning(a.id) || isFbAccountRunning(a.id)) connected += 1;
    // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z9 — `personal` = số Zalo (parity zca); nick Facebook đếm riêng, khoá chỉ có khi cell bật FB
    const fb = all.filter((a) => a.platform === "facebook_personal");
    const ob = await outboxStats();
    return c.json({
      ok: true,
      version: CELL_VERSION,
      contract: "zalo-hub-bridge/1.0",
      cell_id: env.CELL_ID,
      uptime_s: Math.floor((Date.now() - startedAt) / 1000),
      accounts: {
        total: all.length, connected, personal: all.length - fb.length, oa: 0,
        ...(env.FB_PERSONAL_ENABLED ? { facebook_personal: { total: fb.length, connected: fb.filter((a) => isFbAccountRunning(a.id)).length, max: env.FB_MAX_ACCOUNTS } } : {}),
      },
      store: { driver: storeDriver(), ok: await getDb().ping() },
      outbox: { pending: ob.pending, dead: ob.dead },
      ...catalogSelfCheckSummary(),
    });
  })

  .get("/diagnostics", requireTenant, async (c) => {
    const accountId = c.req.query("accountId") ?? "";
    if (!accountId) return c.json({ ok: false, error: "account_id_required" }, 400);
    const acc = await accountOfTenant(c, accountId);
    if (!acc) return notFoundAccount(c);
    const rt = wpRuntime();
    const laFb = acc.platform === "facebook_personal";
    const running = laFb ? isFbAccountRunning(acc.id) : rt.isAccountRunning(acc.id);
    const ob = await outboxStats(acc.tenantId);
    const audit = await listAudit(acc.tenantId, 50);
    const limitRaw = Number(c.req.query("limit") ?? 100);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 100, 1), 500);
    return c.json({
      ok: true,
      success: true,
      contract_version: "1.0",
      checked_at: new Date().toISOString(),
      process: { status: "alive", uptime_s: Math.floor((Date.now() - startedAt) / 1000), cell_id: env.CELL_ID },
      service: {
        status: running ? "healthy" : "session_disconnected",
        account_status: acc.status,
        ai_enabled: acc.aiEnabled,
        mode: acc.mode,
        draining: acc.draining,
      },
      scope: { account_id: acc.id, account_found: true },
      // PHASE-017 Z9: pid bridge, connected, e2ee_ready, lần nhận / gửi cuối, lỗi cuối — không cookie, không nội dung tin
      ...(laFb ? { facebook: fbDiagnostics(acc.id) ?? { connected: false } } : {}),
      outbox: ob,
      summary: {
        returned: Math.min(limit, audit.length),
        error_count: 0,
        retry_count: ob.pending,
        dead_letter_count: ob.dead,
      },
      events: audit.slice(0, limit).filter((e) => e.accountId === "" || e.accountId === acc.id),
      next_cursor: null,
    });
  })

  // Parity zca `POST /wp/test-echo`: Hub/vận hành kiểm nhanh đường M2M + cell secret
  .post("/test-echo", async (c) => c.json({ ok: true, echo: (await c.req.json().catch(() => null)) ?? null, ts: Date.now() }))

  .get("/metrics", async (c) => {
    const ob = await outboxStats();
    const q = quotaSnapshot();
    const doc = documentSemaphoreSnapshot();
    const gauges = [
      { name: "zalohub_outbox_pending", help: "Event chờ gửi Hub", value: ob.pending },
      { name: "zalohub_outbox_dead", help: "Event chết sau nhiều lần thử", value: ob.dead },
      { name: "zalohub_batch_queue", help: "Batch đang đỗ + thread đang chạy", value: activeThreadCount() },
      { name: "zalohub_send_queue_threads", help: "Thread đang có tin chờ gửi", value: pendingSendThreadCount() },
      { name: "zalohub_document_render_active", help: "Tài liệu đang dựng", value: doc.active },
      { name: "zalohub_document_render_queued", help: "Tài liệu chờ dựng", value: doc.queued },
      { name: "zalohub_rss_bytes", help: "RSS tiến trình", value: process.memoryUsage().rss },
      ...q.tenants.flatMap((t) => [
        { name: "zalohub_tenant_turns_active", help: "Lượt agent đang chạy", value: t.active, labels: { tenant: t.tenantId } },
        { name: "zalohub_tenant_turns_queued", help: "Lượt agent xếp hàng", value: t.queued, labels: { tenant: t.tenantId } },
        { name: "zalohub_tenant_circuit_open", help: "Mạch LLM đang mở", value: t.circuitOpen ? 1 : 0, labels: { tenant: t.tenantId } },
      ]),
    ];
    c.header("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return c.body(renderPrometheus(gauges));
  })

  /** Số account của tenant - dùng bởi Hub để đối chiếu `capacity_accounts` */
  .get("/tenants/me", requireTenant, async (c) => {
    const t = c.get("tenant");
    const accounts = await listAccountsOfTenant(t.keyId);
    return c.json({
      ok: true,
      key_id: t.keyId,
      client_instance_id: t.tenant.clientInstanceId,
      status: t.tenant.status,
      config_version: t.tenant.configVersion,
      accounts: accounts.length,
    });
  });
