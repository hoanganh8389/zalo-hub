import fs from "node:fs";
import path from "node:path";
import { TOOL_DEFINITIONS } from "../agent/tools/tool-catalog.js";
import { buildToolCatalog, TOOL_CATALOG_CONTRACT, type ToolCatalog } from "../agent/tools/tool-catalog-export.js";
import { decideCapability, decideOpenCapability } from "../brain-core/entitlement/capability.js";
import { tenantSnapshotSchema } from "../brain-core/entitlement/schema.js";
import { capabilityOfTool, type CapabilityKey, type OpenCapabilityKey } from "../brain-core/providers/capability-keys.js";
import { env } from "../config/env.js";
import { catalogDir, computeChecksums, diffChecksums, readChecksumManifest } from "../../contracts/checksum.js";

/**
 * Owner decision 2026-10-05: the cell checks ITSELF against the contract framework. This runs the live tool catalog
 * (`buildToolCatalog`) against the fixture `contracts/fixtures/catalog/cell-tool-catalog.json` (read at runtime; the
 * Dockerfile ships it next to `dist/contracts`). Technical tracking only - no tenant data, no money. NEVER throws: a failing
 * check is data (`ok:false`).
 */

export const CATALOG_FIXTURE_FILE = "cell-tool-catalog.json";

export type SelfCheckItem = { id: string; ok: boolean; detail: string };
export type CatalogSelfCheckResult = { ok: boolean; contract: typeof TOOL_CATALOG_CONTRACT; catalog_rev: string; checks: SelfCheckItem[] };

export type CatalogSelfCheckOptions = {
  /** Parsed contract fixture (tests inject a mutated copy). Default: read `<fixtureDir>/cell-tool-catalog.json` */
  fixture?: unknown;
  /** Live catalog (tests inject a mutated one). Default: `buildToolCatalog(env.CELL_ID)` */
  catalog?: ToolCatalog;
  /** Directory holding the fixture + CHECKSUMS.json (tests use a temp copy). Default: `catalogDir()` */
  fixtureDir?: string;
};

/** The 10 keys of the old family - `Record<CapabilityKey,…>` makes the compiler flag a key added in capability-keys.ts but not here */
const ENFORCED_CAPS: Readonly<Record<CapabilityKey, true>> = {
  llm: true,
  read_image: true,
  stt: true,
  create_voice: true,
  create_image: true,
  create_music: true,
  create_video: true,
  web_search: true,
  search_free: true,
  scrape_social_data: true,
};
const ENFORCED_OPEN_CAPS: Readonly<Record<OpenCapabilityKey, true>> = {
  create_file: true,
  zalo_action: true,
  group_admin: true,
  poll: true,
  memory_schedule: true,
  basic_read: true,
  mcp_site: true,
};

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 160);

/** Every object key found anywhere inside `v` (case-insensitive compare is done by the caller) */
function deepKeys(v: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
  if (depth > 12) return out;
  if (Array.isArray(v)) for (const x of v) deepKeys(x, out, depth + 1);
  else if (isObj(v)) for (const [k, x] of Object.entries(v)) (out.add(k), deepKeys(x, out, depth + 1));
  return out;
}

function guard(id: string, fn: () => { ok: boolean; detail: string }): SelfCheckItem {
  try {
    const r = fn();
    return { id, ok: r.ok, detail: r.detail };
  } catch (err) {
    return { id, ok: false, detail: `check_error: ${msg(err)}` };
  }
}

