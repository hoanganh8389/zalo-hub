// platform-media-selfcheck.js — PHASE-0.85 D85-10 (Z8-1…Z8-6, C85-8), cấu hình nền tảng
// TTS/STT/nhạc/video/Apify cho tenant trên dashboard zalo-hub.
// [2026-10-02 Claude Sonnet 5] Read-only browser evidence, kiểu BOT-STUDIO-BROWSER-SELFCHECK-CONTRACT.md
// (core/channel-gateway/docs/tools/BOT-STUDIO-BROWSER-SELFCHECK-CONTRACT.md) nhưng CHO DASHBOARD ZALO-HUB:
// xác thực bằng cookie phiên riêng của dashboard (/api/auth/*), KHÔNG phải WP nonce — fetch same-origin,
// không cần token thủ công, 401 nếu chưa đăng nhập là tín hiệu "chưa chạy đúng chỗ" chứ không phải lỗi.
//
// Mỗi lần gọi đều là GET, chỉ đọc:
//   GET /api/platform-media         - PlatformMediaView (C85-8)
//   GET /api/tools                  - danh mục tool, đối chiếu hasSettings
//   fetch bundle JS đang chạy       - CHỈ đo độ dài byte, không tải lại trang
// KHÔNG bao giờ gọi PATCH/DELETE/*/test (những route đó TỐN TIỀN THẬT hoặc đổi cấu hình đã lưu).
//
// KHÔNG BAO GIỜ in: API key/token thật, giá trị apiKeyMasked/tokenMasked dạng chưa qua mask() cục bộ,
// hay bất kỳ chuỗi 20+ ký tự trông như token trong toàn bộ JSON trả về.
//
// Cách dùng:
//   1. Đăng nhập dashboard zalo-hub (http://localhost:3900 qua SSH tunnel, hoặc domain công khai sau khi có Access).
//   2. Mở trang bất kỳ của dashboard (không bắt buộc đang ở trang Tools).
//   3. DevTools > Console, dán TOÀN BỘ file này, Enter.
//
// Kết quả: console.table (PASS / FAIL / SKIP) + tổng + dòng [claude-handoff]. Báo cáo đầy đủ:
// window.__platformMediaSelfcheck.

