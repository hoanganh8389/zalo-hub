/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-21 11:35 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B18b (doc 56 §1, R-AGENTIC-CELL AC-9 "Augmented LLM") — new file.
//
// agent-config@1 — ONE read of what a Zalo number's agent runs with, in three layers, no new table (D127-3):
//   cell      runtime_settings (`tuning_<KEY>`, `llm_purposes`) + env defaults — written from the cell dashboard
//   tenant    the Hub snapshot's `model_policy` — it only NARROWS (a purpose model outside the plan ⇒ locked), never written at the cell
//   identity  account_settings (`tuning_<KEY>` of the number) + the number's off tools — written from the cell dashboard or (S127-C5) the site
// Order for a value: identity > cell > env > built-in default (= the constant the code used before ⇒ nothing changes until someone edits it).
// The four LIMITS of background jobs live here as tuning keys (group "quest") so the Tuning page and its commit flow show them for free;
// `limitOf` is the read the runtime uses (live process.env as the env layer, so a container env or a test can still set it).
import { z } from "zod";
import { purposeConfig } from "../brain-core/platform/config-store.js";
import { peekSnapshot } from "../brain-core/entitlement/store.js";
import { isAllowed } from "../brain-core/llm/model-allowed.js";
import { LLM_PURPOSES, PURPOSE_READ_ALIAS, readCellLlmConfig } from "../llm-gateway/cell-llm-config.js";
import { deleteAccountSetting, deleteSetting, readAccountSetting, readSetting, writeAccountSetting, writeSetting } from "./settings-cache.js";
import { getCellTuning, getTuningForAccount } from "./runtime-tuning-settings.js";

export const AGENT_CONFIG_CONTRACT = "agent-config@1.0.0";
const PREFIX = "tuning_";

/** the limits a person may change: key ⇒ [min, max, built-in default] (default = the constant the code had before S127-B18b) */
export const AGENT_LIMITS = {
  QUEST_PARALLEL: [1, 5, 1], // [2026-10-21 11:50 PM Johnny Chu - Chu Hoàng Anh] S127-B19 / D127-11: default 1 (was 3, D125-5) until the load test T127-6 — the owner turns waves on per number
  QUEST_DEADLINE_S: [300, 1800, 900],
  QUEST_OWNER_WAIT_MIN: [5, 60, 15],
  SESSION_IDLE_HOURS: [1, 48, 6],
} as const satisfies Record<string, readonly [number, number, number]>;
export type AgentLimitKey = keyof typeof AGENT_LIMITS;
/** fixed by rule, shown locked (R-PROMPT-CHAIN: at most 2 review rounds; plan@1: at most 8 steps) */
export const AGENT_FIXED = { review_rounds: { value: 2, why: "R-PROMPT-CHAIN: tối đa 2 vòng soát" }, plan_max_steps: { value: 8, why: "plan@1: tối đa 8 bước" } } as const;

export type Origin = "default" | "env" | "cell" | "tenant" | "identity" | "alias";

/** a layer's value, clamped to [min, max] (QUEST_PARALLEL=9 meant "as many as allowed" before this file: 5); not a number ⇒ the layer is skipped */
const inRange = (k: AgentLimitKey, raw: string | undefined): number | null => {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw.trim());
  const [min, max] = AGENT_LIMITS[k];
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : null;
};

/** one limit for a number (null = cell level): identity > cell > env > default, each layer range-checked (a broken value is skipped) */
export function limitWithOrigin(k: AgentLimitKey, accountId: string | null): { value: number; origin: Origin } {
  const acc = accountId ? inRange(k, readAccountSetting(accountId, PREFIX + k)) : null;
  if (acc !== null) return { value: acc, origin: "identity" };
  const cell = inRange(k, readSetting(PREFIX + k));
  if (cell !== null) return { value: cell, origin: "cell" };
  const e = inRange(k, process.env[k]);
  if (e !== null) return { value: e, origin: "env" };
  return { value: AGENT_LIMITS[k][2], origin: "default" };
}
export const limitOf = (k: AgentLimitKey, accountId: string | null = null): number => limitWithOrigin(k, accountId).value;

/**
 * [2026-10-21 11:54 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B26 (Q127-8, doc 57 §3) — agent-config@1 `limits.staff_quest`: may STAFF of this number open a
 * background job? Same layers (number > cell > env QUEST_STAFF > false). Stored as "true" / "false" like a boolean tuning row.
 */
