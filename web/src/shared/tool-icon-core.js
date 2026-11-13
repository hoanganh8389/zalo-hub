// [2026-10-23 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 BB-A1 — SOURCE OF TRUTH = packages/tool-icon/tool-icon-core.js. Byte copies: zalo-hub/web/src/shared/tool-icon-core.js ·
// core/channel-gateway/frontend/src/panel/tool-icon-core.js · core/channel-gateway/docs/PHASE-0.130-CAPABILITY-CATALOG/tools/tool-icon-core.js (mockup builder). Test: tool-icon-core.test.mjs.
// [2026-10-23 10:55 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 — icon TOOL theo cùng lưới 16×16 của agent-avatar-core (packages/agent-avatar): tool = VẬT, subagent = BOT.
// [2026-10-23 11:10 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 — chủ chốt: tông ĐỎ · ĐEN · TRẮNG theo logo BizCity (brandbook = mockup TwinZalo, doc 34). Lĩnh vực phân biệt bằng HÌNH,
// không bằng màu; màu chỉ nói "chính / phụ / nhấn". PURE: rects; byte-copy sang zalo-hub/web + CG như agent-avatar.

/** bảng màu brandbook (token của mockup TwinZalo PHASE-0.128) */
export const BRAND = { acc: "#d0021b", bad: "#b00117", acc100: "#ffe0e3", acc50: "#fff1f2", ink: "#1a1a1a", mute: "#6b6b6b", line: "#e6e6e6", bg: "#f7f7f7", white: "#ffffff" };
const { acc, bad, acc100, ink, mute, line, white } = BRAND;
const r = (x, y, w, h, fill) => ({ x, y, w, h, fill });

/** lĩnh vực ⇒ hình + cặp màu (chỉ 3 cặp: đỏ · đen · xám) — tên tiếng Việt chủ đọc */
export const DOMAIN_LOOKS = {
  brain: { name: "Não & sổ ghi chú", main: acc, dark: bad, glyph: "notebook" },
  ledger: { name: "Sổ thu chi / Twin Sheet", main: ink, dark: "#000000", glyph: "ledger" },
  document: { name: "Tài liệu & hợp đồng", main: mute, dark: ink, glyph: "page" },
  research: { name: "Nghiên cứu", main: ink, dark: "#000000", glyph: "lens" },
  schedule: { name: "Lịch & nhắc", main: acc, dark: bad, glyph: "calendar" },
  meeting: { name: "Họp", main: mute, dark: ink, glyph: "mic" },
  contacts: { name: "Danh bạ & nhắn thay", main: acc, dark: bad, glyph: "card" },
  commerce: { name: "Bán hàng", main: acc, dark: bad, glyph: "bag" },
  social: { name: "Fanpage / Messenger", main: ink, dark: "#000000", glyph: "megaphone" },
  website: { name: "Website", main: mute, dark: ink, glyph: "window" },
  apps: { name: "Google (Gmail · Drive · Sheets · Lịch)", main: mute, dark: ink, glyph: "cloud" },
  media: { name: "Ảnh · video · giọng · nhạc", main: acc, dark: bad, glyph: "picture" },
  zalo: { name: "Zalo chat & nhóm", main: ink, dark: "#000000", glyph: "bubble" },
  settings: { name: "Cài đặt & Bảng nhanh", main: mute, dark: ink, glyph: "gear" },
};

/** tác động (executor-registry@1 side_effect) ⇒ dấu góc dưới-phải; đỏ = ra ngoài / tiền (cần duyệt), đen = đăng, xám = tài khoản */
export const EFFECT_MARKS = {
  read: null,
  draft: { name: "nháp", rects: [r(12, 12, 3, 3, acc100), r(13, 11, 1, 1, ink), r(12, 14, 1, 1, ink)] },
  external_send: { name: "gửi ra ngoài", rects: [r(11, 13, 4, 1, acc), r(13, 12, 1, 1, acc), r(13, 14, 1, 1, acc), r(14, 13, 1, 1, bad)] },
  publish: { name: "đăng công khai", rects: [r(12, 12, 3, 3, ink), r(13, 13, 1, 1, white)] },
  money: { name: "tiền", rects: [r(12, 12, 3, 3, acc), r(13, 13, 1, 1, white), r(12, 11, 3, 1, bad)] },
  account_access: { name: "tài khoản", rects: [r(11, 12, 2, 2, mute), r(13, 13, 2, 1, mute), r(14, 14, 1, 1, mute), r(12, 13, 1, 1, white)] },
};

