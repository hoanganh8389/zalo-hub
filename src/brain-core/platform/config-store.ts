import { z } from "zod";
import { env } from "../../config/env.js";
import { readSetting, writeSetting } from "../../config/settings-cache.js";
import { PROVIDER_PLANE_CONTRACT } from "../entitlement/schema.js";
import { brainLogger } from "../log.js";

const log = brainLogger("platform-config");

/**
 * A8.1 - C-2 platform config: model theo mục đích, mức suy nghĩ, trần token, ưu tiên provider, persona mặc định (C-9).
 * Owner là ops console (mu-plugin bizcity-openrouter, D-OB-8e); cell giữ bản sao ở `runtime_settings.platform_config`
 * (đọc đồng bộ qua settings-cache) và chỉ nhận bản có `version` lớn hơn. Kéo lúc khởi động; lỗi thì giữ bản đã lưu.
 */

export const PURPOSES = ["chat", "bot_zalo", "summary", "vision"] as const;
export type Purpose = (typeof PURPOSES)[number] | "test_turn" | "scheduled" | "embeddings";

const purposeSchema = z
  .object({
    primary: z.string().max(191).default(""),
    fallback: z.array(z.string().max(191)).max(20).default([]),
    no_fallback: z.boolean().default(false),
    reasoning: z.enum(["off", "low", "medium", "high"]).default("off"),
    max_tokens: z.number().int().min(1).nullable().default(null),
  })
  .passthrough();

export const defaultPersonaSchema = z
  .object({
    instruction: z.string().max(20_000).default(""),
    greeting: z.string().max(2_000).default(""),
    faq: z.array(z.object({ q: z.string().max(2000), a: z.string().max(8000) })).max(200).default([]),
    version: z.number().int().min(0).default(0),
  })
  .passthrough();

export type DefaultPersona = z.infer<typeof defaultPersonaSchema>;

export const platformConfigSchema = z
  .object({
    contract: z.literal(PROVIDER_PLANE_CONTRACT),
    version: z.number().int().min(1),
    updated_at: z.string().max(40).default(""),
    purposes: z.record(z.string(), purposeSchema).default({}),
    provider_prefs: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    tenant_default_persona: defaultPersonaSchema.nullable().default(null),
  })
  .passthrough();

export type PlatformConfig = z.infer<typeof platformConfigSchema>;
export type PurposeConfig = z.infer<typeof purposeSchema>;

const SETTING_KEY = "platform_config";
const PULL_TIMEOUT_MS = 5_000;

let parsedFor: string | undefined;
let parsed: PlatformConfig | null = null;

/** Bản đang giữ (đồng bộ). Parse lại chỉ khi chuỗi trong settings đổi. */
export function getPlatformConfig(): PlatformConfig | null {
  const raw = readSetting(SETTING_KEY);
  if (raw === parsedFor) return parsed;
  parsedFor = raw;
  parsed = null;
  if (raw) {
    try {
      const r = platformConfigSchema.safeParse(JSON.parse(raw));
      if (r.success) parsed = r.data;
      else log.error({ issues: r.error.issues.length }, "platform_config trong runtime_settings sai hợp đồng - bỏ qua");
    } catch {
      log.error("platform_config trong runtime_settings hỏng JSON - bỏ qua");
    }
  }
  return parsed;
}

export function platformConfigVersion(): number {
  return getPlatformConfig()?.version ?? 0;
}

export function purposeConfig(purpose: string): PurposeConfig | null {
  return getPlatformConfig()?.purposes[purpose] ?? null;
}

/** Idempotent theo version: version ≤ bản đang giữ ⇒ `stale`, không ghi. */
export async function putPlatformConfig(cfg: PlatformConfig): Promise<{ applied: boolean; version: number; reason?: "stale" }> {
  const held = getPlatformConfig();
  if (held && cfg.version <= held.version) return { applied: false, version: held.version, reason: "stale" };
  await writeSetting(SETTING_KEY, JSON.stringify(cfg));
  log.info({ version: cfg.version, purposes: Object.keys(cfg.purposes) }, "Đã nhận platform config");
  return { applied: true, version: cfg.version };
}

/** Kéo `GET <HUB>/zalo-hub/platform-config` (C-2). Không ném: lỗi ⇒ giữ bản đã lưu. */
export async function pullPlatformConfig(deps: { fetch?: typeof fetch } = {}): Promise<"applied" | "stale" | "disabled" | "error"> {
  if (!env.CELL_SECRET || !env.HUB_BASE_URL) return "disabled";
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(`${env.HUB_BASE_URL.replace(/\/+$/, "")}/zalo-hub/platform-config`, {
      method: "GET",
      headers: { authorization: `Bearer ${env.CELL_SECRET}`, "x-bizcity-cell-id": env.CELL_ID, accept: "application/json" },
      signal: AbortSignal.timeout(PULL_TIMEOUT_MS),
    });
    const body = await res.json().catch(() => null);
    const r = platformConfigSchema.safeParse(body);
    if (res.status !== 200 || !r.success) {
      log.warn({ status: res.status }, "Không kéo được platform config - giữ bản đã lưu");
      return "error";
    }
    return (await putPlatformConfig(r.data)).applied ? "applied" : "stale";
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, "Kéo platform config lỗi mạng - giữ bản đã lưu");
    return "error";
  }
}

/** Chỉ cho test: quên bản parse (settings-cache vẫn là nguồn) */
export function resetPlatformConfigMemo(): void {
  parsedFor = undefined;
  parsed = null;
}