export const STAFF_QUEST_KEY = "QUEST_STAFF";
const asBool = (raw: string | undefined): boolean | null => (raw === undefined || raw.trim() === "" ? null : /^(true|1|on|yes)$/i.test(raw.trim()) ? true : /^(false|0|off|no)$/i.test(raw.trim()) ? false : null);
export function staffQuestWithOrigin(accountId: string | null): { value: boolean; origin: Origin } {
  const acc = accountId ? asBool(readAccountSetting(accountId, PREFIX + STAFF_QUEST_KEY)) : null;
  if (acc !== null) return { value: acc, origin: "identity" };
  const cell = asBool(readSetting(PREFIX + STAFF_QUEST_KEY));
  if (cell !== null) return { value: cell, origin: "cell" };
  const e = asBool(process.env[STAFF_QUEST_KEY]);
  if (e !== null) return { value: e, origin: "env" };
  return { value: false, origin: "default" };
}
export const staffQuestOn = (accountId: string | null): boolean => staffQuestWithOrigin(accountId).value;
/** [2026-11-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.146 — tuning key of the per-number mass-send switch (written by PATCH /wp/brain/agent-config). */
export const GROUP_BROADCAST_KEY = "GROUP_BROADCAST";
/** Layers number > cell (Cấu hình page) > env / default (off, D146-00) — the value the runner gets from getTuningForAccount. */
export function groupBroadcastWithOrigin(accountId: string | null): { value: boolean; origin: Origin } {
  const acc = accountId ? asBool(readAccountSetting(accountId, PREFIX + GROUP_BROADCAST_KEY)) : null;
  if (acc !== null) return { value: acc, origin: "identity" };
  const cell = asBool(readSetting(PREFIX + GROUP_BROADCAST_KEY));
  if (cell !== null) return { value: cell, origin: "cell" };
  return { value: Boolean(getCellTuning("GROUP_BROADCAST")), origin: asBool(process.env[GROUP_BROADCAST_KEY]) === null ? "default" : "env" };
}

// [2026-10-22 04:57 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.128 doc 65 — agent-config@1.1: G-5 `models.by_worker` (worker id ⇒ model tier, JSON setting QUEST_MODELS_BY_WORKER, layers
// number > cell > env > registry default) and G-6 `think` (wide · fanout · min_sources — tuning rows of the "quest" group). Both additive: a 1.0 reader ignores them.
export const MODELS_BY_WORKER_KEY = "QUEST_MODELS_BY_WORKER";
const asByWorker = (raw: string | null | undefined): Record<string, string> | null => {
  if (!raw || !raw.trim()) return null;
  try {
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) if (/^[a-z][a-z-]{2,30}$/.test(k) && (v === "fast" || v === "step" || v === "plan")) out[k] = v;
    return out;
  } catch {
    return null;
  }
};
export function modelsByWorkerWithOrigin(accountId: string | null): { value: Record<string, string>; origin: Origin } {
  const acc = accountId ? asByWorker(readAccountSetting(accountId, PREFIX + MODELS_BY_WORKER_KEY)) : null;
  if (acc) return { value: acc, origin: "identity" };
  const cell = asByWorker(readSetting(PREFIX + MODELS_BY_WORKER_KEY));
  if (cell) return { value: cell, origin: "cell" };
  const e = asByWorker(process.env[MODELS_BY_WORKER_KEY]);
  if (e) return { value: e, origin: "env" };
  return { value: {}, origin: "default" };
}
export const modelsByWorker = (accountId: string | null): Record<string, string> => modelsByWorkerWithOrigin(accountId).value;
export type ThinkConfig = { wide: "off" | "research" | "all"; fanout: number; min_sources: number };
export function thinkConfig(accountId: string | null): ThinkConfig {
  const g = <K extends "QUEST_THINK_WIDE" | "QUEST_THINK_FANOUT" | "QUEST_THINK_MIN_SOURCES">(k: K) => (accountId ? getTuningForAccount(accountId, k) : getCellTuning(k));
  const wide = String(g("QUEST_THINK_WIDE"));
  return { wide: wide === "off" || wide === "all" ? wide : "research", fanout: Math.min(3, Math.max(2, Number(g("QUEST_THINK_FANOUT")) || 2)), min_sources: Math.min(20, Math.max(4, Number(g("QUEST_THINK_MIN_SOURCES")) || 8)) };
}

