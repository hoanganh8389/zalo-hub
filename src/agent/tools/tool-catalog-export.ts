import { createHash } from "node:crypto";
import { capabilityOfTool, openCapabilityOfTool } from "../../brain-core/providers/capability-keys.js";
import { resolveApify, resolveImage, resolveMusic, resolveStt, resolveTts, resolveVideo, resolveVisionSidecar, type ProviderScope } from "../../brain-core/providers/registry.js";
import { botTimeZone, getTuning } from "../../config/runtime-tuning-settings.js";
import { TOOL_DEFINITIONS } from "./tool-catalog.js";
import type { ToolDefinition } from "./tool-catalog-types.js";
import { toolPlatformsOf } from "./tool-tier.js";

/**
 * PHASE-0.89 S89-C1 (doc 10 §2, contract `cell-tool-catalog@1`) - the cell's WHOLE tool catalog, independent of any tenant
 * or agent: what tools exist, which capability key the Hub puts in a snapshot for each, whether the cell has the platform
 * provider for it, and (read-only) the /tuning/* values that already govern it (D89-1). The cell does not know plans,
 * prices or quotas - nothing of that is here. MCP tools of a site differ per site and travel over MCP: ONE row `mcp_site`.
 */

export const TOOL_CATALOG_CONTRACT = "cell-tool-catalog@1";

export type CatalogGroup = { key: string; label: string };
export type CatalogTool = {
  key: string;
  label: string;
  group: string;
  capability: string;
  metered: boolean;
  unit: string | null;
  provider_ready: boolean;
  limits: Record<string, number>;
  roles: string[];
  modes: string[] | null;
  platform: string | null;
  source: "cell" | "site_mcp";
};
export type ToolCatalog = {
  contract: typeof TOOL_CATALOG_CONTRACT;
  cell_id: string;
  catalog_rev: string;
  generated_at: string;
  groups: CatalogGroup[];
  tools: CatalogTool[];
};

export const CATALOG_GROUPS: readonly CatalogGroup[] = [
  { key: "media", label: "Ảnh · âm thanh · video" },
  { key: "search", label: "Tìm kiếm & thu thập" },
  { key: "file", label: "Tạo tệp" },
  { key: "zalo_action", label: "Hành động Zalo" },
  { key: "group_admin", label: "Quản trị nhóm" },
  { key: "poll", label: "Bình chọn" },
  { key: "memory", label: "Ghi nhớ & lịch" },
  { key: "read", label: "Đọc cơ bản" },
  { key: "owner_agent", label: "Agent của chủ" },
  { key: "mcp", label: "Tool của website (MCP)" },
  { key: "kho", label: "Đọc tệp vào Kho" }, // [2026-12-07 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q6
];

const GROUP_OF_CAPABILITY: Readonly<Record<string, string>> = {
  create_image: "media",
  create_voice: "media",
  create_music: "media",
  create_video: "media",
  read_image: "media",
  stt: "media",
  web_search: "search",
  search_free: "search",
  scrape_social_data: "search",
  create_file: "file",
  zalo_action: "zalo_action",
  group_admin: "group_admin",
  poll: "poll",
  memory_schedule: "memory",
  basic_read: "read",
  mcp_site: "mcp",
};

/** Unit the tool's `meterTool` call reports to the Hub (tool-usage.ts `Unit`); a tool absent here is not metered */
const METER_UNIT: Readonly<Record<string, string>> = {
  create_image: "image",
  create_voice: "char",
  create_music: "track",
  create_video: "second",
  scrape_social_data: "run",
  web_search: "query",
  search_arxiv: "query",
  search_scholar: "query",
  search_github: "query",
  search_stackexchange: "query",
  search_hackernews: "query",
  search_wikipedia: "query",
};

/** Capability key of ONE catalog tool - exactly one (doc 10 §3) */
export function catalogCapabilityOf(def: Pick<ToolDefinition, "key" | "mode">): string {
  if (def.mode) return `owner_agent.${def.mode}`;
  return capabilityOfTool(def.key) ?? openCapabilityOfTool(def.key) ?? "basic_read";
}

