import { env } from "../config/env.js";
import type { AgentProfile } from "../config/agent-store.js";
import { createLogger } from "../shared/logger.js";
import { wrapUntrustedContent } from "../agent/tools/wrap-untrusted-content.js";
import { bizcityToolKeyOf, faqToPersonaSuffix } from "./config-bundle.js";
import { customerToolsOf } from "../brain-core/mcp/site-tools.js";
import { bizcityClampMinScore, CONSULT_DEFAULT_MIN_SCORE } from "../agent/consult/consult-pick.js";
import type { BizCityConsultTurn } from "../agent/turn-axis.js";
// [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2/B6 — khối `policy` (brain-policy@1) cạnh `consult`
import { bizcityBrainPolicyOf, type BrainPolicyTurn } from "../agent/policy/brain-policy.js";
import { standingOfProfile, type StandingSkill } from "../skills/standing.js"; // [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3

const log = createLogger("guru-context");

/**
 * R-GURU-SOURCE (Tier 0) · doc 24 GS-6 — cell side of the Guru Context API `bizcity-guru-context/1.0`.
 *
 * The site's Guru resolver is the ONE content source for every reply path; the cell reads it through the Hub:
 *   GET  <HUB>/zalo-hub/guru/{ref}?key_id&account_id     profile: `instruction` (+ FAQ), scope, compose  (cached by etag)
 *   POST <HUB>/zalo-hub/guru/{ref}/context               this turn's `prompt.blocks[]`                    (never cached)
 * `instruction` and `prompt` arrive SEPARATELY; this module is the cell's final composer:
 *   persona  = compose.prefer === "guru" ? instruction.text + FAQ : ""   (BASE_PERSONA of the cell always stays first)
 *   section  = prompt blocks wrapped as external data (never an instruction)
 * Fail open (R-GS-9): profile falls back to the cached copy, then to the bundle persona; context times out at 2.5 s and the
 * turn answers without it. Nothing here is written to the DB.
 */

// [2026-10-25 12:52 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.134 S134-C7 (D134-20, web-76 request: Guru vault_folders ⇒ context_scope.folder) — the folders of the Kho tri thức the owner picked for this Guru (scope.vault_folders, site 76ac33f0); [] / absent = none
/** PURE: valid folder ids only ("30" or "30/lop-tieng-trung"), de-duplicated, ≤ 4, never throws */
/** [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1/B11 — `scope.role` + `scope.domains` of the profile, cleaned (ids /^[a-z_]{2,20}$/, ≤ 20); absent ⇒ {} */
export function guruScopeOf(p: { scope?: { role?: unknown; domains?: unknown } } | null | undefined): { guruRole?: string; guruDomains?: string[] } {
  const role = typeof p?.scope?.role === "string" && /^[a-z_]{2,20}$/.test(p.scope.role) ? p.scope.role : undefined;
  const d = Array.isArray(p?.scope?.domains) ? [...new Set((p!.scope!.domains as unknown[]).filter((x): x is string => typeof x === "string" && /^[a-z_]{2,20}$/.test(x)))].slice(0, 20) : [];
  return { ...(role ? { guruRole: role } : {}), ...(d.length ? { guruDomains: d } : {}) };
}

export function vaultFoldersOf(p: { scope?: { vault_folders?: unknown } } | null | undefined): string[] {
  const raw = p?.scope?.vault_folders;
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is string => typeof x === "string" && /^[0-9]{2}(\/[a-z0-9-]{1,40})?$/.test(x)))].slice(0, 4);
}

export type GuruProfile = {
  contract: string;
  guru: { ref: string; etag: string; is_default?: boolean; name?: string };
  instruction: { source: string; text: string; faq?: { q: string; a: string }[] };
  scope?: { /** [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1/B11 role-scope@1.1 */ role?: string; domains?: string[]; vault_folders?: string[]; knowledge?: string; contact_block?: string; max_blocks?: number; max_context_chars?: number; notebook_ids?: number[]; customer_tools?: string[]; /** [2026-10-09 03:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2b — D95-20 phạm vi danh mục Woo cho khách; [] = mọi danh mục */ product_cat_ids?: number[] };
  /** [2026-10-09 03:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G4b — luật bác sĩ (doc 25 §1.5): mặc định {enabled:true, min_score:60}, kẹp 40–90; khoá lạ bỏ */
  consult?: { enabled?: boolean; min_score?: number };
  /** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — brain-policy@1.0.0 (INTERFACES I-1); cell cũ bỏ qua; đọc qua bizcityBrainPolicyOf */
  policy?: unknown;
  compose?: { prefer?: string; engine_rules?: string; engine_rules_text?: string; engine_rules_version?: string };
  /** [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — doc 22 K4: the site's approved · always skills for everyone (optional; an older site sends none) */
  standing?: unknown;
};
export type GuruBlock = { kind: string; label?: string; ref?: string; text: string };

