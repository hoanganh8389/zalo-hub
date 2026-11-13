// [2026-10-22 11:58 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 S128-U5 — one pixel "bot" per worker role (worker-registry@1: 8 fixed roles + the assemble link),
// so the owner sees WHO is working (mockup PHASE-0.128-multi-subagent-mockup.html). PURE: a 16×16 grid of rects; each app renders it as SVG.
// Source of truth = this file. Byte copies: zalo-hub/web/src/shared/agent-avatar-core.js · core/channel-gateway/frontend/src/panel/agent-avatar-core.js.

// [2026-10-23 11:59 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.130 BB-A2 (R-BRANDBOOK, chủ chốt ~23:05 "tone đỏ đen trắng theo logo BizCity") — shells + accents moved to the brandbook
// tokens (đỏ #d0021b · đen #1a1a1a · xám #6b6b6b · trắng); roles still differ by SHAPE (hat · eyes · held thing), never by colour alone (BB-2).
/** role ⇒ look: shell colour, dark shade, a hat, eyewear and an extra (all optional) + the Vietnamese name the owner reads */
export const AGENT_LOOKS = {
  researcher: { name: "Nhà nghiên cứu", shell: "#d0021b", dark: "#b00117", hat: "beanie", eyes: "round", extra: "lens" },
  extractor: { name: "Người rút số liệu", shell: "#6b6b6b", dark: "#1a1a1a", hat: null, eyes: "visor", extra: "clip" },
  "ledger-writer": { name: "Người ghi sổ", shell: "#1a1a1a", dark: "#000000", hat: "cap", eyes: "dots", extra: "book" },
  writer: { name: "Người soạn", shell: "#d0021b", dark: "#b00117", hat: "beret", eyes: "dots", extra: "pen" },
  publisher: { name: "Người đăng bài", shell: "#1a1a1a", dark: "#000000", hat: "cap", eyes: "shades", extra: "star" },
  notifier: { name: "Người báo tin", shell: "#d0021b", dark: "#b00117", hat: "antenna", eyes: "dots", extra: "bell" },
  evaluator: { name: "Người nghiệm thu", shell: "#6b6b6b", dark: "#1a1a1a", hat: "tophat", eyes: "monocle", extra: "check" },
  executor: { name: "Người thực thi", shell: "#9a9a9a", dark: "#6b6b6b", hat: "helmet", eyes: "dots", extra: null },
  assemble: { name: "Người ghép & giao", shell: "#1a1a1a", dark: "#000000", hat: "crown", eyes: "dots", extra: "box" },
};

/** a plan step's role (research / document / ledger / media / post / compose / other) or the assemble link ⇒ worker id (worker-registry workerOfRole) */
export function workerOfStepRole(role) {
  if (role === "assemble") return "assemble";
  const m = { research: "researcher", document: "writer", ledger: "ledger-writer", media: "publisher", post: "publisher", compose: "writer", other: "executor", review: "evaluator", notify: "notifier", extract: "extractor" };
  return m[role] || (AGENT_LOOKS[role] ? role : "executor");
}

const r = (x, y, w, h, fill) => ({ x, y, w, h, fill });

/** the bot as rects on a 16×16 grid (body · eyes · feet · hat · extra) */
export function avatarRects(worker) {
  const L = AGENT_LOOKS[worker] || AGENT_LOOKS.executor;
  const ink = "#1a1a1a";
  const out = [];
  // body + shading + feet
  out.push(r(3, 6, 10, 7, L.shell), r(3, 12, 10, 1, L.dark), r(2, 8, 1, 3, L.dark), r(13, 8, 1, 3, L.dark));
  out.push(r(4, 13, 2, 1, ink), r(7, 13, 2, 1, ink), r(10, 13, 2, 1, ink));
  // eyes
  if (L.eyes === "round") out.push(r(4, 8, 3, 3, ink), r(9, 8, 3, 3, ink), r(5, 9, 1, 1, "#fff"), r(10, 9, 1, 1, "#fff"), r(7, 9, 2, 1, ink));
  else if (L.eyes === "visor") out.push(r(4, 8, 8, 2, ink), r(5, 8, 2, 1, "#ffe0e3"), r(9, 8, 2, 1, "#ffe0e3"));
  else if (L.eyes === "shades") out.push(r(4, 8, 3, 2, ink), r(9, 8, 3, 2, ink), r(7, 8, 2, 1, ink));
  else if (L.eyes === "monocle") out.push(r(5, 9, 1, 1, ink), r(9, 8, 3, 3, "#ffe0e3"), r(10, 9, 1, 1, ink), r(12, 10, 1, 2, "#ffe0e3"));
  else out.push(r(5, 9, 2, 2, ink), r(9, 9, 2, 2, ink));
  // hat
  if (L.hat === "beanie") out.push(r(4, 4, 8, 2, L.dark), r(5, 3, 6, 1, L.dark), r(7, 2, 2, 1, "#d0021b"));
  else if (L.hat === "cap") out.push(r(4, 4, 8, 2, L.dark), r(10, 5, 4, 1, L.dark));
  else if (L.hat === "beret") out.push(r(3, 4, 9, 2, "#d0021b"), r(5, 3, 5, 1, "#d0021b"), r(12, 4, 2, 1, "#d0021b"), r(7, 2, 1, 1, L.dark));
  else if (L.hat === "antenna") out.push(r(7, 2, 2, 4, L.dark), r(6, 1, 4, 1, "#d0021b"));
  else if (L.hat === "tophat") out.push(r(4, 5, 8, 1, ink), r(5, 1, 6, 4, ink), r(5, 4, 6, 1, "#d0021b"));
  else if (L.hat === "helmet") out.push(r(3, 4, 10, 2, "#d0021b"), r(7, 3, 2, 1, "#d0021b"));
  else if (L.hat === "crown") out.push(r(4, 4, 8, 2, "#d0021b"), r(4, 3, 1, 1, "#d0021b"), r(7, 3, 2, 1, "#d0021b"), r(11, 3, 1, 1, "#d0021b"));
  // extra (held thing / badge)
  if (L.extra === "lens") out.push(r(13, 10, 2, 2, "#ffffff"), r(14, 12, 1, 2, ink));
  else if (L.extra === "clip") out.push(r(13, 9, 2, 3, "#fff"), r(13, 9, 2, 1, ink));
  else if (L.extra === "book") out.push(r(12, 10, 3, 3, "#ffffff"), r(12, 10, 1, 3, L.dark));
  else if (L.extra === "pen") out.push(r(13, 7, 1, 5, ink), r(13, 12, 1, 1, "#d0021b"));
  else if (L.extra === "star") out.push(r(13, 5, 1, 3, "#d0021b"), r(12, 6, 3, 1, "#d0021b"));
  else if (L.extra === "bell") out.push(r(12, 10, 3, 2, "#d0021b"), r(13, 12, 1, 1, ink));
  else if (L.extra === "check") out.push(r(12, 11, 1, 1, "#d0021b"), r(13, 12, 1, 1, "#d0021b"), r(14, 10, 1, 2, "#d0021b"));
  else if (L.extra === "box") out.push(r(12, 10, 3, 3, "#6b6b6b"), r(12, 11, 3, 1, L.dark));
  return out;
}

/** the bot as an SVG string (mockups, PHP-free pages) */
export function avatarSvg(worker, size) {
  const px = size || 40;
  const body = avatarRects(worker).map((q) => `<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${q.fill}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="${(AGENT_LOOKS[worker] || AGENT_LOOKS.executor).name}">${body}</svg>`;
}
