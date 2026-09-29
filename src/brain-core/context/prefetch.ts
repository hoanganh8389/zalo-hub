import type { AgentProfile } from "../../config/agent-store.js";
import { guruForTurn, guruRefOf, peekGuruProfile, personaFromProfile, type GuruTurn } from "../../wp-surface/guru-context-client.js";
import type { ContextFetched } from "../trace/turn-meta.js";
import { localNotebookIdsFor } from "../knowledge/bindings.js";

/**
 * A7.1 (R-GS-7a, DL-16, S81-R5) - lấy trước profile + context của Guru khi tin ĐẦU của batch tới (song song với
 * debounce), thay vì gọi tuần tự 4 s + 2,5 s sau khi batch đóng. Batch đóng thì chờ tối đa `CONTEXT_WAIT_MS`; quá hạn
 * ⇒ trả lời bằng profile đã cache (hoặc bundle), context rỗng - fail open, không bao giờ chặn lượt.
 * `fetched`: `prefetch` = xong trước khi batch đóng; `late` = xong trong lúc chờ; `none` = không gọi / quá hạn / lỗi.
 */

export const CONTEXT_WAIT_MS = 1_200;
/** Mục lấy trước quá tuổi này bị bỏ (tin chen giữa lượt để lại mục không ai lấy) */
const ENTRY_TTL_MS = 60_000;

type Entry = { promise: Promise<GuruTurn>; startedAt: number; value?: GuruTurn };
const entries = new Map<string, Entry>();

export type TurnContextParams = {
  agent: Pick<AgentProfile, "agentRef" | "tenantId">;
  tenantId: number;
  accountId: string;
  threadId: string;
  query: string;
  isolated?: boolean;
};

async function fetchTurnContext(p: TurnContextParams): Promise<GuruTurn> {
  const ref = guruRefOf(p.agent);
  const hasLocalKnowledge = ref ? (await localNotebookIdsFor(p.tenantId, ref)).length > 0 : false;
  return guruForTurn({ agent: p.agent, tenantId: p.tenantId, accountId: p.accountId, threadId: p.threadId, query: p.query, isolated: p.isolated, hasLocalKnowledge });
}

function track(promise: Promise<GuruTurn>, now: number): Entry {
  const e: Entry = { promise, startedAt: now };
  promise.then(
    (v) => {
      e.value = v;
    },
    () => {},
  );
  return e;
}

/** Router gọi khi một tin sẽ được trả lời: chỉ tin ĐẦU của batch khởi động (mục còn tươi thì bỏ qua) */
export function startTurnContext(threadKey: string, p: TurnContextParams, now = Date.now()): boolean {
  if (!guruRefOf(p.agent)) return false;
  const cur = entries.get(threadKey);
  if (cur && now - cur.startedAt < ENTRY_TTL_MS) return false;
  entries.set(threadKey, track(fetchTurnContext(p).catch(() => fallbackTurn(p)), now));
  return true;
}

/** Không kịp: profile đã cache (bất kể tuổi) hoặc bundle; context rỗng */
export function fallbackTurn(p: Pick<TurnContextParams, "agent" | "tenantId" | "accountId">): GuruTurn {
  const ref = guruRefOf(p.agent) ?? "";
  const base: GuruTurn = { section: "", source: ref ? "bundle" : "none", ref, etag: "", instructionChars: 0, blocks: 0, contact: false, engineRulesText: "", knowledgeScope: "base" };
  const cached = ref ? peekGuruProfile(p.tenantId, p.accountId, ref) : null;
  if (!cached) return base;
  const persona = personaFromProfile(cached);
  return {
    ...base,
    persona,
    source: "profile",
    etag: String(cached.guru?.etag ?? ""),
    instructionChars: persona.length,
    engineRulesText: String(cached.compose?.engine_rules_text ?? "").trim(),
    knowledgeScope: cached.scope?.knowledge ?? "base",
  };
}

/**
 * Lượt (agent-loop) lấy kết quả sau khi batch đóng. Có mục lấy trước ⇒ dùng; không có (Thử bot, lịch, tin chen) ⇒
 * khởi động ngay. Chờ tối đa `waitMs`.
 */
export async function resolveTurnContext(
  threadKey: string,
  p: TurnContextParams,
  opts: { waitMs?: number; now?: () => number } = {},
): Promise<{ value: GuruTurn; fetched: ContextFetched; waitMs: number }> {
  const now = opts.now ?? Date.now;
  if (!guruRefOf(p.agent)) return { value: fallbackTurn(p), fetched: "none", waitMs: 0 };
  let e = entries.get(threadKey);
  entries.delete(threadKey);
  if (e && now() - e.startedAt >= ENTRY_TTL_MS) e = undefined;
  if (e?.value) return { value: e.value, fetched: "prefetch", waitMs: 0 };
  const entry = e ?? track(fetchTurnContext(p).catch(() => fallbackTurn(p)), now());
  const t0 = now();
  const TIMEOUT = Symbol("timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([
    entry.promise,
    new Promise<typeof TIMEOUT>((res) => {
      timer = setTimeout(() => res(TIMEOUT), opts.waitMs ?? CONTEXT_WAIT_MS);
    }),
  ]);
  if (timer) clearTimeout(timer);
  const waited = Math.max(0, Math.round(now() - t0));
  if (r === TIMEOUT) return { value: fallbackTurn(p), fetched: "none", waitMs: waited };
  return { value: r, fetched: "late", waitMs: waited };
}

/** Chỉ cho test */
export function resetTurnContexts(): void {
  entries.clear();
}
