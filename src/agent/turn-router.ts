// @axis twin-agent-axis@1 seam router
import { z } from "zod";
import type { AccountConfig } from "../config/account-store.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("turn-router");

/**
 * PHASE-0.89 S89-R1…R3 (turn-route@1, doc 42 §5, R-BIZ-CENTRAL-BRAIN) - the Turn Router of the central brain: ONE small, cheap
 * model call that says WHICH GROUPS of tools / sources this turn needs, so the single agent loop does not search the notebooks
 * on a greeting and does not see 30 tools for a thank-you. It never answers (R-TAA-7: no second reasoning loop, no MPR), keeps no
 * state between turns, and can only NARROW what role × channel × plan already allow - never widen.
 *
 * Modes (tuning TURN_ROUTER_MODE):
 *   off    - nothing runs (default: no extra model call until the owner turns it on);
 *   shadow - runs beside the turn, is recorded (`route_decided` event, `shadow:true`, agreed/missed vs the tools really used),
 *            changes nothing;
 *   on     - a confident route gates the Guru-notebook retrieval and, for a pure chat turn, the heavy tools.
 * Any failure, timeout or low confidence ⇒ no route ⇒ exactly the behaviour without a router.
 */

export const ROUTE_GROUPS = ["notebook", "sales", "orders", "customers", "stock", "web", "media", "action", "chat"] as const;
export type RouteGroup = (typeof ROUTE_GROUPS)[number];

export const turnRouteSchema = z.object({
  needs: z.array(z.enum(ROUTE_GROUPS)).max(6),
  vertical: z.string().max(24).nullable().optional(),
  action: z.boolean().default(false),
  confidence: z.number().min(0).max(1),
  reason_code: z.string().max(60).default(""),
});
export type TurnRoute = z.infer<typeof turnRouteSchema> & { contract: "turn-route@1" };

/** below this a route is ignored (fail open to the unrouted behaviour) */
export const MIN_CONFIDENCE = 0.6;
export const ROUTER_TIMEOUT_MS = 2000;

/** Tool keys each group opens; used by the shadow comparison and by the `chat`-only narrowing */
export const GROUP_TOOLS: Record<RouteGroup, readonly string[]> = {
  notebook: ["notebook_search", "knowledge_search", "notebook_remember"],
  sales: ["biz_sales", "biz_query"], // [2026-11-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-001 S001-9 nhóm 7 — + biz_query (CORE_TOOLSET=on)
  orders: ["biz_orders", "biz_query"],
  customers: ["biz_customer_find"], // biz_query (lĩnh vực commerce) đã nằm ở sales / orders / stock - khớp B9 tool-scope
  stock: ["biz_stock", "biz_query", "product_lookup"],
  web: ["web_search", "web_fetch", "scrape_social_data", "search_scholar", "search_arxiv"],
  media: ["create_image", "create_voice", "create_music", "create_video"],
  action: [],
  chat: [],
};

/** Tools a pure `chat` turn keeps (cheap, never harmful) */
export const CHAT_KEEPS: readonly string[] = ["get_datetime", "save_memory"];

const TRIVIAL = /^(xin chào|chào|hello|hi|hey|alo|ok|okay|oke|ừ|ừm|vâng|dạ|cảm ơn|cám ơn|thanks|thank you|tks|được rồi|tạm biệt|bye)[\s!.?~👍🙏❤️]*$/i;

export type RouteInput = {
  text: string;
  /** last turns, oldest first (the router reads ≤ 6) */
  recent: { role: "user" | "assistant"; text: string }[];
  /** groups this principal may use at all (role × modes × plan) - the router can only pick among them */
  available: readonly RouteGroup[];
  /** vertical recipe already chosen by the user: the recipe decides, the router stays out */
  vertical?: string;
};

