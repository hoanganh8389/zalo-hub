/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B43 — nhập MỘT LẦN cấu hình cell từ bản C-2 đã kéo, rồi đặt nguồn = cell
import { getPulledPlatformConfig } from "../brain-core/platform/config-store.js";
import { brainLogger } from "../brain-core/log.js";
import { cellConfigVersion, configSource, readCellLlmConfig, saveCellLlmConfig, setConfigSource } from "./cell-llm-config.js";

const log = brainLogger("llm-config");

/**
 * Cell chưa có cấu hình riêng + đã có bản C-2 đã kéo ⇒ chép purposes + provider_prefs vào cấu hình cell (version 1) và đặt
 * `llm_config_source = cell`. Từ đó trở đi C-2 KHÔNG còn quyết mục đích/model (persona vẫn theo C-2). Idempotent: đã có bản cell
 * ⇒ không làm gì. Nguồn `hub` (đường lùi) ⇒ không nhập. Không ném.
 */
export async function importCellLlmConfigOnce(): Promise<"imported" | "present" | "nothing_to_import" | "hub_source"> {
  try {
    if (configSource() === "hub") return "hub_source";
    if (readCellLlmConfig()) return "present";
    const pulled = getPulledPlatformConfig();
    if (!pulled) return "nothing_to_import";
    await saveCellLlmConfig({ purposes: pulled.purposes, provider_prefs: pulled.provider_prefs });
    await setConfigSource("cell");
    log.info({ purposes: Object.keys(pulled.purposes).length, version: cellConfigVersion() }, "Đã nhập cấu hình LLM theo mục đích từ C-2 vào cell (config_source = cell)");
    return "imported";
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Không nhập được cấu hình LLM từ C-2 - giữ bản C-2 đã kéo");
    return "nothing_to_import";
  }
}
