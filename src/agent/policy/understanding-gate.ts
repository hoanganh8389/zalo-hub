/** Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG. */
// [2026-10-12 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.100 S100-B3 — cổng độ hiểu trước tool có `need` (doc 20 §3 U4–U5): chấm ⇒ hỏi gộp một câu hoặc cho chạy. Không gọi model.
import type { Tool } from "ai";
import type { UnderstandingTrace } from "../../brain-core/trace/turn-meta.js";
import type { SiteToolDescriptor } from "../../brain-core/mcp/site-tools.js";
import { bizcityPolicyNeedFor, type BrainPolicyTurn } from "./brain-policy.js";
import { bizcityUnderstandingScore, type UnderstandingSource } from "./understanding-score.js";
import type { TurnAxis } from "../turn-axis.js";

/**
 * Bọc `execute` của tool (giống `pending-confirmation` bọc tool ghi): tool có `need` — từ gói `policy.packs[<id>].need` của Guru,
 * hoặc `_meta.bizcity.need` của descriptor `tools/list` — được chấm độ hiểu TRƯỚC khi chạy, trong cùng vòng `streamText`:
 *   - `score < threshold` và còn vòng (`round < max_rounds`) ⇒ KHÔNG chạy tool; trả cho model kết quả `{ask:{points[], explain}}`;
 *     luật prompt (policy-persona.ts) bảo model viết MỘT câu hỏi gộp đúng các ý đó và không gọi tool khác;
 *   - `score ≥ threshold` ⇒ chạy thật (tool ghi vẫn qua bản xem trước / confirm của site — hai cửa, không gộp);
 *   - hết vòng ⇒ chạy với cái đã có + dặn model nói rõ giả định (R-AF-12).
 * Đếm vòng theo (số, cuộc trò chuyện, tool) trong bộ nhớ tiến trình 30 phút; tool chạy thật ⇒ đặt lại. Lượt lịch (`jobDue`),
 * lượt cô lập, lời gọi mang `confirm_token` (đang xác nhận bản xem trước) ⇒ không chấm.
 * Vết: `axis.understanding` (⇒ meta.consult.understanding) — điểm, ngưỡng, tên trường thiếu, vòng, nguồn; KHÔNG giá trị (R-CID-11).
 */

export const UNDERSTANDING_ROUND_TTL_MS = 30 * 60_000;
const MAX_ENTRIES = 2_000;
/** Lượt khách 1-1 (đường tư vấn khách PHASE-0.95, không phải đối tượng của 0.100 - D100-25): các trường này biết từ chính người đang nhắn (cell dựng `contact`, site-call-contact.ts) */
export const CONTACT_KNOWN_FIELDS: readonly string[] = ["contact", "receiver", "customer", "buyer", "phone"];

const rounds = new Map<string, { n: number; at: number }>();

export const understandingRoundKey = (accountId: string, threadId: string, toolKey: string): string => `${accountId}|${threadId}|${toolKey}`;

export function readUnderstandingRound(key: string, now = Date.now()): number {
  const r = rounds.get(key);
  if (!r) return 0;
  if (now - r.at > UNDERSTANDING_ROUND_TTL_MS) {
    rounds.delete(key);
    return 0;
  }
  return r.n;
}

function bumpRound(key: string, now: number): number {
  if (rounds.size > MAX_ENTRIES) for (const [k, v] of rounds) if (now - v.at > UNDERSTANDING_ROUND_TTL_MS) rounds.delete(k);
  const n = readUnderstandingRound(key, now) + 1;
  rounds.set(key, { n, at: now });
  return n;
}

export function resetUnderstandingRound(key: string): void {
  rounds.delete(key);
}

export function resetUnderstandingRoundsForTest(): void {
  rounds.clear();
}

/** LLM key của tool site (cùng `siteToolKey` ở site-tool-definitions.ts — chép để module này không kéo vòng import) */
const keyOfSite = (d: SiteToolDescriptor): string => d.bizcity.llmAlias || d.name.replace(/\./g, "_");

/** `need` (trọng số) áp cho tool `key` của lượt: gói policy của Guru thắng `_meta.bizcity.need` của descriptor */
export function bizcityGateNeedOf(axis: Pick<TurnAxis, "policy" | "siteTools"> | undefined, key: string): { pack: string; need: Record<string, number> } | null {
  if (!axis) return null;
  const d = (axis.siteTools ?? []).find((x) => keyOfSite(x) === key);
  const fromPolicy = bizcityPolicyNeedFor(axis.policy ?? null, { key, mcpName: d?.name });
  if (fromPolicy) return fromPolicy;
  if (d?.bizcity.need) return { pack: d.name, need: d.bizcity.need };
  return null;
}

/** Nhu cầu model gửi: tool tìm mang `need` object (consult) ⇒ gộp với các tham số còn lại; tool hành động ⇒ chính args */
export function bizcityNeedArgsOf(args: unknown): Record<string, unknown> {
  const a = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  const inner = a.need && typeof a.need === "object" && !Array.isArray(a.need) ? (a.need as Record<string, unknown>) : {};
  const { need: _n, confirm_token: _c, ...rest } = a;
  return { ...rest, ...inner };
}

export type GateDecision =
  | { kind: "ask"; result: { ask: { points: string[]; explain: boolean; round: number; max_rounds: number } }; trace: UnderstandingTrace }
  | { kind: "run"; trace: UnderstandingTrace; outOfRounds: boolean };

