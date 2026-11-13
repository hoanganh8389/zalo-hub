/**
 * Biz Central Brain — Johnny Chu (Chu Hoàng Anh). Bizcity Central Brain, Giấy chứng nhận đăng ký quyền tác giả số 8877/2026/QTG.
 */
// [2026-10-09 04:15 PM Johnny Chu - Chu Hoàng Anh] PHASE-0.95-S95-C6 — dựng móc nhãn khách cho maybeSummarizeThread từ lượt Zalo (adapter gọi)
import type { AccountConfig } from "../config/account-store.js";
import { callSiteTool } from "../brain-core/mcp/site-tools.js";
import { bizcitySiteCallContact } from "../agent/tools/site-call-contact.js";
import { bizcityOwnerSiteScope } from "./memory-push.js";
import { bizcityPersonKeyOf } from "./memory-ladder-store.js";
import { bizcityRecordSignals } from "./summary-signals.js";
import type { SummarySignalsHook } from "./thread-summarizer.js";

/**
 * Chỉ lượt KHÁCH chat 1-1 trên số tenant có owner agent (principal hệ thống gọi site) ⇒ móc; còn lại (chủ/nhân sự, nhóm, web,
 * số không tenant) ⇒ undefined: tóm tắt như cũ, không dòng nhãn nào trong prompt. Khoá cache = người (zalo:UID), chỉ trong bộ nhớ.
 */
export function bizcitySummarySignalsHookFor(
  account: Pick<AccountConfig, "id" | "tenantId" | "ownerAgent">,
  latest: { senderId: string; senderName?: string; isGroup: boolean },
  role: string,
): SummarySignalsHook | undefined {
  if (role !== "customer" || latest.isGroup) return undefined;
  const scope = bizcityOwnerSiteScope(account, `signal-${account.id}`);
  const contact = bizcitySiteCallContact({ account, message: latest, axis: { surface: "zalo_personal" } });
  if (!scope || !contact) return undefined;
  const personKey = bizcityPersonKeyOf({ platform: "zalo", platformUid: latest.senderId });
  return {
    record: (signals) => bizcityRecordSignals(signals, { personKey, scope, contact, call: (s, n, a) => callSiteTool(s, n, a, { readOnly: false }) }),
  };
}