/** Platform-level scope: a tenant (`tenantId > 0`) reads only platform settings, never an agent column (registry.ts) */
const PLATFORM_SCOPE = { tenantId: 1, agent: {} } as unknown as ProviderScope;

const PROVIDER_CHECK: Readonly<Record<string, (scope: ProviderScope) => { ok: boolean }>> = {
  create_image: resolveImage,
  create_voice: resolveTts,
  create_music: resolveMusic,
  create_video: resolveVideo,
  scrape_social_data: resolveApify,
  read_image: resolveVisionSidecar,
  stt: resolveStt,
};

/** Does the cell have the PLATFORM provider this tool needs? Tools with no provider backend (and unknown ones) ⇒ true */
export function providerReadyOf(toolKey: string): boolean {
  const check = PROVIDER_CHECK[toolKey];
  return check ? check(PLATFORM_SCOPE).ok : true;
}

const FILE_LIMITS: Readonly<Record<string, readonly string[]>> = {
  create_word_document: ["files_per_hour", "max_chars", "max_rows_per_table", "max_blocks"],
  create_excel_file: ["files_per_hour", "max_chars", "max_rows_per_table", "max_sheets"],
  create_powerpoint_file: ["files_per_hour", "max_chars", "max_rows_per_table", "max_slides"],
  create_markdown_file: ["files_per_hour", "max_chars"],
  create_html_file: ["files_per_hour", "max_chars"],
  create_csv_file: ["files_per_hour", "max_chars", "max_rows_per_table"],
  create_text_file: ["files_per_hour", "max_chars"],
};

/**
 * READ-ONLY copy of the live /tuning/* values that govern the tool (cell level, account overrides excluded) - D89-1: shown by
 * the Hub form, never a new ceiling. Only settings that exist and apply to the tool are listed.
 */
export function limitsOf(toolKey: string): Record<string, number> {
  const all: Record<string, () => number> = {
    files_per_hour: () => getTuning(toolKey === "create_image" ? "IMAGE_GEN_MAX_PER_HOUR" : toolKey === "create_music" ? "MUSIC_GEN_MAX_PER_HOUR" : toolKey === "create_video" ? "VIDEO_GEN_MAX_PER_HOUR" : "DOCUMENT_MAX_PER_HOUR"),
    max_chars: () => getTuning(toolKey === "web_fetch" ? "WEB_FETCH_MAX_CHARS" : "DOCUMENT_MAX_CHARS"),
    max_rows_per_table: () => getTuning("DOCUMENT_MAX_ROWS"),
    max_blocks: () => getTuning("DOCUMENT_MAX_BLOCKS"),
    max_sheets: () => getTuning("DOCUMENT_MAX_SHEETS"),
    max_slides: () => getTuning("DOCUMENT_MAX_SLIDES"),
    max_results: () => getTuning("WEB_SEARCH_MAX_RESULTS"),
  };
  let names: readonly string[] = [];
  if (FILE_LIMITS[toolKey]) names = FILE_LIMITS[toolKey]!;
  else if (toolKey === "create_image" || toolKey === "create_music" || toolKey === "create_video") names = ["files_per_hour"];
  else if (toolKey === "web_fetch") names = ["max_chars"];
  else if (toolKey === "web_search") names = ["max_results"];
  const out: Record<string, number> = {};
  for (const n of names) out[n] = Number(all[n]!());
  return out;
}

function rolesOf(def: ToolDefinition): string[] {
  if (def.roles?.length) return [...def.roles];
  if (def.ownerGate === "group_tier") return ["owner", "staff", "customer"]; // PHASE-0.124: người được giao là "khách" của lượt nhóm
  if (def.ownerGate) return ["owner"];
  if (def.mode) return def.ownerOnly ? ["owner"] : ["owner", "staff"];
  return ["owner", "staff", "customer"];
}