export type AgentConfig = {
  contract: typeof AGENT_CONFIG_CONTRACT;
  tenant_id: number;
  account_id: string | null;
  purposes: Record<string, { model: string; origin: Origin; locked: string | null }>;
  tools: { off: string[] };
  memory: { history: number; compact_after_messages: number; session_idle_hours: number };
  limits: { deadline_s: number; parallel: number; owner_wait_min: number; review_rounds: number; plan_max_steps: number; staff_quest: boolean };
  origin: Record<string, Origin>;
  locks: Record<string, string>;
  /** agent-config@1.1 (doc 65 G-5 / G-6) */
  models?: { by_worker: Record<string, string>; origin: Origin };
  think?: ThinkConfig;
};

// [2026-10-22 11:18 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.127 S127-B8 — agent-config@1 schema (fixture contracts/fixtures/s127/agent-config.v1.json). Ranges = AGENT_LIMITS.
const originSchema = z.enum(["default", "env", "cell", "tenant", "identity", "alias"]);
const lim = (k: AgentLimitKey) => z.number().int().min(AGENT_LIMITS[k][0]).max(AGENT_LIMITS[k][1]);
export const agentConfigSchema = z
  .object({
    contract: z.literal(AGENT_CONFIG_CONTRACT),
    tenant_id: z.number().int().min(0),
    account_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable(),
    purposes: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,47}$/), z.object({ model: z.string().max(191), origin: originSchema, locked: z.string().max(200).nullable() }).strict()),
    tools: z.object({ off: z.array(z.string().max(64)).max(200) }).strict(),
    memory: z.object({ history: z.number().int().min(1), compact_after_messages: z.number().int().min(1), session_idle_hours: lim("SESSION_IDLE_HOURS") }).strict(),
    limits: z.object({ deadline_s: lim("QUEST_DEADLINE_S"), parallel: lim("QUEST_PARALLEL"), owner_wait_min: lim("QUEST_OWNER_WAIT_MIN"), review_rounds: z.literal(AGENT_FIXED.review_rounds.value), plan_max_steps: z.literal(AGENT_FIXED.plan_max_steps.value), staff_quest: z.boolean() }).strict(),
    origin: z.record(z.string().max(60), originSchema),
    locks: z.record(z.string().max(60), z.string().min(1).max(200)),
    // agent-config@1.1 (doc 65): optional, additive
    models: z.object({ by_worker: z.record(z.string().max(30), z.enum(["fast", "step", "plan"])), origin: originSchema }).strict().optional(),
    think: z.object({ wide: z.enum(["off", "research", "all"]), fanout: z.number().int().min(2).max(3), min_sources: z.number().int().min(4).max(20) }).strict().optional(),
  })
  .strict();

/** the whole config of one number (or of the cell when accountId is null). Pure read, synchronous caches only. */
export function resolveAgentConfig(tenantId: number, accountId: string | null, offTools: readonly string[] = []): AgentConfig {
  const policy = tenantId > 0 ? (peekSnapshot(tenantId)?.model_policy ?? null) : null;
  const purposes: AgentConfig["purposes"] = {};
  const locks: Record<string, string> = {};
  const cell = readCellLlmConfig();
  for (const p of LLM_PURPOSES) {
    const model = (purposeConfig(p)?.primary ?? "").trim(); // the model the gateway really uses (read alias included)
    const ownBox = (cell?.purposes[p]?.primary ?? "").trim();
    const origin: Origin = model === "" ? "default" : PURPOSE_READ_ALIAS[p] && ownBox === "" ? "alias" : "cell";
    const locked = model && policy && !isAllowed(model, policy) ? "gói của tenant không cho model này" : null;
    if (locked) locks[`purposes.${p}`] = locked;
    purposes[p] = { model, origin: locked ? "tenant" : origin, locked };
  }
  const lim = (k: AgentLimitKey) => limitWithOrigin(k, accountId);
  const deadline = lim("QUEST_DEADLINE_S");
  const parallel = lim("QUEST_PARALLEL");
  const wait = lim("QUEST_OWNER_WAIT_MIN");
  const idle = lim("SESSION_IDLE_HOURS");
  const staff = staffQuestWithOrigin(accountId);
  const history = accountId ? getTuningForAccount(accountId, "HISTORY_CONTEXT_LIMIT") : getCellTuning("HISTORY_CONTEXT_LIMIT");
  const compact = accountId ? getTuningForAccount(accountId, "SUMMARY_TRIGGER_MESSAGES") : getCellTuning("SUMMARY_TRIGGER_MESSAGES");
  locks["limits.review_rounds"] = AGENT_FIXED.review_rounds.why;
  locks["limits.plan_max_steps"] = AGENT_FIXED.plan_max_steps.why;
  return {
    contract: AGENT_CONFIG_CONTRACT,
    tenant_id: tenantId,
    account_id: accountId,
    purposes,
    tools: { off: [...new Set(offTools)].sort() },
    memory: { history, compact_after_messages: compact, session_idle_hours: idle.value },
    limits: { deadline_s: deadline.value, parallel: parallel.value, owner_wait_min: wait.value, review_rounds: AGENT_FIXED.review_rounds.value, plan_max_steps: AGENT_FIXED.plan_max_steps.value, staff_quest: staff.value },
    models: { by_worker: modelsByWorkerWithOrigin(accountId).value, origin: modelsByWorkerWithOrigin(accountId).origin },
    think: thinkConfig(accountId),
    origin: {
      "limits.staff_quest": staff.origin,
      "limits.deadline_s": deadline.origin,
      "limits.parallel": parallel.origin,
      "limits.owner_wait_min": wait.origin,
      "memory.session_idle_hours": idle.origin,
      "limits.review_rounds": "default",
      "limits.plan_max_steps": "default",
    },
    locks,
  };
}