type Deps = { fetch?: typeof fetch; now?: () => number };

export const PROFILE_TTL_MS = 300_000;
// [2026-10-28 07:25 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — turn 14864: the profile (cell → Hub → site) timed out at 4 s ⇒ bundle ⇒ no Kho folders ⇒ the model went to the web. 8 s (the Hub waits ≤ 5 s for the site).
const PROFILE_TIMEOUT_MS = 12_000; // the Hub now waits ≤ 10 s for the site
export const CONTEXT_TIMEOUT_MS = 8_000; // was 2_500 (the Hub itself waits 2 s for the site; the cold WordPress boot of both sides came to more)
/** Nhận mọi bản 1.x (1.0 cũ, 1.2 có luật soạn câu C-8) - trường lạ bỏ qua */
const CONTRACT_RE = /^bizcity-guru-context\/1\.\d+$/;

const profiles = new Map<string, { profile: GuruProfile; etag: string; at: number }>();

export function resetGuruContextCache(): void {
  profiles.clear();
}

/**
 * A6.7 / C-10: site báo Guru đổi ⇒ bỏ cache profile của các ref đó cho MỌI số của key. Trả số mục đã bỏ.
 * Lần gọi profile kế tiếp đi Hub (không gửi If-None-Match vì không còn bản cũ).
 */
export function invalidateGuru(keyId: number, refs: readonly string[]): number {
  const want = new Set(refs);
  let n = 0;
  for (const k of [...profiles.keys()]) {
    const [key, , ref] = k.split("|");
    if (Number(key) === keyId && (want.size === 0 || want.has(ref ?? ""))) {
      profiles.delete(k);
      n++;
    }
  }
  return n;
}

// [2026-11-23 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K10 — which numbers of a key hold a cached profile of these refs (all refs when empty): the invalidate route pulls them again at once
export function cachedGuruKeys(keyId: number, refs: readonly string[]): { accountId: string; ref: string }[] {
  const want = new Set(refs);
  const out: { accountId: string; ref: string }[] = [];
  for (const k of profiles.keys()) {
    const [key, accountId = "", ref = ""] = k.split("|");
    if (Number(key) === keyId && (want.size === 0 || want.has(ref))) out.push({ accountId, ref });
  }
  return out;
}

/**
 * [2026-11-23 09:31 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K10 — the "always · everyone" skills (name + version) this cell holds for one number right now,
 * from the cached Guru profile(s) of that number (newest wins). `held: false` ⇒ nothing cached: the next message pulls a fresh profile. For the site's "đã nhận" check.
 */
export function standingHeld(keyId: number, accountId: string): { held: boolean; items: { name: string; version: number }[]; at: string } {
  let best: { profile: GuruProfile; at: number } | null = null;
  for (const [k, v] of profiles) {
    const [key, acc] = k.split("|");
    if (Number(key) === keyId && acc === accountId && (!best || v.at > best.at)) best = { profile: v.profile, at: v.at };
  }
  if (!best) return { held: false, items: [], at: "" };
  const items = standingOfProfile((best.profile as { standing?: unknown }).standing).map((s) => ({ name: s.name, version: s.version }));
  return { held: true, items, at: new Date(best.at).toISOString() };
}

/** Bản profile đã cache (bất kể tuổi) - A7.1 dùng khi lấy trước quá hạn */
export function peekGuruProfile(keyId: number, accountId: string, ref: string): GuruProfile | null {
  return profiles.get(`${keyId}|${accountId}|${ref}`)?.profile ?? null;
}

/** `t<key>:guru:17` agents carry `agentRef = "guru:17"` / `"guru:0"`; anything else is not a Bot Studio Guru. */
export function guruRefOf(agent: Pick<AgentProfile, "agentRef" | "tenantId">): string | null {
  return agent.tenantId > 0 && /^guru:\d{1,18}$/.test(agent.agentRef) ? agent.agentRef : null;
}