/** bot subagent theo brandbook — ghi đè `shell/dark` của AGENT_LOOKS (packages/agent-avatar) khi render; hình (mũ, mắt, vật cầm) giữ nguyên để nhận vai */
export const BOT_BRAND = {
  researcher: { shell: acc, dark: bad },
  extractor: { shell: mute, dark: ink },
  "ledger-writer": { shell: ink, dark: "#000000" },
  writer: { shell: acc, dark: bad },
  publisher: { shell: ink, dark: "#000000" },
  notifier: { shell: acc, dark: bad },
  evaluator: { shell: mute, dark: ink },
  executor: { shell: "#9a9a9a", dark: mute },
  assemble: { shell: ink, dark: "#000000" },
};
/** màu nhấn của agent-avatar-core (vàng, hồng, xanh) ⇒ brand: dùng khi render chuỗi SVG của bot */
export const BOT_ACCENT_MAP = { "#1e1b18": ink, "#fbbf24": acc, "#facc15": acc, "#fde047": acc, "#fde68a": acc100, "#f472b6": acc, "#ef4444": acc, "#86efac": acc100, "#e0f2fe": white, "#fef3c7": white, "#d6a46b": mute, "#22c55e": acc };

/** vật của lĩnh vực trên lưới 16×16 (nền trống; app tự đặt nền) */
export function glyphRects(domain) {
  const L = DOMAIN_LOOKS[domain] || DOMAIN_LOOKS.settings;
  const m = L.main, d = L.dark, o = [];
  switch (L.glyph) {
    case "notebook": o.push(r(3, 2, 10, 12, m), r(3, 2, 2, 12, d), r(6, 5, 5, 1, white), r(6, 7, 5, 1, white), r(6, 9, 3, 1, white), r(2, 4, 1, 2, ink), r(2, 9, 1, 2, ink)); break;
    case "ledger": o.push(r(2, 3, 12, 10, white), r(2, 3, 12, 2, m), r(2, 3, 1, 10, d), r(13, 3, 1, 10, d), r(2, 12, 12, 1, d), r(4, 7, 8, 1, ink), r(4, 9, 5, 1, ink), r(10, 9, 2, 1, acc), r(4, 11, 5, 1, ink), r(10, 11, 2, 1, acc)); break;
    case "page": o.push(r(4, 1, 7, 14, white), r(4, 1, 7, 1, d), r(4, 1, 1, 14, d), r(10, 1, 1, 14, d), r(4, 14, 7, 1, d), r(9, 1, 2, 3, m), r(6, 5, 4, 1, m), r(6, 7, 4, 1, m), r(6, 9, 3, 1, m), r(6, 11, 4, 1, acc)); break;
    case "lens": o.push(r(4, 3, 6, 1, d), r(3, 4, 1, 6, d), r(10, 4, 1, 6, d), r(4, 10, 6, 1, d), r(4, 4, 6, 6, white), r(5, 5, 2, 1, line), r(10, 10, 2, 2, m), r(12, 12, 2, 2, m)); break;
    case "calendar": o.push(r(2, 3, 12, 11, white), r(2, 3, 12, 3, m), r(2, 3, 1, 11, d), r(13, 3, 1, 11, d), r(2, 13, 12, 1, d), r(4, 2, 1, 2, ink), r(11, 2, 1, 2, ink), r(4, 8, 2, 2, line), r(7, 8, 2, 2, line), r(10, 8, 2, 2, line), r(4, 11, 2, 2, line), r(7, 11, 2, 2, m)); break;
    case "mic": o.push(r(6, 2, 4, 7, m), r(6, 2, 1, 7, d), r(4, 7, 1, 3, d), r(11, 7, 1, 3, d), r(5, 10, 6, 1, d), r(7, 11, 2, 3, d), r(5, 14, 6, 1, ink), r(7, 3, 1, 2, white), r(8, 4, 1, 1, acc)); break;
    case "card": o.push(r(1, 4, 14, 9, white), r(1, 4, 14, 1, d), r(1, 12, 14, 1, d), r(1, 4, 1, 9, d), r(14, 4, 1, 9, d), r(3, 6, 3, 3, m), r(3, 9, 3, 2, d), r(8, 6, 5, 1, ink), r(8, 8, 4, 1, ink), r(8, 10, 5, 1, ink)); break;
    case "bag": o.push(r(3, 6, 10, 8, m), r(3, 13, 10, 1, d), r(3, 6, 1, 8, d), r(5, 3, 1, 3, ink), r(10, 3, 1, 3, ink), r(6, 2, 4, 1, ink), r(6, 9, 4, 1, white), r(7, 8, 2, 3, white)); break;
    case "megaphone": o.push(r(2, 6, 3, 4, d), r(5, 5, 2, 6, m), r(7, 4, 2, 8, m), r(9, 3, 2, 10, m), r(11, 2, 1, 12, d), r(3, 10, 2, 3, ink), r(13, 5, 1, 1, acc), r(13, 8, 2, 1, acc), r(13, 11, 1, 1, acc)); break;
    case "window": o.push(r(1, 2, 14, 12, white), r(1, 2, 14, 3, m), r(1, 2, 1, 12, d), r(14, 2, 1, 12, d), r(1, 13, 14, 1, d), r(2, 3, 1, 1, acc), r(4, 3, 1, 1, white), r(6, 3, 1, 1, white), r(3, 7, 10, 1, d), r(3, 9, 6, 1, d), r(3, 11, 8, 1, line)); break;
    case "cloud": o.push(r(4, 6, 8, 2, m), r(2, 8, 12, 4, m), r(6, 4, 4, 2, m), r(2, 11, 12, 1, d), r(5, 9, 6, 1, white), r(6, 8, 1, 1, white), r(9, 8, 1, 1, white), r(7, 10, 2, 1, acc)); break;
    case "picture": o.push(r(2, 3, 12, 10, white), r(2, 3, 12, 1, d), r(2, 12, 12, 1, d), r(2, 3, 1, 10, d), r(13, 3, 1, 10, d), r(3, 4, 10, 8, line), r(10, 5, 2, 2, acc), r(3, 9, 4, 3, m), r(6, 8, 5, 4, d), r(10, 10, 3, 2, m)); break;
    case "bubble": o.push(r(2, 3, 12, 8, m), r(2, 10, 12, 1, d), r(4, 11, 3, 2, d), r(4, 13, 1, 1, d), r(5, 6, 2, 2, white), r(8, 6, 2, 2, white), r(11, 6, 1, 2, acc)); break;
    case "gear": default: o.push(r(6, 2, 4, 2, d), r(6, 12, 4, 2, d), r(2, 6, 2, 4, d), r(12, 6, 2, 4, d), r(4, 4, 8, 8, m), r(3, 5, 1, 1, d), r(12, 5, 1, 1, d), r(3, 10, 1, 1, d), r(12, 10, 1, 1, d), r(6, 6, 4, 4, white), r(7, 7, 2, 2, acc)); break;
  }
  return o;
}

