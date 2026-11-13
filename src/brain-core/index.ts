/**
 * Bizcity Central Brain - cell brain-core.
 * Copyright (c) 2026 Chu Hoàng Anh (Johnny Chu), registered No. 8877/2026/QTG. See NOTICE.md for authorship scope; LICENSE for terms.
 */
/**
 * brain-core (PHASE-0.81, R-BRAIN-CORE) - data plane của cell: mọi lời gọi provider do cell khởi tạo cho tenant, quyền
 * thương mại (C-1), platform config (C-2), usage có chi phí (C-3), notebook tại cell (C-4), persona mặc định (C-9),
 * trace lượt (C-7). Mã ngoài chỉ import qua file này (hoặc module con đã nêu ở README).
 */
import { brainLog } from "./log.js";
import { pullPlatformConfig } from "./platform/config-store.js";
import { importCellLlmConfigOnce } from "../llm-gateway/config-import.js"; // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B43
import { startKnowledgeSync, stopKnowledgeSync } from "./knowledge/sync.js";
import { startPackSync, stopPackSync } from "./packs/sync.js";

export { brainLog, brainLogger } from "./log.js";
export { tenantOfTurn } from "./tenant-of-turn.js";
export { evaluate, getSnapshot, peekSnapshot, putSnapshot, deleteSnapshot } from "./entitlement/store.js";
export { tenantSnapshotSchema, PROVIDER_PLANE_CONTRACT, type TenantSnapshot } from "./entitlement/schema.js";
export { chooseModel } from "./llm/choose-model.js";
export { isAllowed } from "./llm/model-allowed.js";
export { outputCap } from "./llm/output-cap.js";
export { BrainDeniedError, brainDenyReason } from "./llm/errors.js";
export { chooseTenantModel, tenantLanguageModel, tenantOutputCap, DEFAULT_TENANT_PURPOSE } from "./llm/tenant-model.js";
export { getPlatformConfig, putPlatformConfig, pullPlatformConfig, platformConfigVersion } from "./platform/config-store.js";
export { providersHealth } from "./platform/providers-health.js";
export { modelsCatalog } from "./platform/models-catalog.js";
export { recordGatedTurn } from "./trace/gate-trace.js";
export { cellDefaultPersona, resolveTenantPersona, saveCellDefaultPersona } from "./persona/cell-default.js";
export { sumUsage, usageMetadataExtractor } from "./usage/read-usage.js";
export { recordLlmUsage, recordSideCallUsage } from "./usage/record.js";
export { startSpans, markReceived } from "./trace/spans.js";
export { saveTurnMeta, getTurnMeta, type TurnMeta } from "./trace/turn-meta.js";
export { retrieveKnowledge, knowledgeSection } from "./knowledge/retrieve.js";
export { syncTenantKnowledge, scheduleKnowledgeSync } from "./knowledge/sync.js";
export { startTurnContext, resolveTurnContext } from "./context/prefetch.js";
export { schedulePackSync, syncAccountPacks } from "./packs/sync.js";
export { readPack, listPacks } from "./packs/store.js";

/** Khởi động phần nền của brain-core: kéo platform config (lỗi ⇒ giữ bản đã lưu) + đồng bộ notebook mỗi 10 phút. */
export function startBrainCore(): void {
  // [2026-10-13 06:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B43 — sau lần kéo C-2 đầu: nhập MỘT LẦN vào cấu hình cell (config_source = cell)
  void pullPlatformConfig().then(async (r) => brainLog.info({ platformConfig: r, cellConfigImport: await importCellLlmConfigOnce() }, "brain-core khởi động"));
  startKnowledgeSync();
  // PHASE-0.87 BC-3: gói chiếu (projection-pack@1) - reconcile 10 phút
  startPackSync();
}

export function stopBrainCore(): void {
  stopKnowledgeSync();
  stopPackSync();
}
