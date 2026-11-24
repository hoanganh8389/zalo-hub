import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve, type ServerType } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { CookieOptions } from "hono/utils/cookie";
import { env } from "../config/env.js";
import { createLogger } from "../shared/logger.js";
import { resolveClientIp } from "./client-ip.js";
import {
  allowLoginAttempt,
  checkPassword,
  clearLoginAttempts,
  createSessionToken,
  revokeSessionToken,
  verifySessionToken,
} from "./dashboard-auth.js";
import { setStoredPassword } from "./dashboard-password-store.js";
import { accountRoutes } from "./routes/account-routes.js";
import { agentRoutes } from "./routes/agent-routes.js";
import { contactRoutes } from "./routes/contact-routes.js";
import { outreachRoutes } from "./routes/outreach-routes.js"; // [2026-10-17 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1
import { logRoutes } from "./routes/log-routes.js";
import { memoryRoutes } from "./routes/memory-routes.js";
import { overviewRoutes } from "./routes/overview-routes.js";
import { llmPurposesRoutes } from "./routes/llm-purposes-routes.js"; // [2026-10-13 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10
import { manualPricesRoutes } from "./routes/manual-prices-routes.js"; // [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57
import { ledgerRoutes } from "./routes/ledger-routes.js"; // [2026-10-13 02:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4
import { providerReconcileRoutes } from "./routes/provider-reconcile-routes.js"; // [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33
import { providerRoutes } from "./routes/provider-routes.js";
import { scheduleRoutes } from "./routes/schedule-routes.js";
import { opsRoutes } from "./routes/ops-routes.js";
import { agentConfigRoutes } from "./routes/agent-config-routes.js"; // [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b
import { threadRoutes } from "./routes/thread-routes.js";
import { sessionRoutes } from "./routes/session-routes.js";
import { imageRoutes } from "./routes/image-routes.js";
import { platformMediaRoutes } from "./routes/platform-media-routes.js";
import { toolRoutes } from "./routes/tool-routes.js";
import { callsRoutes } from "./routes/calls-routes.js"; // [2026-10-27 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U4
import { toolKeysRoutes } from "./routes/tool-keys-routes.js"; // [2026-10-13 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13
import { traceRoutes } from "./routes/trace-routes.js";
import { tuningRoutes } from "./routes/tuning-routes.js";
import { entryMetaRoutes } from "./routes/entry-meta-routes.js"; // [2026-10-25 04:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 old-file re-read status
import { siteCrawlRoutes } from "./routes/site-crawl-routes.js"; // [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW — card "🌐 Học website"
import { docReadsRoutes } from "./routes/doc-reads-routes.js"; // [2026-10-25 09:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C1/C3 — menu "📄 Đọc tài liệu"
import { turnContextRoutes } from "./routes/turn-context-routes.js"; // [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C2
import { visionRoutes } from "./routes/vision-routes.js";
import { harnessRoutes } from "./routes/harness-routes.js"; // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7 — thẻ Tools → Harness
import { tenantPersonaRoutes } from "./routes/tenant-persona-routes.js";
// [2026-10-08 11:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1 — trang Client & MCP (client đã đưa gì cho cell)
import { clientMcpRoutes } from "./routes/client-mcp-routes.js";
// [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — trang Tư vấn (vết tư vấn, khoảng trống, đề xuất)
import { consultRoutes } from "./routes/consult-routes.js";

const log = createLogger("dashboard-server");
const SESSION_COOKIE = "dashboard_session";

/**
 * `secure` chỉ bật khi đứng sau proxy HTTPS: bật lúc chạy http://127.0.0.1 thì
 * trình duyệt không gửi cookie và không ai đăng nhập được.
 */
const SESSION_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  sameSite: "Lax",
  path: "/",
  secure: env.DASHBOARD_BEHIND_PROXY,
};

/**
 * Cache cho file tĩnh. Vite đặt hash vào tên file trong /assets/ nên cache
 * vĩnh viễn được; ảnh trong public/ giữ nguyên tên nên chỉ cache 1 ngày để
 * đổi logo không phải bảo user xóa cache. index.html không bao giờ cache -
 * nó là thứ trỏ tới bundle mới sau mỗi lần deploy.
 */
const setStaticCacheHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.ok) return;
  const p = c.req.path;
  if (p.startsWith("/assets/")) {
    c.header("Cache-Control", "public, max-age=31536000, immutable");
  } else if (/\.(webp|png|jpg|jpeg|svg|ico|woff2?)$/i.test(p)) {
    c.header("Cache-Control", "public, max-age=86400");
  } else {
    c.header("Cache-Control", "no-cache");
  }
};

/** Đường dẫn là một file tĩnh (có đuôi) - không bao giờ được trả index.html thay cho nó */
export const DUOI_FILE_TINH = /\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|js|mjs|css|map|json|txt)$/i;

/** Tách buildApp khỏi serve() để test gọi app.request() không cần mở port */
export function buildDashboardApp(): Hono {
  const app = new Hono();

  // Liveness - không auth, không cache (theo healthcheck rules)
  app.get("/api/health", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ ok: true });
  });

  app.post("/api/auth/login", async (c) => {
    const ip = resolveClientIp(c);
    if (!allowLoginAttempt(ip)) {
      return c.json({ error: "Thử quá nhiều lần, đợi 1 phút" }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as { password?: string } | null;
    if (!body?.password || !checkPassword(body.password)) {
      return c.json({ error: "Sai mật khẩu" }, 401);
    }

    clearLoginAttempts(ip);
    setCookie(c, SESSION_COOKIE, await createSessionToken(), {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60,
    });
    return c.json({ ok: true });
  });

  app.post("/api/auth/logout", async (c) => {
    // Xóa phiên trong DB, không chỉ xóa cookie ở client
    await revokeSessionToken(getCookie(c, SESSION_COOKIE));
    setCookie(c, SESSION_COOKIE, "", { ...SESSION_COOKIE_OPTIONS, maxAge: 0 });
    return c.json({ ok: true });
  });

  // Mọi API sau điểm này yêu cầu session hợp lệ
  app.use("/api/*", async (c, next) => {
    if (!(await verifySessionToken(getCookie(c, SESSION_COOKIE)))) {
      return c.json({ error: "Chưa đăng nhập" }, 401);
    }
    await next();
  });

  app.get("/api/auth/me", (c) => c.json({ ok: true }));

  /**
   * Đổi mật khẩu. BẮT BUỘC nhập lại mật khẩu hiện tại dù đã đăng nhập: cookie
   * bị mượn (máy bỏ quên, XSS) mà đổi được mật khẩu là khoá luôn chủ thật ra
   * ngoài. Vẫn tính vào rate-limit login vì đây là một chỗ đoán mật khẩu nữa.
   *
   * Đổi xong mọi phiên cũ hết hiệu lực (fingerprint đổi theo), nên cấp lại
   * cookie mới ngay cho chính người vừa đổi - không thì họ bị đá ra khỏi trang
   * mình đang đứng.
   */
  app.post("/api/auth/password", async (c) => {
    const ip = resolveClientIp(c);
    if (!allowLoginAttempt(ip)) {
      return c.json({ error: "Thử quá nhiều lần, đợi 1 phút" }, 429);
    }

    const body = (await c.req.json().catch(() => null)) as
      | { currentPassword?: string; newPassword?: string }
      | null;
    const hienTai = body?.currentPassword ?? "";
    const moi = body?.newPassword ?? "";

    if (!checkPassword(hienTai)) {
      return c.json({ error: "Mật khẩu hiện tại không đúng" }, 401);
    }
    // Khớp đúng ràng buộc của schema env - hai nơi lệch nhau thì đổi qua web
    // được một giá trị mà đặt trong .env lại bị từ chối lúc boot
    if (moi.length < 8) {
      return c.json({ error: "Mật khẩu mới phải từ 8 ký tự" }, 400);
    }
    if (moi === hienTai) {
      return c.json({ error: "Mật khẩu mới phải khác mật khẩu hiện tại" }, 400);
    }

    clearLoginAttempts(ip);
    await setStoredPassword(moi);
    // Phiên cũ (kể cả của chính người này) đã vô hiệu vì fingerprint đổi - cấp
    // cookie mới để họ đi tiếp, các thiết bị khác thì phải đăng nhập lại
    setCookie(c, SESSION_COOKIE, await createSessionToken(), {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60,
    });
    log.warn("Mật khẩu dashboard đã đổi - mọi phiên đăng nhập khác bị thu hồi");
    return c.json({ ok: true });
  });
  app.route("/api/calls", callsRoutes); // [2026-10-27 12:05 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-U4 — Lượt và công cụ (tool-fit@1)
  app.route("/api/overview", overviewRoutes);
  app.route("/api/ledger", ledgerRoutes); // [2026-10-13 02:52 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C4..C8 — Sổ cái token
  app.route("/api/ledger/provider-reconcile", providerReconcileRoutes); // [2026-10-13 07:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B33 — độ phủ nhà cung cấp
  app.route("/api/llm-purposes", llmPurposesRoutes); // [2026-10-13 07:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C10 — Mô hình theo mục đích
  app.route("/api/llm-manual-prices", manualPricesRoutes); // [2026-10-13 08:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B57 — bảng giá tay
  app.route("/api/threads", threadRoutes);
  // PHASE-0.91 R-CLIENT-TREE (doc 81 SS-B): Sessions theo cây client › nền tảng › kênh › session
  app.route("/api/sessions", sessionRoutes);
  app.route("/api/contacts", contactRoutes);
  app.route("/api/outreach", outreachRoutes); // [2026-10-17 01:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.120 S120-C1 - Danh bạ & gửi thay
  app.route("/api/provider", providerRoutes);
  app.route("/api/memories", memoryRoutes);
  app.route("/api/accounts", accountRoutes);
  app.route("/api/agents", agentRoutes);
  app.route("/api/tools", toolRoutes);
  // [2026-10-08 11:35 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.94-S94-C1 — Client & MCP: tools MCP · gói · kịch bản · thử câu · nhật ký đồng bộ theo client
  app.route("/api/client-mcp", clientMcpRoutes);
  // [2026-10-09 04:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G7 — /api/consult/summary · /gaps · /proposals (chỉ đọc, không UID/person_ref)
  app.route("/api/consult", consultRoutes);
  app.route("/api/tuning/context", turnContextRoutes); // [2026-10-24 03:50 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-C2 — Turn Context: config · turns · preview · eval (mounted before /api/tuning)
  app.route("/api/entry-meta", entryMetaRoutes); // [2026-10-25 04:34 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.137 — re-read sweep status (read-only)
  app.route("/api/site-crawl", siteCrawlRoutes); // [2026-11-23 11:18 AM Johnny Chu - Chu Hoàng Anh] HOTFIX-SITE-CRAWL-VIEW — GET status of the website jobs · POST /sweep (one beat now)
  app.route("/api/doc-reads", docReadsRoutes); // [2026-10-25 09:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.140 S140-C1/C3 — nhật ký đọc tài liệu (GET daily · GET list · POST :id/reread)
  app.route("/api/tuning", tuningRoutes);
  app.route("/api/vision", visionRoutes);
  app.route("/api/harness", harnessRoutes); // [2026-10-11 Johnny Chu - Chu Hoàng Anh] PHASE-0.101-S101-B7
  // PHASE-0.81 A5.3b: persona mặc định cho tenant zalo-hub chưa cấu hình (C-9)
  app.route("/api/tenant-persona", tenantPersonaRoutes);
  app.route("/api/image-gen", imageRoutes);
  // PHASE-0.85 §Z1.7: cấu hình nhà cung cấp nền tảng cho TTS/STT/nhạc/video/Apify của tenant
  app.route("/api/platform-media", platformMediaRoutes);
  app.route("/api/tool-keys", toolKeysRoutes); // [2026-10-13 09:27 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-C13 — Cấu hình › Khoá công cụ
  app.route("/api/traces", traceRoutes);
  app.route("/api/logs", logRoutes);
  app.route("/api/schedule", scheduleRoutes);
  app.route("/api/agent-config", agentConfigRoutes); // [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b — agent-config@1 (3 tầng: cell · tenant · số)
  app.route("/api/ops", opsRoutes); // [2026-10-21 09:14 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B5 — trang "Điều phối" (chỉ admin cell, Q127-1)

  // API không khớp route nào phải trả JSON 404, không được rơi xuống SPA
  // fallback bên dưới (client fetch JSON mà nhận HTML thì lỗi rất khó đọc)
  app.all("/api/*", (c) => c.json({ error: "Không tìm thấy endpoint" }, 404));

  // Production: serve SPA đã build (pnpm build:web). Dev thì dùng Vite (pnpm dev:web).
  // Fallback index.html cho mọi path còn lại để deep link (/sessions, /login)
  // load được khi F5 - đây là điều kiện để router dùng URL sạch, không cần hash.
  const thuMucWeb = timThuMucWebDist();
  if (thuMucWeb) {
    app.use("/*", setStaticCacheHeaders, serveStatic({ root: thuMucWeb }));
    // [2026-10-10 12:16 AM Johnny Chu - Chu Hoàng Anh] BIZCITY-BRAND-UI — chỉ deep link (không đuôi file) mới rơi về index.html. Một FILE
    // thiếu (ảnh/font/js chưa vào bản build) trả 404 thật: trước đây /logo….png thiếu nhận về index.html, <img> vỡ mà không log nào báo.
    app.get("*", (c, next) => (DUOI_FILE_TINH.test(c.req.path) ? c.text("Không tìm thấy file", 404) : next()), serveStatic({ path: path.join(thuMucWeb, "index.html") }));
  } else {
    // NÓI RA thay vì im lặng. Trước đây thiếu `web/dist` thì dashboard trả 404
    // trần cho mọi đường dẫn, không một dòng log nào - người ta ngồi đoán giữa
    // "quên build", "sai cổng" và "sai mật khẩu".
    log.warn(
      "Chưa có bản build của dashboard - chạy `pnpm build:web`. API vẫn hoạt động, chỉ giao diện là chưa có.",
    );
  }

  return app;
}

/**
 * Tìm thư mục `web/dist` KHÔNG phụ thuộc thư mục đang chạy.
 *
 * Bản trước dùng `path.resolve("web/dist")`, tức là bám vào `process.cwd()`.
 * Chạy bot từ thư mục khác (systemd `WorkingDirectory` khác, hay `node
 * /opt/bot/dist/src/index.js` từ `/`) là dashboard trả 404 trần cho mọi đường
 * dẫn mà không có dấu hiệu gì.
 *
 * Thử lần lượt: thư mục đang chạy, rồi các mốc suy từ vị trí CHÍNH FILE NÀY -
 * hai độ sâu vì lúc chạy `tsx` file nằm ở `src/server/`, còn sau `pnpm build`
 * thì ở `dist/src/server/`.
 */
function timThuMucWebDist(): string | null {
  const tuFile = path.dirname(fileURLToPath(import.meta.url));
  const ungVien = [
    path.resolve("web/dist"),
    path.resolve(tuFile, "../../web/dist"),
    path.resolve(tuFile, "../../../web/dist"),
  ];
  return ungVien.find((d) => fs.existsSync(d)) ?? null;
}

let server: ServerType | undefined;

/** Không set DASHBOARD_PASSWORD = không mở server (an toàn mặc định) */
export function startDashboardServer(): void {
  if (!env.DASHBOARD_PASSWORD) {
    log.warn("DASHBOARD_PASSWORD chưa set - dashboard tắt");
    return;
  }
  server = serve(
    { fetch: buildDashboardApp().fetch, port: env.DASHBOARD_PORT, hostname: "127.0.0.1" },
    (info) => log.info({ port: info.port }, "Dashboard sẵn sàng tại http://127.0.0.1:" + info.port),
  );
}

export function stopDashboardServer(): void {
  server?.close();
  server = undefined;
}
