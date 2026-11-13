/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-13 06:40 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-B52/B53 — ghi sổ TOOL của op cổng (ảnh: unit `image`; STT khi tính theo giây: unit `second`)
//
// Một hàng `tool` (recordToolUsage: dòng tool_usage + hàng sổ cái entry_kind `tool` + event Hub `tool_usage`, MỘT giao dịch) mang danh tính cổng
// (platform `gateway`, account `web-<key_id>`, actor_role system, surface `gateway:<nguồn gọi>`). Cell KHÔNG định giá tool: Hub nhân units với
// bảng đơn giá tool của nó. Lần thất bại ghi hàng riêng `…-err` (units 0, is_error) để lần gọi lại cùng Idempotency-Key vẫn ghi được hàng thành công.
import { getDb } from "../../db/index.js";
import { setUsageIdentity, withUsageScope } from "../../brain-core/ledger/usage-identity.js";
import { recordToolUsage, toolUsageRequestId, type Unit } from "../../brain-core/usage/tool-usage.js";
import { identityOf } from "../gateway.js";
import type { OpCtx } from "./shared.js";

export type ToolRow = {
  tool: "create_image" | "stt" | "tts" | "music"; // [2026-10-14 12:13 AM Johnny Chu - Chu Hoàng Anh] PHASE-0.107 S107-X3
  provider: string;
  model: string;
  unit: Unit;
  units: number;
  ok: boolean;
  latencyMs: number;
  errorCode?: string;
  providerCostUsd?: number | null;
};

/** Trả `seq` của hàng sổ vừa ghi (null khi không ghi được / tenant âm) */
export async function ledgerTool(oc: OpCtx, r: ToolRow): Promise<number | null> {
  const callId = r.ok ? oc.requestId : `${oc.requestId}-err`;
  await withUsageScope(async () => {
    setUsageIdentity(identityOf(oc.callerOrPurpose));
    await recordToolUsage({
      tenantId: oc.ctx.keyId,
      accountId: oc.account,
      callId,
      tool: r.tool,
      provider: r.provider,
      model: r.model,
      unit: r.unit,
      units: r.ok ? r.units : 0,
      providerCostUsd: r.providerCostUsd ?? null,
      latencyMs: r.latencyMs,
      ok: r.ok,
      ...(r.errorCode ? { errorCode: r.errorCode } : {}),
    });
  });
  const ref = toolUsageRequestId(oc.ctx.keyId, oc.account, undefined, callId, r.tool);
  const row = await getDb().get<{ seq: number }>("SELECT seq FROM token_ledger WHERE tenant_id = ? AND ref_request_id = ? AND entry_kind = 'tool'", [oc.ctx.keyId, ref]);
  return row ? Number(row.seq) : null;
}

/** `x_bizcity` của op tính theo đơn vị: cùng khoá với chat (billed_usage 0 token - giá tool ở Hub) + `op`, `tool`, `units` */
export const xTool = (oc: OpCtx, seq: number | null, served: string, tool: string, unit: string, units: number) => ({
  contract: "cell-llm@1" as const,
  request_id: oc.requestId,
  ledger_seq: seq,
  billed_usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  served_model: served,
  lane: "cell" as const,
  op: oc.op,
  tool,
  units: { unit, units },
});
