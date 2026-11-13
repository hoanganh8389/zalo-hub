/**
 * Bizcity Central Brain - link from a client row of the Overview "Theo client" card to the Sessions page (R-CT-6 URL filters).
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
// [2026-10-07 01:38 PM Johnny Chu - Chu Hoàng Anh] CELL-CLIENT-DOMAIN — the Sessions search already resolves `k-<id>` to one client; range=today matches "Session đang mở"
export function bizcitySessionsLinkOf(tenantId: number): string {
  const p = new URLSearchParams({ q: `k-${Math.max(0, Math.floor(tenantId))}`, range: "today", view: "all" });
  return `/sessions?${p.toString()}`;
}