export type SaveResult = { ok: true; value: number | null } | { ok: false; code: "locked" | "out_of_range" | "unknown_key" | "account_missing"; key: string };

/**
 * write ONE limit in one layer (null = remove the override, the layer below shows again). The tenant layer is never written at the cell (it comes
 * from the Hub plan), fixed limits are locked, values outside [min, max] are refused.
 */
export async function saveAgentConfigLayer(layer: "cell" | "tenant" | "identity", key: string, value: number | null, who: { accountId: string; tenantId: number } | null = null): Promise<SaveResult> {
  const accountId = who?.accountId ?? null;
  if (layer === "tenant") return { ok: false, code: "locked", key };
  if (key === "review_rounds" || key === "plan_max_steps") return { ok: false, code: "locked", key };
  if (layer === "identity" && !accountId && (key in AGENT_LIMITS || key === STAFF_QUEST_KEY)) return { ok: false, code: "account_missing", key };
  // S127-B26: the staff switch is a boolean — 1 = on, 0 = off, null = remove the override
  if (key === STAFF_QUEST_KEY) {
    if (value !== null && value !== 0 && value !== 1) return { ok: false, code: "out_of_range", key };
    const k = PREFIX + STAFF_QUEST_KEY;
    if (value === null) await (layer === "identity" ? deleteAccountSetting(accountId!, k) : deleteSetting(k));
    else if (layer === "identity") await writeAccountSetting(accountId!, who!.tenantId, k, value === 1 ? "true" : "false");
    else await writeSetting(k, value === 1 ? "true" : "false");
    return { ok: true, value };
  }
  // [2026-11-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.146 D146-00 — the number owner switches mass-send ("Thông báo nhóm") on / off for THEIR number from
  // Open CRM (owner 2026-11-25: "Chủ số tự bật trong Open CRM"). Same boolean storage as the staff switch, on the tuning row the runner already reads
  // (getTuningForAccount(id, "GROUP_BROADCAST")). The cell-wide default stays on the cell's Cấu hình page; only the number layer is written here.
  if (key === GROUP_BROADCAST_KEY) {
    if (layer !== "identity") return { ok: false, code: "locked", key };
    if (!accountId) return { ok: false, code: "account_missing", key };
    if (value !== null && value !== 0 && value !== 1) return { ok: false, code: "out_of_range", key };
    if (value === null) await deleteAccountSetting(accountId, PREFIX + GROUP_BROADCAST_KEY);
    else await writeAccountSetting(accountId, who!.tenantId, PREFIX + GROUP_BROADCAST_KEY, value === 1 ? "true" : "false");
    return { ok: true, value };
  }
  if (!(key in AGENT_LIMITS)) return { ok: false, code: "unknown_key", key };
  const k = key as AgentLimitKey;
  if (value === null) {
    if (layer === "identity") await deleteAccountSetting(accountId!, PREFIX + k);
    else await deleteSetting(PREFIX + k);
    return { ok: true, value: null };
  }
  const [min, max] = AGENT_LIMITS[k];
  if (!Number.isInteger(value) || value < min || value > max) return { ok: false, code: "out_of_range", key };
  if (layer === "identity") await writeAccountSetting(accountId!, who!.tenantId, PREFIX + k, String(value));
  else await writeSetting(PREFIX + k, String(value));
  return { ok: true, value };
}