export function runCatalogSelfCheck(opts: CatalogSelfCheckOptions = {}): CatalogSelfCheckResult {
  const checks: SelfCheckItem[] = [];
  const dir = opts.fixtureDir ?? catalogDir();

  // fixture
  let fixture: Json | null = null;
  const loaded = guard("fixture_readable", () => {
    const raw = opts.fixture !== undefined ? opts.fixture : JSON.parse(fs.readFileSync(path.join(dir, CATALOG_FIXTURE_FILE), "utf8"));
    if (!isObj(raw)) return { ok: false, detail: "fixture is not a JSON object" };
    fixture = raw;
    return { ok: true, detail: opts.fixture !== undefined ? "injected" : CATALOG_FIXTURE_FILE };
  });
  checks.push(loaded);
  const fx: Json = fixture ?? {};

  // live catalog
  let catalog: ToolCatalog | null = null;
  const built = guard("catalog_built", () => {
    catalog = opts.catalog ?? buildToolCatalog(env.CELL_ID);
    return { ok: true, detail: `${catalog.tools.length} tools` };
  });
  checks.push(built);
  const cat = catalog as ToolCatalog | null;
  const tools: Json[] = cat && Array.isArray(cat.tools) ? (cat.tools as unknown as Json[]).filter(isObj) : [];

  const vocab = new Set(strList(fx.capability_vocabulary));
  const prefixes = strList(fx.capability_prefixes);
  const capOk = (k: string): boolean => vocab.has(k) || prefixes.some((p) => k.startsWith(p));

  checks.push(
    guard("a_contract_id", () => {
      const want = typeof fx.contract === "string" ? fx.contract : "";
      const ok = want === TOOL_CATALOG_CONTRACT && cat?.contract === TOOL_CATALOG_CONTRACT;
      return { ok, detail: ok ? TOOL_CATALOG_CONTRACT : `fixture=${want || "?"} live=${String(cat?.contract ?? "?")}` };
    }),
  );

  checks.push(
    guard("b_tool_keys", () => {
      const want = strList(fx.tool_keys).slice().sort();
      if (want.length === 0) return { ok: false, detail: "fixture has no tool_keys" };
      const bad = tools.filter((t) => JSON.stringify(Object.keys(t).sort()) !== JSON.stringify(want)).map((t) => String(t.key ?? "?"));
      return { ok: bad.length === 0 && tools.length > 0, detail: bad.length ? `wrong key set: ${bad.slice(0, 8).join(",")}` : `${tools.length} tools` };
    }),
  );

  checks.push(
    guard("c_capability_in_vocabulary", () => {
      if (vocab.size === 0) return { ok: false, detail: "fixture has no capability_vocabulary" };
      const bad = tools.filter((t) => typeof t.capability !== "string" || !capOk(t.capability)).map((t) => `${String(t.key)}:${String(t.capability)}`);
      return { ok: bad.length === 0, detail: bad.length ? `foreign capability: ${bad.slice(0, 8).join(",")}` : "all in vocabulary" };
    }),
  );

  checks.push(
    guard("d_forbidden_keys", () => {
      const forbidden = strList(fx.forbidden_anywhere).map((k) => k.toLowerCase());
      if (forbidden.length === 0) return { ok: false, detail: "fixture has no forbidden_anywhere" };
      const found = [...deepKeys(cat)].filter((k) => forbidden.includes(k.toLowerCase()));
      return { ok: found.length === 0, detail: found.length ? `forbidden key: ${found.slice(0, 8).join(",")}` : "none found" };
    }),
  );

  checks.push(
    guard("e_tool_set", () => {
      const keys = tools.map((t) => String(t.key));
      const mcp = tools.filter((t) => t.key === "mcp_site").length;
      const defs = new Set(TOOL_DEFINITIONS.map((d) => d.key));
      const missing = [...defs].filter((k) => !keys.includes(k));
      // [2026-12-07 11:05 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-Q6 — rows that are not model tools: mcp_site (the site's MCP group) and kho_read_document (read-at-save of a saved document)
      const extra = keys.filter((k) => k !== "mcp_site" && k !== "kho_read_document" && !defs.has(k));
      const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
      const ok = mcp === 1 && missing.length === 0 && extra.length === 0 && dup.length === 0;
      return { ok, detail: ok ? `${defs.size} tools + mcp_site` : `mcp_site=${mcp} missing=${missing.slice(0, 6).join(",")} extra=${extra.slice(0, 6).join(",")} dup=${[...new Set(dup)].slice(0, 6).join(",")}` };
    }),
  );

  let revOfTwoBuilds = "";
  checks.push(
    guard("f_catalog_rev", () => {
      const rev = String(cat?.catalog_rev ?? "");
      const formatOk = /^sha256:[0-9a-f]{64}$/.test(rev);
      // Stability needs two builds of the same source; an injected catalog is only format-checked
      let stable = true;
      if (!opts.catalog) {
        const a = buildToolCatalog(env.CELL_ID).catalog_rev;
        const b = buildToolCatalog(env.CELL_ID).catalog_rev;
        revOfTwoBuilds = a;
        stable = a === b && a === rev;
      }
      return { ok: formatOk && stable, detail: !formatOk ? "format is not sha256:<64hex>" : stable ? "format ok, stable across builds" : "rev differs between builds" };
    }),
  );

  checks.push(
    guard("g_enforced_keys_in_vocabulary", () => {
      const enforced = [...Object.keys(ENFORCED_CAPS), ...Object.keys(ENFORCED_OPEN_CAPS)];
      const modes = [...new Set(TOOL_DEFINITIONS.flatMap((d) => (d.mode ? [d.mode] : [])))];
      const missing = [...enforced.filter((k) => !vocab.has(k)), ...modes.map((m) => `owner_agent.${m}`).filter((k) => !capOk(k))];
      const prefixOk = prefixes.includes("owner_agent.");
      return { ok: missing.length === 0 && prefixOk, detail: missing.length ? `not in contract: ${missing.slice(0, 8).join(",")}` : prefixOk ? `${enforced.length} keys + ${modes.length} owner modes` : "owner_agent. prefix missing" };
    }),
  );

  checks.push(
    guard("h_quota_reached_snapshot", () => {
      const q = isObj(fx.quota_reached_snapshot) ? fx.quota_reached_snapshot : null;
      const cap = typeof q?.capability === "string" ? q.capability : "";
      if (!q || !cap) return { ok: false, detail: "fixture has no quota_reached_snapshot" };
      const parsed = tenantSnapshotSchema.safeParse({
        contract: "bizcity-provider-plane/1.1",
        key_id: 1,
        allowed: true,
        model_policy: { mode: "all" },
        budget: { state: "ok" },
        key: {},
        capabilities: { [cap]: q.entry },
        updated_at: "2026-10-05T00:00:00+07:00",
        expires_at: "2099-01-01T00:00:00+07:00",
      });
      if (!parsed.success) return { ok: false, detail: "entry does not parse with the snapshot schema" };
      // Open capability KEYS (create_file, poll, ...) are not tool names: gate them by key; the 10 old keys are tool names
      const dec = cap in ENFORCED_OPEN_CAPS ? decideOpenCapability(parsed.data, cap as OpenCapabilityKey) : capabilityOfTool(cap) ? decideCapability(parsed.data, cap, new Date("2026-10-05T12:00:00Z")) : null;
      const ok = !!dec && dec.ok === false && dec.reason === "quota_reached";
      return { ok, detail: ok ? `${cap} -> quota_reached` : `decision for ${cap}: ${dec ? (dec.ok ? "allowed" : dec.reason) : "no gate"}` };
    }),
  );

  checks.push(
    guard("i_fixture_checksum", () => {
      const drift = diffChecksums(computeChecksums(dir), readChecksumManifest(dir));
      return { ok: drift.length === 0, detail: drift.length ? `drift: ${drift.map((d) => d.file).slice(0, 4).join(",")}` : "CHECKSUMS.json matches" };
    }),
  );

  const catalog_rev = typeof cat?.catalog_rev === "string" ? cat.catalog_rev : revOfTwoBuilds;
  return { ok: checks.every((c) => c.ok), contract: TOOL_CATALOG_CONTRACT, catalog_rev, checks };
}

export type CatalogSelfCheckSummary = { catalog_rev: string; catalog_selfcheck: { ok: boolean; failed: string[] } };

const CACHE_MS = 60_000;
let cached: { at: number; result: CatalogSelfCheckResult } | null = null;

/** Cached result (recomputed at most every 60 s) - used by the health/ping payloads. Never throws. */
export function cachedCatalogSelfCheck(nowMs = Date.now()): CatalogSelfCheckResult {
  if (!cached || nowMs - cached.at >= CACHE_MS || nowMs < cached.at) cached = { at: nowMs, result: runCatalogSelfCheck() };
  return cached.result;
}

export function catalogSelfCheckSummary(nowMs = Date.now()): CatalogSelfCheckSummary {
  const r = cachedCatalogSelfCheck(nowMs);
  return { catalog_rev: r.catalog_rev, catalog_selfcheck: { ok: r.ok, failed: r.checks.filter((c) => !c.ok).map((c) => c.id) } };
}

export function resetCatalogSelfCheckCache(): void {
  cached = null;
}
