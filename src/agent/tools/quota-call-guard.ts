import type { Tool } from "ai";
import { quotaReachedText } from "../../brain-core/entitlement/cap-reason-text.js";
import { peekSnapshot } from "../../brain-core/entitlement/store.js";
import { checkThreadDay, releaseThreadCall, reserveThreadCall, threadDayLimitOf } from "../../brain-core/entitlement/thread-day-limit.js";
import { capabilityOfTool, openCapabilityOfTool } from "../../brain-core/providers/capability-keys.js";
import { botTimeZone } from "../../config/runtime-tuning-settings.js";
import { env } from "../../config/env.js";
import type { ProviderScope } from "../../brain-core/providers/registry.js";
import { toolDecisionForTenant } from "./tenant-tool-policy.js";
import { ketQuaLoi, laKetQuaLoi } from "./tool-failure-result.js";

/** Who is calling (PHASE-0.139 S139-HB16): `customer` false for owner / staff - they are never limited per customer */
export type CallPrincipal = { accountId: string; threadId: string; customer: boolean };

/**
 * PHASE-0.89 S89-Q3 (cell half) - belt and braces for a tool that was in the schema when the turn started but whose
 * capability the Hub flipped to `quota_reached` before the model called it (snapshot pushed mid-turn). The call is refused
 * with the Vietnamese "daily quota used up, reopens at ..." sentence. Only `quota_reached` is refused here (every other
 * reason keeps the behaviour it has today); cell-local tenant 0 is never touched; the Hub counts `per_day`.
 *
 * PHASE-0.139 S139-HB16 - the cell DOES count `per_thread_day` (per customer thread per local day): a CUSTOMER principal's call is
 * refused with `per_customer_day_reached` once the thread used up the plan's "/khách/ngày". A unit is reserved when the call is
 * admitted and given back when the tool fails (see thread-day-limit.ts for the alignment with `tool_usage`).
 */
export function guardQuotaAtCall(key: string, label: string, built: Tool, tenantId: number, agent: ProviderScope["agent"], who?: CallPrincipal): Tool {
  const run = (built as { execute?: (...a: unknown[]) => unknown }).execute;
  if (tenantId <= 0 || typeof run !== "function") return built;
  return {
    ...built,
    execute: async (...args: unknown[]) => {
      const d = toolDecisionForTenant(key, tenantId, agent);
      if (!d.ok && d.reason === "quota_reached") return ketQuaLoi(quotaReachedText(d.resets_at, label, botTimeZone()));

      const limit = d.ok && who?.customer && who.threadId ? threadDayLimitOf(d.cap) : undefined;
      const capKey = limit === undefined ? null : (capabilityOfTool(key) ?? openCapabilityOfTool(key));
      if (limit === undefined || !capKey || !who) return run.apply(built, args);

      const id = { tenantId, accountId: who.accountId, threadId: who.threadId, capKey, now: new Date(), tz: peekSnapshot(tenantId)?.tz || env.USAGE_TZ };
      const slot = reserveThreadCall(id);
      let result: unknown;
      try {
        const verdict = await checkThreadDay({ ...id, limit, label, slot });
        if (!verdict.ok) {
          releaseThreadCall(id);
          return ketQuaLoi(`${verdict.message} ${verdict.hint}`);
        }
        result = await run.apply(built, args);
      } catch (err) {
        releaseThreadCall(id);
        throw err;
      }
      if (laKetQuaLoi(result)) releaseThreadCall(id);
      return result;
    },
  } as Tool;
}
