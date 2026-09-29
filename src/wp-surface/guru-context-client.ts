import { env } from "../config/env.js";
import type { AgentProfile } from "../config/agent-store.js";
import { createLogger } from "../shared/logger.js";
import { wrapUntrustedContent } from "../agent/tools/wrap-untrusted-content.js";
import { faqToPersonaSuffix } from "./config-bundle.js";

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

export type GuruProfile = {
  contract: string;
  guru: { ref: string; etag: string; is_default?: boolean; name?: string };
  instruction: { source: string; text: string; faq?: { q: string; a: string }[] };
  scope?: { knowledge?: string; contact_block?: string; max_blocks?: number; max_context_chars?: number; notebook_ids?: number[] };
  /** C-8 (`bizcity-guru-context/1.2`): `engine_rules_text` = hằng ENGINE_RULES của resolver site, cell đặt TRƯỚC instruction */
  compose?: { prefer?: string; engine_rules?: string; engine_rules_text?: string; engine_rules_version?: string };
};
export type GuruBlock = { kind: string; label?: string; ref?: string; text: string };

type Deps = { fetch?: typeof fetch; now?: () => number };

export const PROFILE_TTL_MS = 300_000;
const PROFILE_TIMEOUT_MS = 4_000;
export const CONTEXT_TIMEOUT_MS = 2_500;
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

/** Bản profile đã cache (bất kể tuổi) - A7.1 dùng khi lấy trước quá hạn */
export function peekGuruProfile(keyId: number, accountId: string, ref: string): GuruProfile | null {
  return profiles.get(`${keyId}|${accountId}|${ref}`)?.profile ?? null;
}

/** `t<key>:guru:17` agents carry `agentRef = "guru:17"` / `"guru:0"`; anything else is not a Bot Studio Guru. */
export function guruRefOf(agent: Pick<AgentProfile, "agentRef" | "tenantId">): string | null {
  return agent.tenantId > 0 && /^guru:\d{1,18}$/.test(agent.agentRef) ? agent.agentRef : null;
}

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
  const url = `${base()}/zalo-hub/guru/${encodeURIComponent(ref)}?${new URLSearchParams({ key_id: String(keyId), account_id: accountId })}`;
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
    const res = await (deps.fetch ?? globalThis.fetch)(`${base()}/zalo-hub/guru/${encodeURIComponent(ref)}/context`, {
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
};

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
  const empty: GuruTurn = { section: "", source: "none", ref: ref ?? "", etag: "", instructionChars: 0, blocks: 0, contact: false, engineRulesText: "", knowledgeScope: "base" };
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
  };
}
