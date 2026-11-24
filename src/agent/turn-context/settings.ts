/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-24 02:55 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B8 (TC-9/TC-12, doc 20 §5) — the effective Turn Context settings of ONE number: tuning group `context`,
// cell value → number override (getTuningForAccount), every value clamped again here and cross-validated (preserve ≤ maxRecent). include_file_content is not a setting (TC-3).
import { getTuningForAccount } from "../../config/runtime-tuning-settings.js";
import { TURN_CONTEXT_DEFAULTS, type TurnContextSettings } from "./types.js";

const clampInt = (v: unknown, min: number, max: number, dflt: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : dflt;
};

/** THUẦN: clamp + cross-validate a raw settings object (unknown / broken values ⇒ the default) */
export function normalizeTurnContextSettings(raw: Partial<Record<keyof TurnContextSettings, unknown>>): TurnContextSettings {
  const d = TURN_CONTEXT_DEFAULTS;
  const maxRecent = clampInt(raw.maxRecent, 1, 50, d.maxRecent);
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : d.enabled,
    maxRecent,
    preserveLatest: Math.min(maxRecent, clampInt(raw.preserveLatest, 1, 20, d.preserveLatest)),
    tokenBudget: clampInt(raw.tokenBudget, 500, 16_000, d.tokenBudget),
    jobLimit: clampInt(raw.jobLimit, 1, 50, d.jobLimit),
    includeJobs: typeof raw.includeJobs === "boolean" ? raw.includeJobs : d.includeJobs,
    diagRetentionH: clampInt(raw.diagRetentionH, 0, 168, d.diagRetentionH),
    reviveWindowH: clampInt(raw.reviveWindowH, 1, 72, d.reviveWindowH ?? 24),
    snapshotH: clampInt(raw.snapshotH, 0, 168, d.snapshotH ?? 0), // [2026-10-24 04:39 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.132 S132-B14 (R-ONE-ASK cùng C3: thẻ xác nhận "start" 15 phút; thẻ hết hạn mở lại được)
  };
}

/** The settings of a number (tenant / cell default → number override). Never throws: a read error ⇒ the defaults. */
export function turnContextSettingsFor(accountId: string): TurnContextSettings {
  try {
    return normalizeTurnContextSettings({
      enabled: getTuningForAccount(accountId, "TURN_CONTEXT_ENABLED"),
      maxRecent: getTuningForAccount(accountId, "TURN_CONTEXT_MAX_RECENT"),
      preserveLatest: getTuningForAccount(accountId, "TURN_CONTEXT_PRESERVE_LATEST"),
      tokenBudget: getTuningForAccount(accountId, "TURN_CONTEXT_TOKEN_BUDGET"),
      jobLimit: getTuningForAccount(accountId, "TURN_CONTEXT_JOB_LIMIT"),
      includeJobs: getTuningForAccount(accountId, "TURN_CONTEXT_INCLUDE_JOBS"),
      diagRetentionH: getTuningForAccount(accountId, "TURN_CONTEXT_DIAG_RETENTION_H"),
      reviveWindowH: getTuningForAccount(accountId, "TURN_CONTEXT_REVIVE_H"),
      snapshotH: getTuningForAccount(accountId, "TURN_CONTEXT_SNAPSHOT_H"),
    });
  } catch {
    return { ...TURN_CONTEXT_DEFAULTS };
  }
}
