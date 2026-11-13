/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 03:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B1 — the public door of turn-context@1 (lane BC builds, lane CU reads the diag + calls the read-only preview).
export { buildTurnContext, compactTurnContextXml, focusOfTurnContext, turnContextWithRequest, localIso, mimeOf, parseHistoryContent, nestedFragment, TURN_CONTEXT_TIMEOUTS, CUSTOMER_RECENT_MAX } from "./build.js";
export type { HistoryRow, StoredDocRef, TurnContextDeps } from "./build.js";
export { previewTurnContext, TurnContextPreviewError } from "./preview.js";
export type { PreviewArgs } from "./preview.js";
export { redactTurnContextXml, REDACTED } from "./redact.js";
export { turnContextSettingsFor, normalizeTurnContextSettings } from "./settings.js";
export { validateTurnContextXml, validateXmlFragment } from "./validate.js";
export type { XmlCheck } from "./validate.js";
export { listActiveJobs } from "./jobs.js";
export type { ActiveJobsQuery, ActiveJobsRead } from "./jobs.js";
export { turnRoute, intentFromTurnContext, statusNoteOf, docCodeOf } from "./route.js";
export type { TurnRoute, TurnRouteDecision, RouteIntent } from "./route.js";
export { pruneTurnContextDiag, diagForMeta } from "./diag.js";
export { estimateTokens, fitBudget } from "./budget.js";
export * from "./types.js";