export function buildRoutePrompt(input: RouteInput): string {
  const recent = input.recent
    .slice(-6)
    .map((t) => `${t.role === "user" ? "Người dùng" : "Trợ lý"}: ${t.text.replace(/\s+/g, " ").slice(0, 300)}`)
    .join("\n");
  return [
    "Bạn là bộ định tuyến của một trợ lý AI. KHÔNG trả lời câu hỏi. Chỉ chọn nhóm công cụ/nguồn mà lượt này CẦN.",
    `Nhóm có thể chọn: ${input.available.join(", ")}.`,
    "- notebook: câu hỏi về nội dung sổ ghi chú, tài liệu, kiến thức đã lưu của người dùng.",
    "- sales/orders/customers/stock: số liệu doanh số, đơn hàng, khách hàng, tồn kho.",
    "- web: cần thông tin mới/bên ngoài (tin tức, giá, luật, tra cứu).",
    "- media: tạo ảnh, giọng nói, nhạc, video, tài liệu.",
    "- action: yêu cầu LÀM một việc (tạo đơn, đặt lịch, chạy quy trình), không chỉ hỏi.",
    "- chat: chào hỏi, cảm ơn, tán gẫu, hỏi lại điều vừa nói, câu không cần tra gì.",
    "Chọn ít nhóm nhất đủ dùng (tối đa 3). Không chắc ⇒ đặt confidence thấp.",
    'Trả về DUY NHẤT một JSON: {"needs":["..."],"action":false,"confidence":0.0-1.0,"reason_code":"vài_từ_snake_case"}',
    "",
    recent ? `HỘI THOẠI GẦN ĐÂY:\n${recent}\n` : "",
    `TIN MỚI: ${input.text.replace(/\s+/g, " ").slice(0, 600)}`,
  ].join("\n");
}

/** First JSON object in the model text, validated; null when absent/invalid (never throws) */
export function parseRoute(text: string, available: readonly RouteGroup[]): TurnRoute | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(m[0]);
  } catch {
    return null;
  }
  const p = turnRouteSchema.safeParse(raw);
  if (!p.success) return null;
  // can only NARROW: a group the principal may not use is dropped, whatever the model said
  const needs = [...new Set(p.data.needs)].filter((g) => g === "chat" || available.includes(g));
  if (needs.length === 0) return null;
  return { ...p.data, needs, contract: "turn-route@1" };
}

export type RouteOutcome = { route: TurnRoute | null; ms: number; skipped?: "trivial" | "vertical" | "error" | "timeout" | "low_confidence" };

export type RouteDeps = {
  /** model call; default = side call with purpose `route` (see defaultGenerate) */
  generate?: (prompt: string, signal: AbortSignal) => Promise<string>;
  now?: () => number;
  timeoutMs?: number;
};

/** Classify a turn. Never throws; a null route means "behave as without a router". */
export async function classifyTurn(input: RouteInput, deps: RouteDeps = {}): Promise<RouteOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const done = (route: TurnRoute | null, skipped?: RouteOutcome["skipped"]): RouteOutcome => ({ route, ms: now() - t0, ...(skipped ? { skipped } : {}) });
  if (input.vertical) return done(null, "vertical");
  if (TRIVIAL.test(input.text.trim())) {
    return done({ contract: "turn-route@1", needs: ["chat"], action: false, confidence: 1, reason_code: "trivial", vertical: null }, "trivial");
  }
  if (!deps.generate) return done(null, "error");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs ?? ROUTER_TIMEOUT_MS);
  try {
    const text = await deps.generate(buildRoutePrompt(input), ctl.signal);
    const route = parseRoute(text, input.available);
    if (!route) return done(null, "error");
    if (route.confidence < MIN_CONFIDENCE) return done(null, "low_confidence");
    return done(route);
  } catch (err) {
    log.debug({ err: ctl.signal.aborted ? "timeout" : String(err) }, "router skipped");
    return done(null, ctl.signal.aborted ? "timeout" : "error");
  } finally {
    clearTimeout(timer);
  }
}

/** `on` mode: the Guru-notebook retrieval before the model runs only when the route needs notebooks (or there is no route) */
export function routeWantsNotebook(route: Pick<TurnRoute, "needs"> | undefined): boolean {
  return !route || route.needs.includes("notebook");
}

