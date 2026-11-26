import { Hono } from "hono";
import { makeRequireService, requireTenant, type WpEnv } from "./middleware.js";
import { accountRoutes } from "./routes/accounts.js";
import { actionRoutes } from "./routes/actions.js";
import { brainRoutes } from "./routes/brain.js";
import { brainUsageRoutes } from "./routes/brain-usage.js";
import { brainTestTurnRoutes } from "./routes/brain-test-turn.js";
import { configRoutes } from "./routes/config.js";
import { drainRoutes } from "./routes/drain.js";
import { outreachRoutes } from "./routes/outreach.js";
import { broadcastRoutes } from "./routes/broadcast.js"; // [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B8
import { healthRoutes } from "./routes/health.js";
import { hubPingRoutes } from "./routes/hub-ping.js";
import { outboundRoutes } from "./routes/outbound.js";
import { channelCommandRoutes } from "./routes/channel-commands.js"; // PHASE-018 S018-7
import { qrRoutes } from "./routes/qr.js";
import { fbLoginRoutes } from "./routes/fb-login.js"; // [2026-11-24 Johnny Chu - Chu Hoàng Anh] PHASE-017 Z7
import { tenantRoutes } from "./routes/tenants.js";
import { tenantEntitlementRoutes } from "./routes/tenant-entitlement.js";
import { tenantLedgerRoutes } from "./routes/tenant-ledger.js"; // [2026-10-13 02:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8
import { guruInvalidateRoutes } from "./routes/guru-invalidate.js";
import { packsInvalidateRoutes } from "./routes/packs-invalidate.js";
import { deepAnalysisResultRoutes } from "./routes/deep-analysis-result.js";
import { docExtractRoutes } from "./routes/doc-extract.js"; // PHASE-0.99 S99-P36
import { notebookLearnedRoutes } from "./routes/notebook-learned.js"; // PHASE-0.99 S99-P46
import { channelInboundRoutes } from "./routes/channel-inbound.js";
import { jobsRoutes } from "./routes/jobs.js";
import { questAnswerRoutes } from "./routes/quest-answer.js"; // [2026-10-21 11:19 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 // [2026-10-17 02:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3
import { skillsReadinessRoutes } from "./routes/skills-readiness.js"; // [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2
import { userWorkspaceRoutes } from "./routes/user-workspace.js"; // [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5
import { composioRoutes } from "./routes/composio.js"; // [2026-10-15 02:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B5
import { channelConfigRoutes } from "./routes/channel-config.js"; // [2026-10-14 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B13/B14
import { twinAgentTurnRoutes } from "./routes/twin-agent-turn.js";
import { cellChatRoutes } from "./routes/cell-chat.js"; // [2026-10-12 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B8/B12
import { webHomeRoutes } from "./routes/web-home.js";
import { verticalsRoutes } from "./routes/verticals.js";
import { uidVerifyRoutes } from "./routes/uid-verify.js";
// [2026-10-07 01:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.92-S92-SC-23 — owner-uid-claim@1
import { ownerClaimRoutes } from "./routes/owner-claim.js";
// [2026-10-07 11:53 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-B1/B2/B3 — registry kịch bản site ⇄ cell: trạng thái gói, thử khô, nhật ký nhận diện
import { scenarioStatusRoutes } from "./routes/scenario-status.js";
import { scenarioDryRunRoutes } from "./routes/scenario-dry-run.js";
import { scenarioMatchLogRoutes } from "./routes/scenario-match-log.js";
import { consultAdviceDraftRoutes } from "./routes/consult-advice-draft.js";
// [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B8/B10 — tab "Thử kịch bản tự do": lát cắt tool, tạo việc thử, sổ việc, dừng
import { harnessRoutes } from "./routes/harness.js";
import { harnessMcpRoutes } from "./routes/harness-mcp.js";
import { skillsPlanRoutes } from "./routes/skills-plan.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B10
import { platformConfigRoutes } from "./routes/platform-config.js";
import { providersHealthRoutes } from "./routes/providers-health.js";
import { llmModelsRoutes } from "./routes/llm-models.js";
import { llmOpsRoutes } from "./routes/llm-ops.js"; // [2026-10-13 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53
import { llmToolRoutes } from "./routes/llm-gateway-tools.js"; // [2026-10-13 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54..B56
import { llmAstroRoutes } from "./routes/llm-gateway-astro.js"; // [2026-10-13 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60
import { llmCapabilitiesRoutes, llmGatewayRoutes } from "./routes/llm-gateway.js"; // [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40/B41/B42
import { toolsCatalogRoutes } from "./routes/tools-catalog.js";
import { contractsSelfcheckRoutes } from "./routes/contracts-selfcheck.js";

