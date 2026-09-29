import { ThreadType, type API } from "zca-js";
import { runAgentTurn, type AgentTurnParams } from "../agent/agent-loop.js";
import type { StepTrace } from "../agent/agent-step-trace.js";
import type { AccountConfig } from "../config/account-store.js";
import { isBotEnabled } from "../conversation/thread-store.js";
import { shouldRespond } from "../middleware/allowlist-filter.js";
import { runInTurnLogContext } from "../shared/turn-log-context.js";
import { detectOnBehalfDenied } from "../tenant/on-behalf-backoff.js";
import { acquireTurnSlot, peekCircuit } from "../tenant/tenant-quota.js";
import { lyDoChanBot } from "./bot-gate.js";
import { brainDenyReason } from "../brain-core/llm/errors.js";
import { recordSideCallUsage } from "../brain-core/usage/record.js";
import { dinhDangNeuBat, lamSachTheoCauHinh } from "./prepare-outgoing-text.js";
import type { ParsedMessage } from "./zalo-message-parser.js";

/**
 * [2026-09-27 Claude Opus 5.5] PHASE-0.80 doc 26 OB-7 — "Thử bot": chạy MỘT lượt agent cho một số Zalo y như
 * một tin khách thật (cùng agent/persona/bundle, cùng Guru context, cùng bộ tool, LLM qua Branch 21 on-behalf)
 * nhưng KHÔNG có hệ quả nào:
 *
 *   - không gửi Zalo (API Zalo là proxy ném lỗi; tool hành động chỉ được giả lập - `ToolContext.simulate`)
 *   - không ghi messages/threads/agent_turns/agent_steps/memories/scheduled_jobs, không outbox (usage/bot_reply)
 *   - không đụng circuit breaker (chỉ `peekCircuit`, không `assertCircuitClosed`/`recordLlm*`) và không
 *     `markOnBehalfDenied` - một lần chạy thử không được làm bot im với khách thật
 *
 * Trả lời kèm `would_reply` + `silence_reasons`: nếu khách thật nhắn lúc này thì bot có trả lời không, vì sao.
 * Tiền LLM vẫn tính vào key như lượt thật (D-OB-5); Hub giới hạn 10 lượt/phút/key.
 */

export type TestTurnInput = {
  account: AccountConfig;
  text: string;
  /** Hội thoại thật để thử với ngữ cảnh thật; bỏ trống = hội thoại ảo rỗng (không lẫn prompt-cache với khách). */
  threadId?: string;
  threadKind?: "user" | "group";
  senderId?: string;
  senderName?: string;
  accountRunning?: boolean;
};

export type TestTurnResult = {
  source: "test";
  reply: string;
  blocked_prompt_leak: boolean;
  would_reply: boolean;
  silence_reasons: string[];
  meta: {
    model: string;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    steps: number;
    latency_ms: number;
    simulated_tools: { name: string; input: unknown }[];
  };
};

export class TestTurnBusyError extends Error {
  constructor() {
    super("test_turn_busy");
    this.name = "TestTurnBusyError";
  }
}

export class TestTurnFailedError extends Error {
  constructor(readonly code: string, readonly reason: string) {
    super(code);
    this.name = "TestTurnFailedError";
  }
}

const TEST_TIMEOUT_MS = 40_000; // < Hub relay timeout (45 s) < site call (50 s)
/** Một lượt thử cùng lúc mỗi tenant: lượt thử dùng chung suất với khách thật, không được chiếm hết. */
const busy = new Set<number>();

/** Mọi lời gọi Zalo trong lượt thử đều ném: tool đọc lỡ chạm Zalo nhận lỗi rõ ràng, không có hệ quả. */
export const NO_ZALO_API = new Proxy({} as API, {
  get(_target, prop) {
    if (prop === "then") return undefined;
    return () => {
      throw new Error(`[chạy thử] không có phiên Zalo thật (${String(prop)})`);
    };
  },
});

/** Mã lý do (bot-gate / allowlist) → câu cho người low-tech. */
export function silenceText(reason: string): string {
  // PHASE-0.81 A2.4: lý do từ cổng snapshot C-1 - nói đúng bệnh (chưa đồng bộ khác hết hạn khác hết ngân sách)
  if (reason === "ai_denied:snapshot_missing") return "Máy chủ chưa nhận quyền AI của key này từ BizCity (chưa đồng bộ key), bot tạm im.";
  if (reason === "ai_denied:snapshot_expired") return "Quyền AI của key đã quá hạn làm mới, bot tạm im tới khi BizCity đồng bộ lại.";
  if (reason === "ai_denied:budget_exhausted") return "Key đã dùng hết ngân sách AI của kỳ này, bot tạm im.";
  if (reason === "ai_denied:model_not_allowed") return "Gói của key không cho phép model nào đang cấu hình, bot tạm im.";
  if (reason.startsWith("ai_denied:")) return "Máy chủ BizCity đang từ chối AI cho số này (gói/hạn mức), bot tạm im.";
  switch (reason) {
    case "mode_manual": return "Số đang ở chế độ nhân viên trả lời (bot tắt).";
    case "ai_disabled": return "AI của số này đang tắt (vượt gói hoặc chủ số đã tắt).";
    case "outside_office_hours": return "Đang ngoài giờ bot làm việc.";
    case "paused_manual_reply": return "Nhân viên vừa trả lời hội thoại này, bot đang tạm im.";
    case "circuit_open": return "AI vừa lỗi nhiều lần liên tiếp, bot đang tạm nghỉ vài phút.";
    case "account_offline": return "Số chưa đăng nhập Zalo trên máy chủ, khách nhắn sẽ chưa tới được bot.";
    default: return reason;
  }
}