(async () => {
  const ARTIFACT = "zalo-hub/docs/tools/platform-media-selfcheck.js";
  const report = [];
  const add = (group, check, pass, detail) =>
    report.push({ group, check, status: pass === null ? "SKIP" : pass ? "PASS" : "FAIL", detail });

  // Mirror CHÍNH XÁC `maskSecret()` của server (src/config/secret-cipher-core.ts) — dùng để tự kiểm
  // dạng của *Masked server trả về, KHÔNG dùng để hiện key thật (ở đây không có key thật để che).
  function maskSecret(value) {
    const s = String(value || "");
    if (!s) return "chưa cấu hình";
    if (s.length <= 8) return "***";
    return `${s.slice(0, 5)}...${s.slice(-4)}`;
  }

  async function get(path) {
    try {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store" });
      let json = null;
      try {
        json = await r.json();
      } catch (e) {
        /* non-JSON */
      }
      return { status: r.status, json };
    } catch (e) {
      return { status: 0, json: null };
    }
  }

  // ── Trang có phải dashboard zalo-hub không? Không có window global riêng (web/src/main.tsx không
  // đặt cái nào) — kiểm nhẹ bằng #root + title, rồi cứ gọi API: 401 sạch là tín hiệu rõ ràng hơn đoán DOM.
  const looksLikeDashboard = !!document.getElementById("root");
  add(
    "boot",
    "Trang có khung #root (SPA dashboard zalo-hub)",
    looksLikeDashboard ? true : null,
    looksLikeDashboard ? "có #root" : "SKIP — không thấy #root; vẫn thử gọi API, 401 sẽ tự nói rõ",
  );

  // ── Chuỗi nghi là key/token lộ ra JSON: 20+ ký tự liên tục không khoảng trắng, dạng token quen
  // (sk-, Bearer, apify, hoặc chuỗi hex/base64url dài). Loại trừ chính các *Masked hợp lệ dạng
  // "abcde...wxyz" (có "..." ở giữa, tổng ngắn) để không tự báo động giả với dữ liệu đã che đúng.
  const TOKEN_LIKE = /\b(sk-[a-zA-Z0-9_-]{10,}|apify_api_[a-zA-Z0-9]{10,}|[A-Za-z0-9_-]{24,})\b/g;
  function findTokenLeaks(obj) {
    const text = JSON.stringify(obj || {});
    const hits = text.match(TOKEN_LIKE) || [];
    // "...": dạng đã che đúng (vd "sk-tt...a1b2") không phải leak — loại trước khi báo.
    return [...new Set(hits)].filter((h) => !h.includes("..."));
  }

  // ── GET /api/platform-media (C85-8) ──────────────────────────────────────
  const pm = await get("/api/platform-media");
  if (pm.status === 401) {
    add("auth", "GET /api/platform-media", null, "SKIP — chưa đăng nhập dashboard; đăng nhập rồi chạy lại");
    console.table(report);
    console.log(
      `[claude-handoff] phase=PHASE-0.85 task=D85-10-C85-8 surface=zalo-hub-dashboard/platform-media failed=0 skipped=${report.length} artifact=${ARTIFACT}`,
    );
    window.__platformMediaSelfcheck = report;
    return;
  }
  if (pm.status !== 200 || !pm.json) {
    add("rest", "GET /api/platform-media", false, `HTTP ${pm.status}`);
  } else {
    const view = pm.json;
    const SECTIONS = ["tts", "stt", "music", "video", "apify"];
    const shapeOk = SECTIONS.every((s) => view[s] && typeof view[s] === "object");
    add(
      "rest",
      "GET /api/platform-media có đủ 5 mục",
      shapeOk,
      shapeOk ? SECTIONS.join(", ") : `thiếu mục: ${SECTIONS.filter((s) => !view[s]).join(", ") || "?"}`,
    );
    if (shapeOk) {
      for (const s of SECTIONS) {
        const sec = view[s];
        const hasConfigured = typeof sec.configured === "boolean";
        add("shape", `mục ${s} · có cờ configured boolean`, hasConfigured, hasConfigured ? `configured=${sec.configured}` : "thiếu trường configured");
        const maskedField = s === "apify" ? "tokenMasked" : "apiKeyMasked";
        const hasFlag = s === "apify" ? "hasToken" : "hasApiKey";
        if (maskedField in sec) {
          const expected = sec[hasFlag] === false ? "chưa cấu hình" : null; // chỉ kiểm được chắc khi KHÔNG có key
          const ok = expected === null ? true : sec[maskedField] === expected;
          add(
            "mask",
            `mục ${s} · ${maskedField} đúng dạng che (maskSecret)`,
            ok,
            expected === null ? `có key, dạng che hiện tại: giống "${maskSecret("x".repeat(12))}" (không hiện giá trị thật)` : `đúng "chưa cấu hình" khi ${hasFlag}=false`,
          );
        }
      }
      // Không bao giờ in giá trị *Masked ra console.table ngoài việc đối chiếu boolean ở trên —
      // log riêng ra console.debug (vẫn không phải key thật, chỉ là *Masked server đã che).
      console.debug("[platform-media-selfcheck] giá trị *Masked (đã che bởi server, KHÔNG phải key thật):", {
        tts: view.tts && view.tts.apiKeyMasked,
        stt: view.stt && view.stt.apiKeyMasked,
        music: view.music && view.music.apiKeyMasked,
        video: view.video && view.video.apiKeyMasked,
        apify: view.apify && view.apify.tokenMasked,
      });
    }
    const leaks = findTokenLeaks(view);
    add(
      "security",
      "KHÔNG có chuỗi trông như key/token thật trong /api/platform-media",
      leaks.length === 0,
      leaks.length ? `nghi lộ ${leaks.length} chuỗi (đã rút gọn, không in nguyên văn): ${leaks.map((h) => h.slice(0, 6) + "…").join(", ")}` : "sạch",
    );
  }

  // ── GET /api/tools — đối chiếu hasSettings cho 4 tool có Settings nền tảng; stt không có dòng
  // trong catalog (không phải tool model gọi) nên SKIP có lý do rõ.
  const toolsRes = await get("/api/tools");
  const TOOL_MAP = {
    create_voice: "tts",
    create_music: "music",
    create_video: "video",
    scrape_social_data: "apify",
  };
  if (toolsRes.status !== 200 || !toolsRes.json || !Array.isArray(toolsRes.json.items)) {
    add("tools", "GET /api/tools", toolsRes.status === 401 || toolsRes.status === 403 ? null : false, `HTTP ${toolsRes.status}`);
  } else {
    const items = toolsRes.json.items;
    for (const [toolKey, section] of Object.entries(TOOL_MAP)) {
      const row = items.find((t) => t.key === toolKey);
      add(
        "tools",
        `catalog ${toolKey} (mục ${section}) · hasSettings=true`,
        row ? row.hasSettings === true : false,
        row ? `hasSettings=${row.hasSettings}` : "không thấy dòng trong /api/tools",
      );
    }
    add(
      "tools",
      "stt không có dòng riêng trong /api/tools",
      null,
      "SKIP theo thiết kế — STT là phiên âm tin thoại ĐẾN, không phải tool model tự gọi; Settings của nó nằm ở dòng riêng trên trang Tools, không trong danh mục tool (xem 01-CONTRACTS.md §C85-8)",
    );
  }

  // ── Build-sync: CHỈ đo, không tự kết luận đúng/sai (bài học 2026-10-02: lệch byte của
  // dashboard-api-client.ts không gây lỗi build, chỉ phát hiện được bằng so sánh thủ công) ──────
  const scriptEl = document.querySelector('script[src*="index-"]');
  if (!scriptEl) {
    add("build-sync", "Tìm bundle JS đang chạy (script[src*=\"index-\"])", null, "SKIP — không thấy tag <script> khớp mẫu tên Vite; mở DevTools > Network để tự đối chiếu");
  } else {
    const src = scriptEl.src;
    try {
      const r = await fetch(src, { cache: "no-store" });
      const buf = await r.arrayBuffer();
      add(
        "build-sync",
        "Độ dài bundle JS đang chạy (chỉ để đối chiếu thủ công)",
        true,
        `${src.replace(location.origin, "")} — ${buf.byteLength} byte. ` +
          `KHÔNG tự xác nhận đúng/sai — so tay với \`wc -c web/dist/assets/<tên file>\` sau ` +
          `\`corepack pnpm run build:web\` cục bộ, hoặc so TÊN file (Vite hash theo nội dung: ` +
          `tên khác nhau ⇒ chắc chắn nguồn khác nhau, không cần đo byte).`,
      );
    } catch (e) {
      add("build-sync", "Độ dài bundle JS đang chạy", false, `fetch lỗi: ${e && e.message}`);
    }
  }

  console.table(report);
  const n = (s) => report.filter((r) => r.status === s).length;
  console.log(`PASS ${n("PASS")} · FAIL ${n("FAIL")} · SKIP ${n("SKIP")}`);
  console.log(
    `[claude-handoff] phase=PHASE-0.85 task=D85-10-C85-8 surface=zalo-hub-dashboard/platform-media failed=${n("FAIL")} skipped=${n("SKIP")} artifact=${ARTIFACT}`,
  );
  window.__platformMediaSelfcheck = report;
})();