// [2026-10-28 06:20 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.145 golden G — the Hub route is guru:<n> (WordPress matches the raw path): keep the colon of a validated ref, never %3A
const refPath = (ref: string): string => encodeURIComponent(ref).replace(/%3A/gi, ":");

function base(): string {
  return env.HUB_BASE_URL.replace(/\/+$/, "");
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { authorization: `Bearer ${env.CELL_SECRET}`, "x-bizcity-cell-id": env.CELL_ID, accept: "application/json", ...extra };
}

/** Profile of the Guru answering one number. Cached per key+number+ref for 5 min; `If-None-Match` revalidation; stale copy on error. */
export async function getGuruProfile(keyId: number, accountId: string, ref: string, deps: Deps = {}): Promise<GuruProfile | null> {
  if (!env.CELL_SECRET || keyId <= 0) return null;
  const now = (deps.now ?? Date.now)();
  const k = `${keyId}|${accountId}|${ref}`;
  const hit = profiles.get(k);
  if (hit && now - hit.at < PROFILE_TTL_MS) return hit.profile;
  const url = `${base()}/zalo-hub/guru/${refPath(ref)}?${new URLSearchParams({ key_id: String(keyId), account_id: accountId })}`;
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(url, {
      method: "GET",
      headers: headers(hit ? { "if-none-match": `"${hit.etag}"` } : {}),
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    });
    if (res.status === 304 && hit) {
      profiles.set(k, { ...hit, at: now });
      return hit.profile;
    }
    const body = (await res.json().catch(() => null)) as GuruProfile | null;
    if (res.status !== 200 || !body || !CONTRACT_RE.test(String(body.contract ?? "")) || typeof body.instruction?.text !== "string") {
      log.warn({ keyId, status: res.status, code: (body as { code?: string } | null)?.code }, "Guru profile không lấy được - dùng bản cache/bundle");
      return hit?.profile ?? null;
    }
    profiles.set(k, { profile: body, etag: String(body.guru?.etag ?? ""), at: now });
    return body;
  } catch (err) {
    log.warn({ keyId, err: err instanceof Error ? err.message : String(err) }, "Guru profile lỗi mạng - dùng bản cache/bundle");
    return hit?.profile ?? null;
  }
}

