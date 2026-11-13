/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 08:45 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B36 (G8) — các nút "Thử" trên dashboard (provider, agent, TTS, STT, nhạc, video, ảnh, vision)
// tiêu tiền thật nhưng trước đây không đo. Mọi lần thử ghi vào sổ cái của TENANT 0 (chủ cell, không bao giờ lên Hub) với nhãn `dashboard_test`:
//   · lời gọi LLM  → hàng `llm`, purpose `dashboard_test`, surface `dashboard_test`
//   · media / ảnh  → hàng `tool` (tool = `dashboard_test_<loại>`), surface `dashboard_test`
// Không ném: ghi sổ hỏng không được làm hỏng nút thử. Account của hàng sổ là `dashboard` (không phải số Zalo nào).
import type { Unit } from "../../brain-core/usage/tool-usage.js";
import { meterTool } from "../../brain-core/usage/tool-usage.js";
import { setUsageIdentity, withUsageScope, type UsageIdentity } from "../../brain-core/ledger/usage-identity.js";
import { partialUsageOfSteps } from "../../brain-core/usage/read-usage.js";
import { recordLlmUsage } from "../../brain-core/usage/record.js";

export const DASHBOARD_TEST_ACCOUNT = "dashboard";
export const DASHBOARD_TEST_PURPOSE = "dashboard_test";

export const DASHBOARD_TEST_IDENTITY: UsageIdentity = {
  platform: "dashboard",
  channelRef: "dashboard:test",
  threadId: null,
  actorRole: "system",
  actorUserHash: null,
  contactRef: null,
  surface: "dashboard_test",
};

let seq = 0;
const nextId = (): string => `${Date.now()}-${++seq}`;

/** Ghi MỘT lời gọi LLM thử (kết quả `streamText`: `steps`); `err` có ⇒ hàng is_error. Không ném. */
export async function recordDashboardLlmTest(i: { kind: string; model: string; steps?: readonly { providerMetadata?: unknown; usage?: unknown }[]; startedAt: number; err?: unknown }): Promise<void> {
  await recordLlmUsage({
    tenantId: 0,
    accountId: DASHBOARD_TEST_ACCOUNT,
    turnId: `dt.${i.kind}.${nextId()}`,
    purpose: DASHBOARD_TEST_PURPOSE,
    provider: "openrouter",
    model: i.model,
    usage: partialUsageOfSteps(i.steps),
    latencyMs: Date.now() - i.startedAt,
    isError: i.err !== undefined,
    errorCode: i.err === undefined ? undefined : i.err instanceof Error ? i.err.constructor.name || "error" : "error",
    identity: DASHBOARD_TEST_IDENTITY,
  }).catch(() => undefined);
}

/** Bọc một lần thử media / ảnh: đo, ghi hàng tool `dashboard_test_<kind>` (lỗi cũng ghi, units 0), ném lại lỗi gốc. */
export function meterDashboardTest<T>(kind: string, meta: { provider: string; model?: string; unit: Unit; units: number }, call: () => Promise<T>): Promise<T> {
  return withUsageScope(async () => {
    setUsageIdentity(DASHBOARD_TEST_IDENTITY);
    return meterTool<T>(
      { tenantId: 0, accountId: DASHBOARD_TEST_ACCOUNT, callId: nextId(), tool: `dashboard_test_${kind}`, provider: meta.provider, model: meta.model, unit: meta.unit },
      async () => ({ value: await call(), units: meta.units, providerCostUsd: null }),
    );
  });
}