function toolRow(def: ToolDefinition): CatalogTool {
  const capability = catalogCapabilityOf(def);
  const unit = METER_UNIT[def.key] ?? null;
  const platforms = toolPlatformsOf(def);
  return {
    key: def.key,
    label: def.label,
    group: def.mode ? "owner_agent" : (GROUP_OF_CAPABILITY[capability] ?? "read"),
    capability,
    metered: unit !== null,
    unit,
    provider_ready: providerReadyOf(def.key),
    limits: limitsOf(def.key),
    roles: rolesOf(def),
    modes: def.mode ? [def.mode] : null,
    platform: platforms.length === 1 && platforms[0] !== "*" ? platforms[0]! : null,
    source: "cell",
  };
}

const MCP_SITE_ROW: CatalogTool = {
  key: "mcp_site",
  label: "Tool của website (MCP) - cả nhóm",
  group: "mcp",
  capability: "mcp_site",
  metered: false,
  unit: null,
  provider_ready: true,
  limits: {},
  roles: ["owner", "staff"],
  modes: null,
  platform: null,
  source: "site_mcp",
};

/**
 * [2026-12-07 11:00 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q6 (owner 07/12: "trần đọc mỗi ngày theo giới hạn trong quản lý gói master") — reading a SAVED document
 * (PDF / Word / Excel, scans by OCR) is not a tool the model calls, so it is published as its own row: the Hub's Nhóm 3 then shows "/ngày" for it, the snapshot carries
 * `capabilities.kho_read_document`, and read-at-save (entry-meta-plan.ts) counts one unit per file. Photos keep `read_image` (the same limit as reading a photo in chat).
 */
const READ_DOCUMENT_ROW: CatalogTool = {
  key: "kho_read_document",
  label: "Đọc tài liệu tải lên (PDF, Word, Excel, bản scan)",
  group: "kho",
  capability: "kho_read_document",
  metered: true,
  unit: "item",
  provider_ready: true,
  limits: {},
  roles: ["owner", "staff"],
  modes: null,
  platform: null,
  source: "cell",
};

/** JSON with object keys sorted at every depth (arrays keep their order) - the byte string `catalog_rev` hashes */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/** `sha256:` + 64 hex over the canonical `{groups, tools}` - `generated_at` and `cell_id` are NOT part of it */
export function catalogRevOf(groups: readonly CatalogGroup[], tools: readonly CatalogTool[]): string {
  return `sha256:${createHash("sha256").update(canonicalJson({ groups, tools })).digest("hex")}`;
}

/** `2026-10-05T09:00:00+07:00` - the instant `now` written in the time zone `tz` */
export function isoWithOffset(now: Date, tz: string): string {
  const sec = Math.floor(now.getTime() / 1000) * 1000;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(sec));
  const p = (t: string): number => Number(parts.find((x) => x.type === t)?.value ?? 0);
  const asUtc = Date.UTC(p("year"), p("month") - 1, p("day"), p("hour"), p("minute"), p("second"));
  const offMin = Math.round((asUtc - sec) / 60000);
  const sign = offMin < 0 ? "-" : "+";
  const abs = Math.abs(offMin);
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${p("year")}-${two(p("month"))}-${two(p("day"))}T${two(p("hour"))}:${two(p("minute"))}:${two(p("second"))}${sign}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

export function buildToolCatalog(cellId: string, now = new Date()): ToolCatalog {
  const groups = CATALOG_GROUPS.map((g) => ({ ...g }));
  const tools = [...TOOL_DEFINITIONS.map(toolRow), { ...MCP_SITE_ROW }, { ...READ_DOCUMENT_ROW }];
  return {
    contract: TOOL_CATALOG_CONTRACT,
    cell_id: cellId,
    catalog_rev: catalogRevOf(groups, tools),
    generated_at: isoWithOffset(now, botTimeZone()),
    groups,
    tools,
  };
}