/** icon đầy đủ của một tool = vật lĩnh vực + dấu tác động */
export function toolRects(domain, sideEffect) {
  const mark = EFFECT_MARKS[sideEffect || "read"];
  return [...glyphRects(domain), ...(mark ? mark.rects : [])];
}

export function toolSvg(domain, sideEffect, size) {
  const px = size || 40;
  const name = `${(DOMAIN_LOOKS[domain] || DOMAIN_LOOKS.settings).name}${EFFECT_MARKS[sideEffect] ? " · " + EFFECT_MARKS[sideEffect].name : ""}`;
  const body = toolRects(domain, sideEffect).map((q) => `<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${q.fill}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="${name}">${body}</svg>`;
}

/** bot subagent theo brandbook từ chuỗi SVG của agent-avatar-core: đổi shell/dark theo BOT_BRAND và màu nhấn theo BOT_ACCENT_MAP */
export function brandBotSvg(worker, svg, looks) {
  const L = looks[worker] || looks.executor;
  const B = BOT_BRAND[worker] || BOT_BRAND.executor;
  let s = svg.split(L.shell).join(B.shell).split(L.dark).join(B.dark);
  for (const [from, to] of Object.entries(BOT_ACCENT_MAP)) s = s.split(from).join(to);
  return s;
}
