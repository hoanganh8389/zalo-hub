import { Hono } from "hono";
import { makeRequireService, requireTenant, type WpEnv } from "./middleware.js";
import { accountRoutes } from "./routes/accounts.js";
import { actionRoutes } from "./routes/actions.js";
import { brainRoutes } from "./routes/brain.js";
import { brainUsageRoutes } from "./routes/brain-usage.js";
import { brainTestTurnRoutes } from "./routes/brain-test-turn.js";
import { configRoutes } from "./routes/config.js";
import { drainRoutes } from "./routes/drain.js";
import { healthRoutes } from "./routes/health.js";
import { hubPingRoutes } from "./routes/hub-ping.js";
import { outboundRoutes } from "./routes/outbound.js";
import { qrRoutes } from "./routes/qr.js";
import { tenantRoutes } from "./routes/tenants.js";
import { tenantEntitlementRoutes } from "./routes/tenant-entitlement.js";
import { guruInvalidateRoutes } from "./routes/guru-invalidate.js";
import { packsInvalidateRoutes } from "./routes/packs-invalidate.js";
import { deepAnalysisResultRoutes } from "./routes/deep-analysis-result.js";
import { twinAgentTurnRoutes } from "./routes/twin-agent-turn.js";
import { uidVerifyRoutes } from "./routes/uid-verify.js";
import { platformConfigRoutes } from "./routes/platform-config.js";
import { providersHealthRoutes } from "./routes/providers-health.js";
import { llmModelsRoutes } from "./routes/llm-models.js";

/**
 * Bề mặt `/wp/*` cho Hub (10 §3). Tách `buildWpApp()` khỏi `serve()` để test
 * gọi `app.request()` không cần mở cổng, và để `mock-cell` dùng chung.
 *
 * Thứ tự cổng: `requireService` cho MỌI `/wp/*`; `requireTenant` cho mọi
 * route trừ `/wp/health`, `/wp/metrics`, `/wp/hub-ping`, `/wp/platform/config`, `/wp/providers/health` (cell-wide).
 */
export function buildWpApp(
  options: { cellSecret?: () => string; hubPing?: Hono<WpEnv>; brainTestTurn?: Hono<WpEnv>; twinAgentTurn?: Hono<WpEnv> } = {},
): Hono<WpEnv> {
  const app = new Hono<WpEnv>();
  const requireService = makeRequireService(options.cellSecret);

  app.use("/wp/*", requireService);
  // Route không tenant
  app.route("/wp", healthRoutes);
  // Ping hai chiều Hub ↔ cell (cell-wide, không tenant; tài liệu 19)
  app.route("/wp", options.hubPing ?? hubPingRoutes);
  // PHASE-0.81 C-2 / C-6 (A8.1, A8.3): platform config của ops console + sức khoẻ provider - cell-wide
  app.route("/wp", platformConfigRoutes);
  app.route("/wp", providersHealthRoutes);
  // PHASE-0.81 A8.5: danh mục model OpenRouter nền tảng cho ops console (B4.4) - cell-wide
  app.route("/wp", llmModelsRoutes);
  // Route theo tenant
  const tenantOnly = new Hono<WpEnv>();
  tenantOnly.use("*", requireTenant);
  tenantOnly.route("/", accountRoutes);
  tenantOnly.route("/", qrRoutes);
  tenantOnly.route("/", outboundRoutes);
  tenantOnly.route("/", configRoutes);
  tenantOnly.route("/", actionRoutes);
  tenantOnly.route("/", brainRoutes);
  tenantOnly.route("/", brainUsageRoutes);
  // PHASE-0.80 doc 26 OB-7 — "Thử bot": một lượt agent không gửi Zalo, không ghi hội thoại
  tenantOnly.route("/", options.brainTestTurn ?? brainTestTurnRoutes);
  tenantOnly.route("/", tenantRoutes);
  tenantOnly.route("/", drainRoutes);
  // PHASE-0.81 C-1 / C-10 (A2.3, A6.7): snapshot quyền thương mại + báo đổi Guru/notebook
  tenantOnly.route("/", tenantEntitlementRoutes);
  tenantOnly.route("/", guruInvalidateRoutes);
  // PHASE-0.87 BC-3 (SEAM-5): gói chiếu đổi ⇒ kéo lại
  tenantOnly.route("/", packsInvalidateRoutes);
  // PHASE-0.87 BC-10 (SEAM-6): kết quả phân tích sâu từ site ⇒ chat 1-1 của UID chủ
  tenantOnly.route("/", deepAnalysisResultRoutes);
  // PHASE-0.87 BC-8 (SEAM-1 web): lượt TwinChat / Twin GPT chạy cùng runAgentTurn - chỉ Hub gọi, trả khung SSE
  tenantOnly.route("/", options.twinAgentTurn ?? twinAgentTurnRoutes);
  // PHASE-0.87 BC-11 (D-TAA-6): gửi link xác minh UID một lần tới chủ/nhân sự của số
  tenantOnly.route("/", uidVerifyRoutes);
  app.route("/wp", tenantOnly);

  app.all("/wp/*", (c) => c.json({ ok: false, error: "not_found", code: "not_found" }, 404));
  app.all("*", (c) => c.json({ ok: false, error: "not_found" }, 404));
  return app;
}