/**
 * Bề mặt `/wp/*` cho Hub (10 §3). Tách `buildWpApp()` khỏi `serve()` để test
 * gọi `app.request()` không cần mở cổng, và để `mock-cell` dùng chung.
 *
 * Thứ tự cổng: `requireService` cho MỌI `/wp/*`; `requireTenant` cho mọi
 * route trừ `/wp/health`, `/wp/metrics`, `/wp/hub-ping`, `/wp/platform/config`, `/wp/providers/health` (cell-wide).
 */
export function buildWpApp(
  options: { cellSecret?: () => string; hubPing?: Hono<WpEnv>; brainTestTurn?: Hono<WpEnv>; twinAgentTurn?: Hono<WpEnv>; channelInbound?: Hono<WpEnv>; harnessMcp?: Hono } = {},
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
  app.route("/wp", llmCapabilitiesRoutes); // [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B40 - cell-llm@1 capabilities (cell-wide)
  // PHASE-0.89 S89-C1: danh mục tool của cell cho form gói của Hub (cell-tool-catalog@1) - cell-wide, không tenant
  app.route("/wp", toolsCatalogRoutes);
  // Cell tự kiểm danh mục tool với hợp đồng (service auth only, cell-wide)
  app.route("/wp", contractsSelfcheckRoutes);
  // Route theo tenant
  const tenantOnly = new Hono<WpEnv>();
  tenantOnly.use("*", requireTenant);
  tenantOnly.route("/", accountRoutes);
  tenantOnly.route("/", qrRoutes);
  tenantOnly.route("/", fbLoginRoutes); // PHASE-017 Z7 — đăng nhập nick Facebook cá nhân
  tenantOnly.route("/", outboundRoutes);
  tenantOnly.route("/", channelCommandRoutes); // [2026-11-26 08:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-018 S018-7 — lệnh bizcity_channel_command@1 của Open CRM
  tenantOnly.route("/", configRoutes);
  tenantOnly.route("/", actionRoutes);
  tenantOnly.route("/", brainRoutes);
  tenantOnly.route("/", brainUsageRoutes);
  // PHASE-0.80 doc 26 OB-7 — "Thử bot": một lượt agent không gửi Zalo, không ghi hội thoại
  tenantOnly.route("/", options.brainTestTurn ?? brainTestTurnRoutes);
  tenantOnly.route("/", tenantRoutes);
  tenantOnly.route("/", drainRoutes);
  tenantOnly.route("/", broadcastRoutes); // [2026-10-28 06:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.146 S146-B8 - lịch + lần chạy thông báo nhóm (relay brain/broadcast/* của Hub)
  tenantOnly.route("/", outreachRoutes); // [2026-10-17 11:26 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-B13 - danh bạ + sổ gửi thay cho site client
  // PHASE-0.81 C-1 / C-10 (A2.3, A6.7): snapshot quyền thương mại + báo đổi Guru/notebook
  tenantOnly.route("/", tenantEntitlementRoutes);
  tenantOnly.route("/", llmOpsRoutes); // [2026-10-13 07:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B50..B53 - cell-llm@1 W-R2: rerank, vision, ocr, transcribe, images
  tenantOnly.route("/", llmToolRoutes); // [2026-10-13 07:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B54..B56 - cell-llm@1 W-R3: search, video, piapi (+ status)
  tenantOnly.route("/", llmAstroRoutes); // [2026-10-13 09:46 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B60 - cell-llm@1 W-R4a: astrology (natal, transit, western/natal, western/transits, utilities/*)
  tenantOnly.route("/", llmGatewayRoutes); // [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B41/B42 - cell-llm@1 chat (JSON+SSE) + embeddings
  tenantOnly.route("/", tenantLedgerRoutes); // [2026-10-13 02:08 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B8 - Hub đọc lại hàng sổ thiếu (ledger-close@1)
  tenantOnly.route("/", guruInvalidateRoutes);
  // PHASE-0.87 BC-3 (SEAM-5): gói chiếu đổi ⇒ kéo lại
  tenantOnly.route("/", packsInvalidateRoutes);
  // PHASE-0.87 BC-10 (SEAM-6): kết quả phân tích sâu từ site ⇒ chat 1-1 của UID chủ
  tenantOnly.route("/", deepAnalysisResultRoutes);
  // PHASE-0.99 S99-P46 (SEAM-8): capture Zalo học xong (bước 3) ⇒ một tin "đã học xong" vào chat 1-1 của UID chủ
  tenantOnly.route("/", notebookLearnedRoutes);
  tenantOnly.route("/", docExtractRoutes); // PHASE-0.99 S99-P36
  // PHASE-0.87 BC-8 (SEAM-1 web): lượt TwinChat / Twin GPT chạy cùng runAgentTurn - chỉ Hub gọi, trả khung SSE
  tenantOnly.route("/", options.twinAgentTurn ?? twinAgentTurnRoutes);
  tenantOnly.route("/", cellChatRoutes); // [2026-10-12 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.105 S105-B8/B12 - cell-chat@1: capabilities, history, skills
  // PHASE-0.90 S90-F3 (channel-inbound@1): một lượt chăm sóc khách của kênh ngoài (Messenger, Facebook…) - luôn là khách, trả JSON
  tenantOnly.route("/", options.channelInbound ?? channelInboundRoutes);
  tenantOnly.route("/", jobsRoutes); // [2026-10-17 02:11 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-J3 - GET /wp/jobs/:id (owner only, job-result@1)
  tenantOnly.route("/", skillsReadinessRoutes); // [2026-10-17 03:28 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.117 S117-K2 - GET /wp/skills/readiness (per person, computed only here)
  tenantOnly.route("/", userWorkspaceRoutes); // [2026-10-16 09:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.116 S116-I5 - user-workspace@1: the cell keeps each person's bundle
  tenantOnly.route("/", questAnswerRoutes); // [2026-10-21 11:19 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1.7 C2 - POST /wp/composio/quest/answer (Quest Map answers; before composioRoutes)
  tenantOnly.route("/", composioRoutes); // [2026-10-15 02:56 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.113 S113-B5 - composio-connect@1: Gmail/Drive/Facebook via Composio (Hub-signed)
  tenantOnly.route("/", channelConfigRoutes); // [2026-10-14 07:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.109 S109-B13/B14 - channel-config@1: pages, Guru, tools, secrets (Hub-signed)
  tenantOnly.route("/", verticalsRoutes); // PHASE-0.89 S89-B1 - brain-vertical@1 picker list
  tenantOnly.route("/", webHomeRoutes); // PHASE-0.90 S90-W2 - owner/staff of the web channel of a tenant with no number
  // PHASE-0.87 BC-11 (D-TAA-6): gửi link xác minh UID một lần tới chủ/nhân sự của số
  tenantOnly.route("/", uidVerifyRoutes);
  tenantOnly.route("/", ownerClaimRoutes); // PHASE-0.92 S92-SC-23 - mã BIZ ###### ⇒ UID Zalo của chủ/nhân sự
  // PHASE-0.94 S94-B1/B2/B3 - site soi được cell: gói kịch bản đang giữ, thử một câu, nhật ký nhận diện
  tenantOnly.route("/", scenarioStatusRoutes);
  tenantOnly.route("/", scenarioDryRunRoutes);
  tenantOnly.route("/", scenarioMatchLogRoutes);
  tenantOnly.route("/", consultAdviceDraftRoutes); // [2026-10-09 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F5 - nháp meta tư vấn cho nút "Gợi ý từ mô tả"
  tenantOnly.route("/", skillsPlanRoutes); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S102-B10 - /wp/skills/{understand,plan}
  tenantOnly.route("/", harnessRoutes); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B8/B10 - /wp/harness/*
  app.route("/wp", tenantOnly);
  // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B1 — proxy MCP cho harness: NGOÀI /wp (không CELL_SECRET), token riêng HARNESS_MCP_TOKEN, loopback
  app.route("/harness", options.harnessMcp ?? harnessMcpRoutes);

  app.all("/wp/*", (c) => c.json({ ok: false, error: "not_found", code: "not_found" }, 404));
  app.all("*", (c) => c.json({ ok: false, error: "not_found" }, 404));
  return app;
}