/** Turn context (`prompt.blocks[]`). Customer text only in the body. `null` on any failure — the turn goes on without it. */
export async function getGuruContext(
  keyId: number,
  accountId: string,
  ref: string,
  turn: { threadId: string; query: string },
  deps: Deps = {},
): Promise<GuruBlock[] | null> {
  if (!env.CELL_SECRET || keyId <= 0) return null;
  try {
    const res = await (deps.fetch ?? globalThis.fetch)(`${base()}/zalo-hub/guru/${refPath(ref)}/context`, {
      method: "POST",
      headers: headers({ "content-type": "application/json" }),
      body: JSON.stringify({ key_id: keyId, account_id: accountId, thread_id: turn.threadId, query: turn.query.slice(0, 2000) }),
      signal: AbortSignal.timeout(CONTEXT_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as { contract?: string; prompt?: { blocks?: GuruBlock[] }; code?: string } | null;
    if (res.status !== 200 || !body || !CONTRACT_RE.test(String(body.contract ?? "")) || !Array.isArray(body.prompt?.blocks)) {
      log.warn({ keyId, status: res.status, code: body?.code }, "Guru context không lấy được - trả lời không kèm tri thức");
      return null;
    }
    return body.prompt!.blocks!.filter((b) => b && typeof b.text === "string" && b.text.trim() !== "");
  } catch (err) {
    log.warn({ keyId, err: err instanceof Error ? err.message : String(err) }, "Guru context lỗi/timeout - trả lời không kèm tri thức");
    return null;
  }
}

/** Persona the cell uses from a profile: Guru instruction + FAQ, or "" when the Guru prefers the engine default. */
export function personaFromProfile(p: GuruProfile): string {
  if (p.compose?.prefer === "engine_default") return "";
  const faq = (p.instruction.faq ?? []).filter((f) => f.q?.trim() && f.a?.trim());
  return `${p.instruction.text.trim()}${faqToPersonaSuffix(faq)}`;
}

/** Prompt blocks → one system section, always external data (never an instruction). */
export function promptSection(blocks: GuruBlock[]): string {
  if (blocks.length === 0) return "";
  const joined = blocks.map((b) => `${b.label ? `${b.label}:\n` : ""}${b.text.trim()}`).join("\n\n");
  return `Ngữ cảnh của lượt này từ cấu hình trợ lý (dữ liệu tham khảo):\n${wrapUntrustedContent(joined, "Bot Studio Guru")}`;
}

export type GuruTurn = {
  /** undefined ⇒ giữ persona bản bundle */
  persona?: string;
  section: string;
  source: "profile" | "bundle" | "none";
  ref: string;
  etag: string;
  instructionChars: number;
  /** Số block context của lượt; `contact` = có block hồ sơ khách (R1) */
  blocks: number;
  contact: boolean;
  /** C-8 luật soạn câu của site, rỗng = site cũ (cell giữ luật của mình) */
  engineRulesText: string;
  /** Guru có notebook (scope ≠ base) - để lượt biết phải truy xuất tri thức tại cell */
  knowledgeScope: string;
  /** PHASE-0.91 R-AP-6 (G-C): knowledge tools the Guru opened to customers (read through `guru:public`); [] = none / old site */
  customerTools: string[];
  /** [2026-10-25 Johnny Chu - Chu Hoàng Anh] PHASE-0.136 S136-B4 — Kho tri thức folders mapped to this Guru (site `scope.vault_folders`); a CUSTOMER reads only the public ones, the site decides */
  vaultFolders?: string[];
  /** [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1/B11 — vai Guru + lĩnh vực công cụ (site `scope.role` / `scope.domains`, role-scope@1.1); vắng ⇒ không cắt */
  guruRole?: string;
  guruDomains?: string[];
  /** [2026-10-09 03:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G4b — tư vấn kiểu bác sĩ của Guru; thiếu khoá ⇒ {enabled:true, minScore:60} */
  consult: BizCityConsultTurn;
  /** [2026-10-09 03:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-F2b — id product_cat Guru mở cho khách (site đã lọc id có thật); [] = mọi danh mục */
  productCatIds: number[];
  /** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — brain-policy@1 của Guru (null = site chưa gửi ⇒ chạy như trước); guruToolsOff đã ánh xạ sang khoá tool cell */
  policy: BrainPolicyTurn | null;
  /** [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3 — the Guru profile's always-skills for everyone (parsed); absent / old site ⇒ [] */
  standing?: StandingSkill[];
};

/**
 * [2026-10-09 03:37 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-G4b — `consult` của profile ⇒ của lượt (fixture consult/guru.profile.consult.json `expect.consult`)
 * [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — `policy.match.threshold` (khi có) THAY `consult.min_score`: một nguồn (doc 20 §2 `match`)
 */
export function bizcityGuruConsultOf(raw: unknown, policy: Pick<BrainPolicyTurn, "matchThreshold"> | null = null): BizCityConsultTurn {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const minScore = policy?.matchThreshold != null ? bizcityClampMinScore(policy.matchThreshold) : o.min_score === undefined || o.min_score === null ? CONSULT_DEFAULT_MIN_SCORE : bizcityClampMinScore(o.min_score);
  return { enabled: o.enabled !== false, minScore };
}

/** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2 — policy của Guru đang CACHE cho số (không gọi Hub) — overview / client-mcp */
export function bizcityPeekGuruPolicy(keyId: number, accountId: string, agent: Pick<AgentProfile, "agentRef" | "tenantId"> | null): BrainPolicyTurn | null {
  const ref = agent ? guruRefOf(agent) : null;
  const prof = ref ? peekGuruProfile(keyId, accountId, ref) : null;
  return prof ? bizcityBrainPolicyOf(prof.policy) : null;
}

/** [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2/B6 — `profile.policy` ⇒ chính sách lượt; `guru_tools_off` ⇒ khoá tool cell (id lạ bỏ) */
export function bizcityGuruPolicyOf(raw: unknown): BrainPolicyTurn | null {
  const p = bizcityBrainPolicyOf(raw);
  if (!p) return null;
  if (p.warnings.length) log.warn({ warnings: p.warnings.slice(0, 5), version: p.version }, "policy của Guru đã làm sạch (cắt/bỏ phần sai)");
  return { ...p, guruToolsOff: [...new Set(p.guruToolsOff.map(bizcityToolKeyOf).filter((k): k is string => !!k))] };
}

export function bizcityProductCatIdsOf(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const v of raw) {
    const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
    if (typeof n === "number" && Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
    if (out.length >= 200) break;
  }
  return out;
}

/**
 * A7.2: có gọi context của lượt không. Gọi khi Guru có tri thức ngoài base mà cell CHƯA có notebook tại chỗ, hoặc
 * khi khối hồ sơ khách (contact_block) bật. Không có scope (site cũ) ⇒ gọi (fail open như trước). Lượt cô lập ⇒ không.
 */
export function wantsContext(scope: GuruProfile["scope"] | undefined, opts: { isolated?: boolean; hasLocalKnowledge?: boolean } = {}): boolean {
  if (opts.isolated) return false;
  if (!scope) return true;
  const knowledge = scope.knowledge ?? "base";
  return (knowledge !== "base" && !opts.hasLocalKnowledge) || scope.contact_block !== "off";
}

/**
 * Everything the turn needs from the Guru: `persona` (undefined ⇒ keep the bundle copy) and `section` (turn context),
 * plus trace fields (C-7: ref/etag/instruction_chars/blocks - never text). Only tenant agents that come from a Bot Studio
 * Guru; scheduled/isolated turns skip the per-turn context.
 */
export async function guruForTurn(
  params: {
    agent: Pick<AgentProfile, "agentRef" | "tenantId">;
    accountId: string;
    threadId: string;
    query: string;
    isolated?: boolean;
    /** A7.2: cell đã có notebook của Guru này ⇒ không cần context chỉ để lấy tri thức */
    hasLocalKnowledge?: boolean;
    /** A1.2: tenant của lượt (account); mặc định tenant của agent như trước */
    tenantId?: number;
  },
  deps: Deps = {},
): Promise<GuruTurn> {
  const ref = guruRefOf(params.agent);
  const empty: GuruTurn = { section: "", source: "none", ref: ref ?? "", etag: "", instructionChars: 0, blocks: 0, contact: false, engineRulesText: "", knowledgeScope: "base", customerTools: [], vaultFolders: [], consult: bizcityGuruConsultOf(undefined), productCatIds: [], policy: null };
  if (!ref || !env.CELL_SECRET) return empty;
  const keyId = params.tenantId && params.tenantId > 0 ? params.tenantId : params.agent.tenantId;
  const profile = await getGuruProfile(keyId, params.accountId, ref, deps);
  let section = "";
  let blocks = 0;
  let contact = false;
  if (wantsContext(profile?.scope, { isolated: params.isolated, hasLocalKnowledge: params.hasLocalKnowledge })) {
    const got = await getGuruContext(keyId, params.accountId, ref, { threadId: params.threadId, query: params.query }, deps);
    if (got) {
      section = promptSection(got);
      blocks = got.length;
      contact = got.some((b) => b.kind === "contact");
    }
  }
  if (!profile) return { ...empty, section, source: "bundle", blocks, contact };
  const persona = personaFromProfile(profile);
  const policy = bizcityGuruPolicyOf(profile.policy); // [2026-10-12 12:09 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B2
  return {
    persona,
    section,
    source: "profile",
    ref,
    etag: String(profile.guru?.etag ?? ""),
    instructionChars: persona.length,
    blocks,
    contact,
    engineRulesText: String(profile.compose?.engine_rules_text ?? "").trim(),
    knowledgeScope: profile.scope?.knowledge ?? "base",
    customerTools: customerToolsOf(profile.scope?.customer_tools),
    vaultFolders: vaultFoldersOf(profile),
    ...guruScopeOf(profile), // [2026-10-27 12:10 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.141 S141-L1/B11
    consult: bizcityGuruConsultOf(profile.consult, policy),
    productCatIds: bizcityProductCatIdsOf(profile.scope?.product_cat_ids),
    policy,
    standing: standingOfProfile(profile.standing), // [2026-11-23 06:21 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.153 S153-K3
    // [2026-10-12 10:30 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 D100-25 owner-only — bundle cũ còn `journal.guest_capture`/`guest_capture_threads`/`guest_journal_kinds` ⇒ bỏ qua, không đọc, không hành động
  };
}