/** `on` mode: tool keys to REMOVE for a pure-chat route (heavy groups); [] = no narrowing */
export function routeDeniedTools(route: Pick<TurnRoute, "needs" | "action"> | undefined): readonly string[] {
  if (!route || route.action || route.needs.length !== 1 || route.needs[0] !== "chat") return [];
  return ROUTE_GROUPS.flatMap((g) => GROUP_TOOLS[g]).filter((k) => !CHAT_KEEPS.includes(k));
}

/** Shadow comparison: did the model really use a tool of a group the route did not ask for (missed), or did it skip one it asked for? */
export function compareRoute(route: Pick<TurnRoute, "needs">, usedTools: readonly string[]): { missed: RouteGroup[]; unused: RouteGroup[] } {
  const usedGroups = new Set<RouteGroup>();
  for (const g of ROUTE_GROUPS) if (GROUP_TOOLS[g].some((k) => usedTools.includes(k))) usedGroups.add(g);
  const asked = new Set<Exclude<RouteGroup, "chat">>(route.needs.filter((g): g is Exclude<RouteGroup, "chat"> => g !== "chat"));
  return {
    missed: [...usedGroups].filter((g) => g !== "chat" && !asked.has(g)),
    unused: [...asked].filter((g) => GROUP_TOOLS[g].length > 0 && !usedGroups.has(g)),
  };
}

/** Which groups a principal may use at all - from the tool keys the turn would offer (so role, modes, plan are already applied) */
export function availableGroups(toolKeys: readonly string[]): RouteGroup[] {
  const keys = new Set(toolKeys);
  const out: RouteGroup[] = ["chat"];
  for (const g of ROUTE_GROUPS) {
    if (g === "chat") continue;
    if (g === "action") {
      out.push("action");
      continue;
    }
    if (GROUP_TOOLS[g].some((k) => keys.has(k))) out.push(g);
  }
  return out;
}

/** Default model call: a side call of purpose `route` on the tenant's/agent's model policy (cheap model comes from platform config) */
export function makeDefaultGenerate(account: AccountConfig, threadId: string, traceId: string): NonNullable<RouteDeps["generate"]> {
  return async (prompt, signal) => {
    const { streamText } = await import("ai");
    const { chayStream } = await import("./stream-text-result.js");
    const { resolveLanguageModel } = await import("./llm-provider.js");
    const { getAgentForAccount } = await import("../config/agent-store.js");
    const { tenantOfTurn } = await import("../brain-core/tenant-of-turn.js");
    const { sumUsage } = await import("../brain-core/usage/read-usage.js");
    const { recordLlmUsage } = await import("../brain-core/usage/record.js");
    const agent = await getAgentForAccount(account.agentId);
    const tenantId = tenantOfTurn(account, agent);
    // [2026-10-19 03:06 PM Johnny Chu - Chu Hoàng Anh] doc 122 — mục đích "route" không có trong LLM_PURPOSES (UI chỉ có "router") ⇒ luôn rơi về chat; nay đi theo ô "router"
    const { routerModelOverride } = await import("./tool-router/router-model.js");
    const override = routerModelOverride({ ...agent, tenantId });
    const startedAt = Date.now();
    const result = await chayStream(
      (onError) => streamText({ model: resolveLanguageModel(override, { accountId: account.id, threadId }), prompt, maxOutputTokens: 120, maxRetries: 0, abortSignal: signal, onError }),
      (e) => log.debug({ err: e }, "router stream error"),
    );
    // The Hub's usage contract has a closed purpose list: the router's cost is part of the web turn it serves, so it is reported as
    // `chat_web` (own request id) - never as a new purpose the Hub would reject. The MODEL is chosen by purpose `router` (doc 122; was `route`, a name the UI never had)
    // (falls back to the chat model when the platform config has no `route`).
    await recordLlmUsage({ tenantId, accountId: account.id, turnId: `web.route.${traceId}`, purpose: "chat_web", channel: "web", provider: "openrouter", model: result.response.modelId, usage: sumUsage(result.steps), latencyMs: Date.now() - startedAt }).catch(() => {});
    return result.text.trim();
  };
}