function syntheticMessage(input: TestTurnInput, threadId: string): ParsedMessage {
  const isGroup = input.threadKind === "group";
  return {
    accountId: input.account.id,
    threadId,
    threadType: isGroup ? ThreadType.Group : ThreadType.User,
    isGroup,
    senderId: input.senderId || "test-sender",
    senderName: input.senderName || "Khách thử",
    text: input.text,
    images: [],
    msgId: "",
    cliMsgId: "",
    isSelf: false,
    mentionsMe: isGroup,
    rawData: {},
  };
}

export async function silenceReasons(input: TestTurnInput, msg: ParsedMessage, now = new Date()): Promise<string[]> {
  const reasons: string[] = [];
  if (input.accountRunning === false) reasons.push("account_offline");
  const filter = shouldRespond(input.account, msg, await isBotEnabled(input.account.id, msg.threadId));
  if (!filter.respond) reasons.push(filter.reason);
  const gate = await lyDoChanBot(input.account, msg.threadId, now);
  if (gate) reasons.push(gate);
  if (peekCircuit(input.account.tenantId, now.getTime()).open) reasons.push("circuit_open");
  return reasons;
}

export async function runTestTurn(
  input: TestTurnInput,
  deps: { runAgentTurn?: typeof runAgentTurn; resolveModel?: AgentTurnParams["resolveModel"]; timeoutMs?: number } = {},
): Promise<TestTurnResult> {
  const tenantId = input.account.tenantId;
  if (busy.has(tenantId)) throw new TestTurnBusyError();
  busy.add(tenantId);
  const release = await acquireTurnSlot(tenantId).catch((e) => {
    busy.delete(tenantId);
    throw e;
  });
  const threadId = input.threadId || `test-${input.account.id}`;
  const msg = syntheticMessage(input, threadId);
  const started = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), deps.timeoutMs ?? TEST_TIMEOUT_MS);
  const simulated: { name: string; input: unknown }[] = [];
  try {
    const reasons = await silenceReasons(input, msg);
    const trace: StepTrace[] = [];
    const run = deps.runAgentTurn ?? runAgentTurn;
    const result = await runInTurnLogContext({ accountId: input.account.id, threadId, turnId: 0 }, () =>
      run({
        api: NO_ZALO_API,
        account: input.account,
        batch: [msg],
        trace,
        abortSignal: abort.signal,
        ...(deps.resolveModel ? { resolveModel: deps.resolveModel } : {}),
        simulateTools: { record: (name, toolInput) => simulated.push({ name, input: toolInput }) },
        // PHASE-0.81 A3.5b: mục đích `test_turn` - cùng Guru/context/notebook như lượt thật, usage tách riêng
        purpose: "test_turn",
      }),
    );
    if (tenantId > 0) {
      await recordSideCallUsage({
        tenantId,
        accountId: input.account.id,
        purpose: "test_turn",
        model: result.usage.model ?? "",
        usage: { cost_usd: result.usage.costUsd ?? null, prompt_tokens: result.usage.inputTokens, completion_tokens: result.usage.outputTokens, cached_tokens: result.usage.cachedTokens ?? 0, reasoning_tokens: result.usage.reasoningTokens ?? 0 },
        startedAt: started,
      });
    }
    const clean = lamSachTheoCauHinh(result.text);
    return {
      source: "test",
      reply: clean.chan ? "" : dinhDangNeuBat(clean.text).text,
      blocked_prompt_leak: clean.chan,
      would_reply: reasons.length === 0,
      silence_reasons: reasons,
      meta: {
        model: result.usage.model ?? "",
        input_tokens: result.usage.inputTokens,
        output_tokens: result.usage.outputTokens,
        total_tokens: result.usage.totalTokens,
        steps: result.usage.steps,
        latency_ms: Date.now() - started,
        simulated_tools: simulated,
      },
    };
  } catch (err) {
    if (abort.signal.aborted) throw new TestTurnFailedError("test_turn_timeout", "Bot trả lời quá lâu (hơn 40 giây).");
    const denied = detectOnBehalfDenied(err) ?? brainDenyReason(err);
    if (denied) throw new TestTurnFailedError("ai_denied", denied);
    throw new TestTurnFailedError("llm_error", err instanceof Error ? err.message.slice(0, 200) : "lỗi không rõ");
  } finally {
    clearTimeout(timer);
    release();
    busy.delete(tenantId);
  }
}