/**
 * THUẦN: chấm và quyết định. `round` = số lần đã hỏi cho (thread, tool). `threshold`/`maxRounds`/`maxPoints` từ policy (vắng ⇒ 60/2/3).
 * Trọng số sai (tổng ≠ 100 — không thể xảy ra sau brain-policy, chỉ khi `_meta.need` lỗi) ⇒ chạy như không có cổng.
 */
export function bizcityUnderstandingDecide(p: {
  tool: string;
  pack: string;
  weights: Record<string, number>;
  args: unknown;
  known: Record<string, UnderstandingSource>;
  policy: Pick<BrainPolicyTurn, "ask"> | null | undefined;
  round: number;
}): GateDecision | null {
  const threshold = p.policy?.ask.threshold ?? 60;
  const maxRounds = p.policy?.ask.maxRounds ?? 2;
  const maxPoints = p.policy?.ask.maxPoints ?? 3;
  let r;
  try {
    r = bizcityUnderstandingScore({ need: bizcityNeedArgsOf(p.args), known: p.known, weights: p.weights, maxPoints });
  } catch {
    return null;
  }
  const base = { score: r.score, threshold, missing: r.missing, round: p.round, basis: r.basis, tool: p.tool, pack: p.pack };
  if (r.score >= threshold) return { kind: "run", outOfRounds: false, trace: { ...base, decision: "run" } };
  if (p.round >= maxRounds) return { kind: "run", outOfRounds: true, trace: { ...base, decision: "run_out_of_rounds" } };
  const round = p.round + 1;
  return {
    kind: "ask",
    result: { ask: { points: r.ask_points, explain: p.policy?.ask.explain !== false, round, max_rounds: maxRounds } },
    trace: { ...base, round, decision: "ask" },
  };
}

/** Trường biết từ ngữ cảnh lượt (chỉ có/không): khách 1-1 ⇒ trường liên hệ của chính họ */
export function bizcityGateKnownOf(axis: Pick<TurnAxis, "role">, isGroup: boolean, weights: Record<string, number>): Record<string, UnderstandingSource> {
  const known: Record<string, UnderstandingSource> = {};
  if (axis.role === "customer" && !isGroup) for (const f of CONTACT_KNOWN_FIELDS) if (f in weights) known[f] = "contact";
  return known;
}

/** Ghi vết vào trục lượt: `axis.understanding` + gắn vào `consultTrace` (tạo bản tối thiểu khi lượt chưa có) */
export function bizcityAttachUnderstanding(axis: TurnAxis, t: UnderstandingTrace): void {
  axis.understanding = t;
  if (axis.consultTrace) {
    axis.consultTrace.understanding = t;
    return;
  }
  axis.consultTrace = {
    domain: "policy",
    step_reached: t.decision === "ask" ? 1 : 2,
    questions_asked: t.decision === "ask" ? Math.min(3, t.missing.length) : 0,
    restated: Object.values(t.basis).includes("need"),
    tool: t.tool,
    ms: 0,
    candidates: [],
    threshold: t.threshold,
    picked: [],
    next_tool: t.decision === "ask" ? "none" : t.tool,
    understanding: t,
  };
}

export const OUT_OF_ROUNDS_NOTE =
  "(Ghi chú hệ thống: đã hỏi đủ vòng mà vẫn thiếu vài thông tin — kết quả trên làm với những gì đã có; khi trả lời hãy nói rõ ngắn gọn giả định đã dùng.)";

export type GateContext = {
  axis?: TurnAxis;
  isolated?: boolean;
  account?: { id: string };
  message?: { threadId: string; isGroup?: boolean };
};

/** Bọc một tool của lượt; không có `need` / không đủ ngữ cảnh ⇒ trả nguyên tool */
export function bizcityGateTool(key: string, t: Tool, ctx: GateContext, now: () => number = Date.now): Tool {
  const axis = ctx.axis;
  if (!axis || ctx.isolated || axis.jobDue || axis.quest || !ctx.account || !ctx.message) return t; // [2026-10-20 01:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1 — + lượt bước của việc nền
  const spec = bizcityGateNeedOf(axis, key);
  const exec = (t as { execute?: (input: unknown, opts: unknown) => unknown }).execute;
  if (!spec || typeof exec !== "function") return t;
  const rkey = understandingRoundKey(ctx.account.id, ctx.message.threadId, key);
  const isGroup = ctx.message.isGroup === true;
  return {
    ...t,
    execute: async (input: unknown, opts: unknown) => {
      const a = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
      if (typeof a.confirm_token === "string" && a.confirm_token !== "") return exec(input, opts);
      const d = bizcityUnderstandingDecide({
        tool: key,
        pack: spec.pack,
        weights: spec.need,
        args: input,
        known: bizcityGateKnownOf(axis, isGroup, spec.need),
        policy: axis.policy,
        round: readUnderstandingRound(rkey, now()),
      });
      if (!d) return exec(input, opts);
      bizcityAttachUnderstanding(axis, d.trace);
      if (d.kind === "ask") {
        bumpRound(rkey, now());
        return d.result;
      }
      resetUnderstandingRound(rkey);
      const out = await exec(input, opts);
      return d.outOfRounds && typeof out === "string" ? `${out}\n${OUT_OF_ROUNDS_NOTE}` : out;
    },
  } as Tool;
}

/** Lượt này có tool nào bị cổng không (để persona thêm luật "khi tool trả ask") */
export function bizcityAnyGatedTool(axis: Pick<TurnAxis, "policy" | "siteTools" | "jobDue" | "quest"> | undefined, keys: readonly string[]): boolean {
  if (!axis || axis.jobDue || axis.quest) return false; // [2026-10-20 01:00 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.125 Q1
  return keys.some((k) => bizcityGateNeedOf(axis, k) !== null);
}
